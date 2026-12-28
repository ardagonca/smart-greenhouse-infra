import { API, recordedText } from '../../api';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import ModelComparison from '../monitoring/ModelComparison';
import './SystemHealth.css';
import '../overview/OverviewCards.css';

const POLL_MS = 60000;

// Her bileşen: { state: 'ok'|'warn'|'bad', detail, since (Date|null), action }
async function getJson(path, signal) {
  const res = await fetch(API + path, { signal });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function ageText(date, now) {
  if (!date || isNaN(date)) return null;
  const s = Math.max(0, Math.round((now - date) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = s / 3600;
  if (h < 48) return `${h.toFixed(1)} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

const STATE = {
  unk: { label: 'Unknown', icon: '?' },
  ok: { label: 'Working', icon: '✓' },
  warn: { label: 'Attention', icon: '!' },
  bad: { label: 'Unreachable', icon: '✕' },
  load: { label: 'Checking', icon: '…' },
};

const API_DOWN = 'The backend may be off. Check that Docker is running: docker compose up -d';

async function probe(sensorAt) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  const run = (path) => getJson(path, ctl.signal).then((v) => ({ v }), (e) => ({ e }));
  const [root, cond, ml] = await Promise.all([
    run('/'), run('/api/conditions/latest'), run('/api/ml/predict_today'),
  ]);
  clearTimeout(timer);

  const r = {};
  r.api = root.e
    ? { state: 'bad', detail: 'The API is not responding.', action: API_DOWN }
    : { state: 'ok', detail: `The backend is responding (${API}).` };

  const down = (what) => ({ state: 'bad', detail: `Could not load the ${what}.`, action: root.e ? API_DOWN : 'Check the backend logs: docker logs greenhouse_api' });

  // Oynatılan marul kaydı
  if (cond.e) r.record = down('recording');
  else r.record = { state: 'ok', detail: `Replaying: ${recordedText(cond.v.data.time)}. Not a live measurement.` };

  // Tahmin modeli
  if (ml.e) r.model = down('forecast model');
  else if (ml.v?.status && ml.v.status !== 'success') r.model = { state: 'bad', detail: ml.v.message || 'The model could not produce a forecast.', action: 'To train the model: python -m app.ml.forecast' };
  else {
    r.model = { state: 'ok', detail: `Producing 6-hour VPD forecasts. Last input: ${recordedText(ml.v.as_of)}.` };
  }

  // Arayüze akan veri (App'in WebSocket + dakikalık yenilemesi)
  r.stream = sensorAt
    ? (Date.now() - sensorAt > 300000
        ? { state: 'warn', detail: 'No new data has reached this window for 5 minutes.', since: new Date(sensorAt), action: 'The page refreshes itself every minute; if this continues, restart the app.' }
        : { state: 'ok', detail: 'The interface is receiving data.', since: new Date(sensorAt), sinceLabel: 'Last received' })
    : { state: 'warn', detail: 'No data received in this session yet.', action: root.e ? API_DOWN : 'Wait a few seconds; if nothing arrives, check the API status.' };
  if (root.e) for (const k of ['record', 'model', 'stream']) r[k] = { state: 'unk', detail: "Status unknown because the API cannot be reached." };
  return r;
}

const ROWS = [
  ['api', 'API server'],
  ['record', 'Lettuce greenhouse recording'],
  ['model', 'Forecast model'],
  ['stream', 'Data feed to the interface'],
];

export default function SystemHealth({ sensorData }) {
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [checkedAt, setCheckedAt] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const sensorAt = useRef(null);
  const running = useRef(false);
  const rm = useReducedMotion();
  const dy = rm ? 0 : 8;
  const dur = rm ? 0 : 0.22;

  useEffect(() => { if (sensorData) sensorAt.current = Date.now(); }, [sensorData]);

  const check = useCallback(async () => {
    if (running.current) return; // yoklama sürerken üst üste istek atma
    running.current = true;
    setBusy(true);
    try {
      const r = await probe(sensorAt.current);
      setRes(r); setCheckedAt(Date.now()); setNow(Date.now());
    } finally { running.current = false; setBusy(false); }
  }, []);

  useEffect(() => {
    check();
    const id = setInterval(() => { if (!document.hidden) check(); }, POLL_MS);
    return () => clearInterval(id);
  }, [check]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);

  const items = ROWS.map(([k, name]) => ({ k, name, ...(res?.[k] || { state: 'load' }) }));
  const bad = items.filter((i) => i.state === 'bad');
  const warn = items.filter((i) => i.state === 'warn');
  const okCount = items.filter((i) => i.state === 'ok').length;
  const overall = !res ? 'load' : bad.length ? 'bad' : warn.length ? 'warn' : 'ok';
  const parts = [];
  if (bad.length) parts.push(`${bad.length} ${bad.length === 1 ? 'component has' : 'components have'} a problem`);
  if (warn.length) parts.push(`${warn.length} ${warn.length === 1 ? 'component needs' : 'components need'} attention`);
  const title = { load: 'Checking the system', ok: 'System is healthy' }[overall] || parts.join(', ');
  const apiDown = res?.api?.state === 'bad';
  const summary = apiDown ? 'The API server cannot be reached, so the status of the other components is not reliable either. Start the backend first.' : {
    load: 'Checking the components.',
    ok: 'All components are responding.',
    warn: 'The system is working but some data may be delayed. Details below.',
    bad: 'See the red components below; each one says what to do.',
  }[overall];

  return (
    <main className="sh">
      <header className={`sh-hero sh-${overall}`}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={overall} className="sh-badge" aria-hidden="true"
            initial={{ opacity: 0, scale: rm ? 1 : 0.7 }} animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }} transition={{ duration: dur }}
          >{STATE[overall]?.icon}</motion.span>
        </AnimatePresence>
        <div className="sh-hero-text" aria-live="polite" aria-atomic="true">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={overall}
              initial={{ opacity: 0, y: dy }} animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }} transition={{ duration: dur }}
            >
              <h2>{title}</h2>
              <p>{summary}</p>
            </motion.div>
          </AnimatePresence>
        </div>
        <div className="ov-kpi dark sh-count">
          <span>Components working</span>
          <b>{res ? okCount : '--'}<small>/ {ROWS.length}</small></b>
        </div>
        <div className="sh-hero-side">
          <button type="button" className="sh-btn" onClick={() => { if (!busy) check(); }} aria-disabled={busy} aria-busy={busy}>
            {busy && <span className="sh-spin" aria-hidden="true" />}
            {busy ? 'Checking…' : 'Check now'}
          </button>
          <span className="sh-muted">
            {checkedAt ? `Last check: ${ageText(new Date(checkedAt), now)}` : 'Not checked yet'}
          </span>
        </div>
      </header>

      <motion.section
        className="sh-list" aria-label="Component statuses"
        initial="hidden" animate="show"
        variants={{ show: { transition: { staggerChildren: rm ? 0 : 0.06 } } }}
      >
        {items.map((i) => (
          <motion.article
            key={i.k} className={`sh-row sh-${i.state}`}
            variants={{ hidden: { opacity: 0, y: dy }, show: { opacity: 1, y: 0, transition: { duration: dur } } }}
          >
            <div className="sh-card-top">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={i.state} className="sh-status"
                  initial={{ opacity: 0, y: dy }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }} transition={{ duration: dur }}
                >
                  <span className="sh-dot" aria-hidden="true">{STATE[i.state].icon}</span>
                  <span>{STATE[i.state].label}</span>
                </motion.div>
              </AnimatePresence>
              <div className="sh-when">
                {i.since && !isNaN(i.since) ? (
                  <>
                    <span className="sh-when-v">{ageText(i.since, now)}</span>
                    <span className="sh-muted">{i.sinceLabel || 'Last data'}</span>
                  </>
                ) : null}
              </div>
            </div>
            <div className="sh-body">
              <h3>{i.name}</h3>
              <p>{i.detail || 'Waiting for a response.'}</p>
              {i.action && <p className="sh-action"><strong>What to do:</strong> {i.action}</p>}
            </div>
          </motion.article>
        ))}
      </motion.section>

      <ModelComparison />

      <p className="sh-note sh-muted">
        Data source: 3rd Autonomous Greenhouse Challenge, Wageningen University, Bleiswijk 2022 (doi.org/10.4121/21960932, CC BY 4.0). Dates are the real dates of the recording.
        Sayfa her 60 saniyede bir kendini yeniler (sekme gizliyken durur).
      </p>
    </main>
  );
}
