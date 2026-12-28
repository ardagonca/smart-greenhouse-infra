import { API } from '../../api';
import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { BorderBeam } from '@/components/ui/border-beam';
import { DotPattern } from '@/components/ui/dot-pattern';
import { BlurFade } from '@/components/ui/blur-fade';
import { NumberTicker } from '@/components/ui/number-ticker';
import { AnimatedShinyText } from '@/components/ui/animated-shiny-text';
import { CLS, clsName, clsColor, isWeak, resultName, pct } from './leafClasses';
import './LeafCheck.css';

const STEPS = ['Preparing the photo', 'Cropping the leaf area', 'Looking for symptoms', 'Mapping decision regions', 'Measuring lesion area'];
const MIN_SCAN_MS = 2400; // istek hızlı dönse de tarama animasyonu okunabilsin
const CONF_MIN = 0.7; // backend vision.CONF_MIN ile aynı
const MOIST_MIN = 0.5; // backend vision.LEAF_MOIST_MIN ile aynı
const MOIST = ['downy_mildew', 'other_fungal', 'bacterial']; // backend vision.MOIST ile aynı
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- kısa yorumlar: her grafiğin tek satırlık özeti ---------- */
function probText(probs) {
  const [[c1, p1], [c2, p2]] = Object.entries(probs).sort((a, b) => b[1] - a[1]);
  if (isWeak(c1)) return `Closest type is ${clsName(c1)}, but the model cannot tell this type apart reliably`;
  return p1 - p2 < 0.2 ? `${clsName(c1)} and ${clsName(c2)} are close` : `Clearly ${clsName(c1)}`;
}
// zayıf sınıfta sonuç "neme bağlı" olduğundan neme bağlı üç sınıfın hepsi doğru sayılır
const hits = (said, top) => {
  const n = Object.values(said).reduce((a, b) => a + b, 0);
  const ok = isWeak(top) ? MOIST.reduce((a, c) => a + said[c], 0) : said[top];
  return [ok, n, n ? ok / n : 0];
};
function saidText(said, top) {
  const p = hits(said, top)[2];
  return p >= 0.8 ? 'The model is usually right about this result' : p >= 0.6 ? 'The model is sometimes wrong about this result' : 'The model is often wrong about this result, ask an expert';
}
function hotRegion(grid) {
  const n = grid.length;
  let bi = 0; let bj = 0;
  grid.forEach((row, i) => row.forEach((v, j) => { if (v > grid[bi][bj]) { bi = i; bj = j; } }));
  const v = ['top', 'center', 'bottom'][Math.min(2, Math.floor((bi * 3) / n))];
  const h = ['left', 'center', 'right'][Math.min(2, Math.floor((bj * 3) / n))];
  return v === 'center' ? h : h === 'center' ? v : `${v} ${h}`;
}
function heatText(grid) {
  const cells = grid.flat();
  const spread = cells.filter((v) => v >= 0.5).length / cells.length;
  return `Focus: ${hotRegion(grid)} · ${spread <= 0.25 ? 'local' : spread <= 0.5 ? 'scattered' : 'widespread'}`;
}
function lesionText(r) {
  if (r == null) return 'No plant area found';
  return r < 0.05 ? 'Few spots' : r < 0.2 ? 'Moderate spotting' : 'Widespread spotting';
}
function moistText(m, confident) {
  if (!confident) return 'Not certain, so it does not affect the alarm';
  return m >= MOIST_MIN ? 'Raises the priority of the humidity alarm' : 'No effect on the humidity alarm';
}
function historyText(rows, top) {
  if (!rows.length) return 'Could not load history';
  if (rows.length === 1) return 'First check';
  const same = rows.filter((x) => resultName(x.top_class) === resultName(top)).length;
  return `${same} of the last ${rows.length} checks: ${resultName(top)}`;
}

