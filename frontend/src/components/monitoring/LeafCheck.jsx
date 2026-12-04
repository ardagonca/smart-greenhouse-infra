import { API } from '../../api';
import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import { BorderBeam } from '@/components/ui/border-beam';
import { DotPattern } from '@/components/ui/dot-pattern';
import { BlurFade } from '@/components/ui/blur-fade';
import { NumberTicker } from '@/components/ui/number-ticker';
import { AnimatedShinyText } from '@/components/ui/animated-shiny-text';
import { CLS, clsName, clsColor, pct } from './leafClasses';
import './LeafCheck.css';

const STEPS = ['Fotoğraf hazırlanıyor', 'Yaprak bölgesi kırpılıyor', 'Model belirtileri arıyor', 'Karar bölgeleri haritalanıyor', 'Lezyon alanı ölçülüyor'];
const MIN_SCAN_MS = 2400; // istek hızlı dönse de tarama animasyonu okunabilsin
const CONF_MIN = 0.7; // backend vision.CONF_MIN ile aynı
const MOIST_MIN = 0.5; // backend vision.LEAF_MOIST_MIN ile aynı
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- kısa yorumlar: her grafiğin tek satırlık özeti ---------- */
function probText(probs) {
  const [[c1, p1], [c2, p2]] = Object.entries(probs).sort((a, b) => b[1] - a[1]);
  return p1 - p2 < 0.2 ? `${clsName(c1)} ile ${clsName(c2)} birbirine yakın` : `Belirgin şekilde ${clsName(c1)}`;
}
function confText(confident) {
  return confident ? 'Eşiğin üstünde, sonuç güvenilir' : 'Eşiğin altında, daha net bir fotoğraf deneyin';
}
function hotRegion(grid) {
  const n = grid.length;
  let bi = 0; let bj = 0;
  grid.forEach((row, i) => row.forEach((v, j) => { if (v > grid[bi][bj]) { bi = i; bj = j; } }));
  const v = ['üst', 'orta', 'alt'][Math.min(2, Math.floor((bi * 3) / n))];
  const h = ['sol', 'orta', 'sağ'][Math.min(2, Math.floor((bj * 3) / n))];
  return v === 'orta' ? (h === 'orta' ? 'orta' : h) : h === 'orta' ? v : `${v} ${h}`;
}
function heatText(grid) {
  const cells = grid.flat();
  const spread = cells.filter((v) => v >= 0.5).length / cells.length;
  return `Odak: ${hotRegion(grid)} · ${spread <= 0.25 ? 'yerel' : spread <= 0.5 ? 'dağınık' : 'yaygın'}`;
}
function lesionText(r) {
  if (r == null) return 'Bitki alanı bulunamadı';
  return r < 0.05 ? 'Az leke' : r < 0.2 ? 'Orta düzeyde leke' : 'Yaygın leke';
}
function moistText(m, confident) {
  if (!confident) return 'Emin olunmadığı için alarma etki etmez';
  return m >= MOIST_MIN ? 'Nem alarmının önceliğini yükseltir' : 'Nem alarmına etkisi yok';
}
function historyText(rows, top) {
  if (rows.length <= 1) return 'İlk kontrol';
  const same = rows.filter((x) => x.top_class === top).length;
  return `${rows.length} kontrolün ${same}'inde aynı sonuç`;
}

/* ---------- grafik parçaları ---------- */
// Yarım daire gösterge; threshold çentiği eşiği gösterir
function Gauge({ value, threshold, color, label }) {
  const arc = 'M 12 62 A 48 48 0 0 1 108 62';
  const a = Math.PI * (1 - threshold);
  const pt = (r) => [60 + r * Math.cos(a), 62 - r * Math.sin(a)];
  const [x1, y1] = pt(38); const [x2, y2] = pt(58);
  return (
    <div className="lv-gauge">
      <svg viewBox="0 0 120 70" role="img" aria-label={label}>
        <path d={arc} className="lv-gauge-bg" />
        <motion.path d={arc} stroke={color} className="lv-gauge-fg" initial={{ pathLength: 0 }} animate={{ pathLength: Math.max(0.001, value) }} transition={{ duration: 1.1, ease: 'easeOut', delay: 0.25 }} />
        <line x1={x1} y1={y1} x2={x2} y2={y2} className="lv-gauge-tick" />
      </svg>
      <div className="lv-gauge-val"><NumberTicker className="lv-num" value={value * 100} decimalPlaces={0} />%</div>
      <span className="lv-gauge-thr">eşik {pct(threshold)}</span>
    </div>
  );
}