/* ---------- grafik parçaları ---------- */
// Sınıf başına bir çubuk, büyükten küçüğe; threshold verilirse kesik çizgiyle gösterilir
function ClassBars({ rows, threshold }) {
  return (
    <ul className="lv-bars">
      {[...rows].sort((a, b) => b.v - a.v).map((d, i) => (
        <li key={d.c} title={d.tip}>
          <span>{clsName(d.c)}</span>
          <div className="lv-bar">
            <motion.i style={{ background: clsColor(d.c) }} initial={{ width: 0 }} animate={{ width: `${d.v * 100}%` }} transition={{ duration: 0.8, ease: 'easeOut', delay: 0.15 + i * 0.06 }} />
            {threshold && <em style={{ left: `${threshold * 100}%` }} />}
          </div>
          <b>{d.label}</b>
        </li>
      ))}
    </ul>
  );
}

function Probs({ probs }) {
  return (
    <div className="lv-stack lv-probs">
      <ClassBars threshold={CONF_MIN} rows={Object.keys(CLS).map((c) => ({ c, v: probs[c] ?? 0, label: pct(probs[c] ?? 0, 1), tip: `${clsName(c)}: ${pct(probs[c] ?? 0, 1)}` }))} />
      <span className="lv-cap lv-cap-line">{pct(CONF_MIN)} confidence threshold: below it the result is "Not sure"</span>
    </div>
  );
}

// Çapraz doğrulama: model bu sonucu verdiğinde gerçekte ne çıkmış
function Said({ said, top }) {
  const [ok, n, p] = hits(said, top);
  return (
    <div className="lv-stack">
      <div className="lv-fig"><b><NumberTicker className="lv-num" value={p * 100} decimalPlaces={0} />%</b><span>{isWeak(top) ? `In testing it said "${clsName(top)}" ${n} times: ${ok} were moisture-related, ${said[top]} were exactly this type` : `In testing it said "${clsName(top)}" ${n} times and was right ${ok} times`}</span></div>
      <span className="lv-cap">What it really was (photo groups)</span>
      <ClassBars rows={Object.keys(CLS).map((c) => ({ c, v: n ? said[c] / n : 0, label: said[c], tip: `Really ${clsName(c)}: ${said[c]} / ${n}` }))} />
    </div>
  );
}

function HeatMini({ grid }) {
  return (
    <div className="lv-stack lv-center">
      <div className="lv-heatmini" style={{ gridTemplateColumns: `repeat(${grid.length}, 1fr)` }} role="img" aria-label={`Decision region grid. ${heatText(grid)}`}>
        {grid.flat().map((v, i) => (
          <i key={i} style={{ background: `color-mix(in srgb, #b91c1c ${Math.round(6 + v * 94)}%, #fff)`, color: v > 0.5 ? '#fff' : '#1e293b' }} title={`${pct(v)} of the most influential region`}>{Math.round(v * 100)}</i>
        ))}
      </div>
      <div className="lv-ramp"><span>no effect</span><i /><span>strongest = 100</span></div>
    </div>
  );
}

// 100 kare = bitki alanı; dolu kareler lekeli payı gösterir
function Lesion({ r }) {
  const MAX = 0.4; // ölçek %40'ta kesilir: küçük oranlar okunabilsin
  if (r == null) return <div className="lv-fig"><b>—</b></div>;
  const n = Math.round(r * 100);
  return (
    <div className="lv-stack">
      <div className="lv-lesion-top">
        <div className="lv-waffle" role="img" aria-label={`${pct(r, 1)} of the plant area is spotted`}>
          {Array.from({ length: 100 }, (_, i) => <i key={i} className={i < n ? 'on' : ''} style={{ animationDelay: `${i * 6}ms` }} />)}
        </div>
        <div className="lv-fig lv-fig-col"><b><NumberTicker className="lv-num" value={r * 100} decimalPlaces={1} />%</b><span>Spotted share of the plant area. Each square is 1%.</span></div>
      </div>
      <div className="lv-lesion">
        <div className="lv-lesion-track">
          <i className="z1" /><i className="z2" /><i className="z3" />
          <motion.b initial={{ left: 0 }} animate={{ left: `${Math.min(r, MAX) / MAX * 100}%` }} transition={{ duration: 1, ease: 'easeOut', delay: 0.3 }} />
        </div>
        <div className="lv-lesion-ticks"><span style={{ left: 0 }}>0%</span><span style={{ left: '12.5%' }}>5%</span><span style={{ left: '50%' }}>20%</span><span style={{ left: '100%' }}>40%+</span></div>
        <div className="lv-lesion-zones"><span>few</span><span>moderate</span><span>widespread</span></div>
      </div>
    </div>
  );
}

// Neme bağlı üç hastalığın olasılık toplamı, parçalarıyla
function Moist({ probs, total }) {
  return (
    <div className="lv-stack">
      <div className="lv-fig"><b><NumberTicker className="lv-num" value={total * 100} decimalPlaces={0} />%</b><span>Combined probability of the three moisture-related diseases</span></div>
      <div className="lv-moist" role="img" aria-label={`Moisture-related disease probability ${pct(total)}, threshold ${pct(MOIST_MIN)}`}>
        <div>{MOIST.map((c) => <motion.i key={c} title={`${clsName(c)}: ${pct(probs[c], 1)}`} style={{ background: clsColor(c) }} initial={{ width: 0 }} animate={{ width: `${probs[c] * 100}%` }} transition={{ duration: 0.8, ease: 'easeOut', delay: 0.2 }} />)}</div>
        <em style={{ left: `${MOIST_MIN * 100}%` }} />
      </div>
      <span className="lv-cap lv-cap-line">{pct(MOIST_MIN)} alarm priority threshold</span>
      <ul className="lv-legend">{MOIST.map((c) => <li key={c}><i style={{ background: clsColor(c) }} />{clsName(c)}<b>{pct(probs[c], 1)}</b></li>)}</ul>
    </div>
  );
}

// Her kontrol bir sütun: yükseklik güven, altında sonuç ve tarih
function History({ rows }) {
  const seq = [...rows].reverse(); // eskiden yeniye, en sağdaki bu fotoğraf
  const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return (
    <div className="lv-hist">
      <div className="lv-hist-plot" style={{ gridTemplateColumns: `repeat(${seq.length}, minmax(84px, 1fr))` }}>
        {seq.map((x, i) => (
          <div key={x.time} className={`lv-hist-col${i === seq.length - 1 ? ' now' : ''}`} title={`${clsName(x.top_class)} · ${pct(x.confidence)}${x.confident ? '' : ' · not sure'} · ${new Date(x.time).toLocaleString('en-GB')}`}>
            <div className="lv-hist-slot">
              <em style={{ bottom: `${CONF_MIN * 100}%` }} />
              <b>{pct(x.confidence)}</b>
              <motion.i style={{ background: clsColor(x.top_class), opacity: x.confident ? 1 : 0.4 }} initial={{ height: 0 }} animate={{ height: `${x.confidence * 100}%` }} transition={{ duration: 0.6, ease: 'easeOut', delay: 0.2 + i * 0.04 }} />
            </div>
            <span>{resultName(x.top_class)}</span>
            <small>{i === seq.length - 1 ? 'This photo' : day(x.time)}</small>
          </div>
        ))}
      </div>
      <span className="lv-cap lv-cap-line">{pct(CONF_MIN)} confidence threshold · bar height is confidence, faded bars are "Not sure"</span>
    </div>
  );
}

const InsightCard = ({ title, text, delay, wide, children }) => (
  <BlurFade delay={delay} className={`lv-card${wide ? ' lv-wide' : ''}`}>
    <div className="mn-card-head"><h3>{title}</h3></div>
    <div className="lv-viz">{children}</div>
    <p className="lv-say">{text}</p>
  </BlurFade>
);