function Donut({ probs }) {
  const data = Object.keys(CLS).map((c) => ({ c, v: probs[c] ?? 0 }));
  const top = data.reduce((a, b) => (b.v > a.v ? b : a));
  return (
    <div className="lv-donut">
      <div className="lv-donut-chart">
        <ResponsiveContainer>
          <PieChart>
            <Pie data={data} dataKey="v" innerRadius="62%" outerRadius="92%" paddingAngle={1.5} startAngle={90} endAngle={-270} stroke="none" animationDuration={900}>
              {data.map((d) => <Cell key={d.c} fill={clsColor(d.c)} />)}
            </Pie>
            <Tooltip content={({ active, payload }) => active && payload?.length ? <div className="lv-tip">{clsName(payload[0].payload.c)} · {pct(payload[0].payload.v, 1)}</div> : null} />
          </PieChart>
        </ResponsiveContainer>
        <div className="lv-donut-mid"><b style={{ color: clsColor(top.c) }}>{pct(top.v)}</b><span>{clsName(top.c)}</span></div>
      </div>
      <ul className="lv-legend">
        {[...data].sort((a, b) => b.v - a.v).map((d) => (
          <li key={d.c}><i style={{ background: clsColor(d.c) }} />{clsName(d.c)}<b>{pct(d.v, 1)}</b></li>
        ))}
      </ul>
    </div>
  );
}

function HeatMini({ grid }) {
  return (
    <div className="lv-heatmini" style={{ gridTemplateColumns: `repeat(${grid.length}, 1fr)` }} role="img" aria-label="Karar bölgeleri ızgarası">
      {grid.flat().map((v, i) => <i key={i} style={{ background: `rgba(220,38,38,${(0.08 + v * 0.85).toFixed(2)})` }} title={pct(v)} />)}
    </div>
  );
}

function LesionBar({ r }) {
  const MAX = 0.4; // ölçek %40'ta kesilir: küçük oranlar okunabilsin
  return (
    <div className="lv-lesion">
      <div className="lv-lesion-big">{r == null ? '—' : <><NumberTicker className="lv-num" value={r * 100} decimalPlaces={1} />%</>}</div>
      <div className="lv-lesion-track">
        <i className="z1" /><i className="z2" /><i className="z3" />
        {r != null && <motion.b initial={{ left: 0 }} animate={{ left: `${Math.min(r, MAX) / MAX * 100}%` }} transition={{ duration: 1, ease: 'easeOut', delay: 0.3 }} />}
      </div>
      <div className="lv-lesion-ticks"><span>%0</span><span>az · %5</span><span>orta · %20</span><span>%40+</span></div>
    </div>
  );
}