/* ---------- aşamalar ---------- */
function Overlay({ r }) {
  const o = r.occlusion;
  return (
    <div className="lv-occ" style={{ inset: `${((1 - o.crop) / 2) * 100}%`, gridTemplateColumns: `repeat(${o.grid.length}, 1fr)` }}>
      {o.grid.flat().map((v, i) => <i key={i} style={{ background: `rgba(239,68,68,${(v * 0.6).toFixed(2)})` }} />)}
    </div>
  );
}

function Scanning({ src, step }) {
  return (
    <div className="lv-scan">
      <div className="lv-frame">
        <img src={src} alt="Analysed leaf" />
        <div className="lv-scan-grid" />
        <div className="lv-scan-line" />
        {['tl', 'tr', 'bl', 'br'].map((k) => <span key={k} className={`lv-corner ${k}`} />)}
        <BorderBeam size={120} duration={3} colorFrom="#34d399" colorTo="#0ea5e9" borderWidth={2} />
      </div>
      <ol className="lv-steps" aria-live="polite">
        {STEPS.map((s, i) => (
          <li key={s} className={i < step ? 'done' : i === step ? 'active' : ''}>
            <span className="lv-step-dot">{i < step ? '✓' : ''}</span>
            {i === step ? <AnimatedShinyText className="mx-0 max-w-none">{s}…</AnimatedShinyText> : s}
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function LeafCheck() {
  const [prev, setPrev] = useState(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [err, setErr] = useState(null);
  const [r, setR] = useState(null);
  const [over, setOver] = useState(false);
  const [heat, setHeat] = useState(true);
  const [hist, setHist] = useState([]);

  // Önizleme nesne adresi bellekte kalmasın
  useEffect(() => () => prev && URL.revokeObjectURL(prev), [prev]);
  // Tarama adımları: istek sürerken sırayla ilerler, son adımda bekler
  useEffect(() => {
    if (!busy) return;
    setStep(0);
    const id = setInterval(() => setStep((s) => Math.min(s + 1, STEPS.length - 1)), MIN_SCAN_MS / STEPS.length);
    return () => clearInterval(id);
  }, [busy]);

  const analyze = async (file) => {
    if (!file || busy) return;
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setErr('Choose a JPG or PNG photo of up to 5 MB.');
      return;
    }
    setPrev(URL.createObjectURL(file)); setR(null); setErr(null); setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const [res] = await Promise.all([fetch(`${API}/api/vision/inspect-leaf`, { method: 'POST', body: fd }), sleep(MIN_SCAN_MS)]);
      const j = await res.json().catch(() => null);
      if (j?.status === 'not_leaf') { setPrev(null); setErr(j.message); return; } // yaprak yok: teşhis yapılmadı, kayıt tutulmadı
      if (!res.ok || !j || j.status !== 'success') throw new Error(j?.message || `HTTP ${res.status}`);
      const h = await fetch(`${API}/api/vision/history?limit=8`).then((x) => x.json()).catch(() => null);
      setHist(h?.data ?? []);
      setR(j); setHeat(true);
    } catch (x) {
      setPrev(null);
      setErr(x instanceof TypeError ? 'Could not reach the server. Check the connection and try again.' : `Could not analyse the image: ${x.message}`);
    } finally { setBusy(false); }
  };
  const pick = (e) => { const f = e.target.files[0]; e.target.value = ''; analyze(f); }; // value sıfırlanır: aynı dosya yeniden seçilebilsin
  const drag = {
    onDragOver: (e) => { e.preventDefault(); if (!busy) setOver(true); },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: (e) => { e.preventDefault(); setOver(false); analyze(e.dataTransfer.files[0]); },
  };

  const healthy = r?.top3?.[0]?.class === 'healthy';
  return (
    <section className={`lv${over ? ' over' : ''}`} aria-label="Leaf check" {...drag}>
      {!busy && !r && (
        <label className="lv-drop">
          <DotPattern width={18} height={18} cr={1.1} className="lv-dots" />
          <BorderBeam size={160} duration={7} colorFrom="#34d399" colorTo="#0ea5e9" borderWidth={1.5} />
          <input type="file" accept="image/jpeg,image/png" aria-label="Choose a lettuce leaf photo" onChange={pick} />
          <span className="lv-drop-icon" aria-hidden="true">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>
          </span>
          <b>{over ? 'Drop to start the analysis' : 'Drag a lettuce leaf photo here'}</b>
          <span className="lv-drop-or">or <u>choose from your computer</u></span>
          <span className="lv-drop-hint" title="The model was trained on lettuce. It does not replace a proper diagnosis.">JPG / PNG · up to 5 MB</span>
        </label>
      )}

      {busy && prev && <Scanning src={prev} step={step} />}

      {err && <p className="lv-err" role="alert">{err}</p>}

      {r && !busy && (
        <>
          <BlurFade className="lv-summary">
            <div className="lv-photo-col">
              <div className="lv-photo">
                <img src={prev} alt="Analysed leaf" />
                {heat && r.occlusion && <Overlay r={r} />}
              </div>
              <div className="lv-toggle" role="group" aria-label="View">
                <button type="button" aria-pressed={!heat} onClick={() => setHeat(false)}>Photo</button>
                <button type="button" aria-pressed={heat} onClick={() => setHeat(true)}>Heatmap</button>
              </div>
            </div>
            <div className="lv-verdict" aria-live="polite">
              <h4 style={{ color: r.color }}>{r.diagnosis}</h4>
              <div className="lv-chips">
                {r.confident != null && <span className={`lv-chip ${r.confident ? 'ok' : 'warn'}`}>{r.confident ? 'High confidence' : 'Not sure'}</span>}
                {r.top3 && <span className="lv-chip">{healthy ? 'No symptoms' : 'Symptoms found'}</span>}
              </div>
              {r.confidence != null && <div className="lv-big"><NumberTicker className="lv-num" value={(r.confident && isWeak(r.top3?.[0]?.class) ? r.moist_prob : r.confidence) * 100} decimalPlaces={1} /><small>% confidence</small></div>}
              <p className="lv-rec">{r.recommendation}</p>
              {r.note && <p className="lv-drop-hint">{r.note}</p>}
              <label className="lv-btn">
                <input type="file" accept="image/jpeg,image/png" aria-label="Choose a new photo" onChange={pick} />
                Upload a new photo
              </label>
            </div>
          </BlurFade>

          {r.probs && <div className="lv-cards">{/* renk kuralı yedeğinde (model yok) olasılık yok, kartlar çizilmez */}
            <InsightCard delay={0.05} title="Probabilities" text={probText(r.probs)}><Probs probs={r.probs} /></InsightCard>
            {r.said && <InsightCard delay={0.12} title="How often is this result right?" text={saidText(r.said, r.top3[0].class)}><Said said={r.said} top={r.top3[0].class} /></InsightCard>}
            {r.occlusion && <InsightCard delay={0.19} title="Where did the model look?" text={heatText(r.occlusion.grid)}><HeatMini grid={r.occlusion.grid} /></InsightCard>}
            <InsightCard delay={0.26} title="Spotted area" text={`${lesionText(r.lesion_ratio)} · rough colour-based estimate`}><Lesion r={r.lesion_ratio} /></InsightCard>
            <InsightCard delay={0.33} title="Moisture risk" text={moistText(r.moist_prob, r.confident)}><Moist probs={r.probs} total={r.moist_prob} /></InsightCard>
            <InsightCard delay={0.4} wide title="Recent checks" text={historyText(hist, r.top3[0].class)}>{hist.length > 0 && <History rows={hist} />}</InsightCard>
          </div>}
        </>
      )}
    </section>
  );
}