function HistoryDots({ rows }) {
  const seq = [...rows].reverse(); // eskiden yeniye, en sağdaki bu fotoğraf
  return (
    <div className="lv-hist">
      {seq.map((x, i) => (
        <i key={i} className={i === seq.length - 1 ? 'now' : ''} style={{ background: clsColor(x.top_class), opacity: x.confident ? 1 : 0.45 }}
          title={`${clsName(x.top_class)} · ${pct(x.confidence)} · ${new Date(x.time).toLocaleString('tr-TR')}`} />
      ))}
      <span className="lv-hist-cap">eski → yeni (soluk: emin değil)</span>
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
        <img src={src} alt="Analiz edilen yaprak" />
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
      setErr('JPG veya PNG biçiminde, en fazla 5 MB bir fotoğraf seçin.');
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
      const h = await fetch(`${API}/api/vision/history?limit=10`).then((x) => x.json()).catch(() => null);
      setHist(h?.data ?? []);
      setR(j); setHeat(true);
    } catch (x) {
      setPrev(null);
      setErr(x instanceof TypeError ? 'Sunucuya ulaşılamadı. Bağlantıyı kontrol edip tekrar deneyin.' : `Görüntü analiz edilemedi: ${x.message}`);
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
    <section className={`lv${over ? ' over' : ''}`} aria-label="Yaprak kontrolü" {...drag}>
      {!busy && !r && (
        <label className="lv-drop">
          <DotPattern width={18} height={18} cr={1.1} className="lv-dots" />
          <BorderBeam size={160} duration={7} colorFrom="#34d399" colorTo="#0ea5e9" borderWidth={1.5} />
          <input type="file" accept="image/jpeg,image/png" aria-label="Marul yaprağı fotoğrafı seç" onChange={pick} />
          <span className="lv-drop-icon" aria-hidden="true">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>
          </span>
          <b>{over ? 'Bırakın, analiz başlasın' : 'Marul yaprağı fotoğrafını buraya sürükleyin'}</b>
          <span className="lv-drop-or">veya <u>bilgisayardan seçin</u></span>
          <span className="lv-drop-hint" title="Model marulda eğitildi, orkideyi tanımaz. Kesin tanı yerine geçmez.">JPG / PNG · en çok 5 MB</span>
        </label>
      )}

      {busy && prev && <Scanning src={prev} step={step} />}

      {err && <p className="lv-err" role="alert">{err}</p>}

      {r && !busy && (
        <>
          <BlurFade className="lv-summary">
            <div className="lv-photo-col">
              <div className="lv-photo">
                <img src={prev} alt="Analiz edilen yaprak" />
                {heat && r.occlusion && <Overlay r={r} />}
              </div>
              <div className="lv-toggle" role="group" aria-label="Görünüm">
                <button type="button" aria-pressed={!heat} onClick={() => setHeat(false)}>Fotoğraf</button>
                <button type="button" aria-pressed={heat} onClick={() => setHeat(true)}>Isı haritası</button>
              </div>
            </div>
            <div className="lv-verdict" aria-live="polite">
              <h4 style={{ color: r.color }}>{r.diagnosis}</h4>
              <div className="lv-chips">
                {r.confident != null && <span className={`lv-chip ${r.confident ? 'ok' : 'warn'}`}>{r.confident ? 'Güvenilir sonuç' : 'Emin değilim'}</span>}
                {r.top3 && <span className="lv-chip">{healthy ? 'Belirti yok' : 'Belirti var'}</span>}
              </div>
              {r.confidence != null && <div className="lv-big"><NumberTicker className="lv-num" value={r.confidence * 100} decimalPlaces={1} /><small>% güven</small></div>}
              <p className="lv-rec">{r.recommendation}</p>
              {r.note && <p className="lv-drop-hint">{r.note}</p>}
              <label className="lv-btn">
                <input type="file" accept="image/jpeg,image/png" aria-label="Yeni fotoğraf seç" onChange={pick} />
                Yeni fotoğraf yükle
              </label>
            </div>
          </BlurFade>

          {r.probs && <div className="lv-cards">{/* renk kuralı yedeğinde (model yok) olasılık yok, kartlar çizilmez */}
            <InsightCard delay={0.05} title="Olasılıklar" text={probText(r.probs)}><Donut probs={r.probs} /></InsightCard>
            <InsightCard delay={0.12} title="Güven" text={confText(r.confident)}>
              <Gauge value={r.confidence} threshold={CONF_MIN} color={r.confident ? '#16a34a' : '#f59e0b'} label={`Güven ${pct(r.confidence)}`} />
            </InsightCard>
            {r.occlusion && <InsightCard delay={0.19} title="Odak bölgesi" text={heatText(r.occlusion.grid)}><HeatMini grid={r.occlusion.grid} /></InsightCard>}
            <InsightCard delay={0.26} title="Leke oranı" text={lesionText(r.lesion_ratio)}><LesionBar r={r.lesion_ratio} /></InsightCard>
            <InsightCard delay={0.33} title="Nem riski" text={moistText(r.moist_prob, r.confident)}>
              <Gauge value={r.moist_prob} threshold={MOIST_MIN} color={r.moist_prob >= MOIST_MIN ? '#dc2626' : '#2563eb'} label={`Neme bağlı hastalık olasılığı ${pct(r.moist_prob)}`} />
            </InsightCard>
            <InsightCard delay={0.4} wide title="Son kontroller" text={historyText(hist, r.top3[0].class)}><HistoryDots rows={hist} /></InsightCard>
          </div>}
        </>
      )}
    </section>
  );
}
