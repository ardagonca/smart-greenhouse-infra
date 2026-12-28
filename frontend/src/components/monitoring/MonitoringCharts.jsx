import { API, MAX_D, VPD_ALARM, periodText, shortDay } from '../../api';
import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, Cell, XAxis, YAxis, Tooltip, CartesianGrid,
  LineChart, Line, Legend, ReferenceArea, ReferenceLine,
} from 'recharts';
import { motion, useReducedMotion } from 'motion/react';
import { Reveal } from '../../motionKit';
import './MonitoringCharts.css';

// Gerçek veri: marul serası kaydı -> /api/monitoring/charts (ekipman ve bölge adları yanıtta gelir)
// Sakin seri renkleri; lejant ve ipuçları her serinin adını da gösterir.
const EQUIP_COLOR = { heat: '#a56540', vent: '#3c846f', screen: '#88b2c9' };
const ZONE_COLORS = ['#326e96', '#a06b38', '#278064', '#925e74'];
// Yığılmış seriler arasındaki ince çizgi ayrımı korur.
const EDGE = { stroke: '#fff', strokeWidth: 0.5 };
const AXIS = { fill: '#64748b', fontSize: 12 };
const LEGEND_STYLE = { fontSize: 12, color: '#475569', paddingTop: 8 };
const hour = (t) => String(t).slice(11, 16);
const fmtK = (v) => v.toFixed(2);

// VPD bantları: <0.8 nemli, 0.8-1.2 marul için referans, >1.2 kuru
// Renk körlüğü için: koyu mavi / orta yeşil / açık sarı (parlaklıkları farklı) + lejantta yazı
const binColor = (v) => (v < 0.8 ? '#467c9b' : v < 1.2 ? '#4a9277' : '#c49a54');

// Isı haritası: maviden yeşile ve kuma doğru parlaklık artışı.
const STOPS = [[0.4, [36, 75, 106]], [0.8, [69, 124, 151]], [1.2, [102, 165, 139]], [1.8, [224, 204, 136]]];
function heatColor(v) {
  if (v <= STOPS[0][0]) return `rgb(${STOPS[0][1]})`;
  for (let i = 1; i < STOPS.length; i++) {
    if (v <= STOPS[i][0]) {
      const [a, ca] = STOPS[i - 1], [b, cb] = STOPS[i], t = (v - a) / (b - a);
      return `rgb(${ca.map((c, k) => Math.round(c + (cb[k] - c) * t)).join(',')})`;
    }
  }
  return `rgb(${STOPS[STOPS.length - 1][1]})`;
}

function Tip({ active, payload, label, unit = '', digits = 1, fmt }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="mc-tip">
      <div className="mc-tip-title">{fmt ? fmt(label) : label}</div>
      {payload.filter(p => p.value != null).map(p => (
        <div key={p.dataKey} className="mc-tip-row">
          <span className="mc-dot" style={{ background: p.color || p.fill }} />
          <span>{p.name}</span>
          <strong>{(Array.isArray(p.value) ? p.value : [p.value]).map(v => Number(v).toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })).join('–')}{unit}</strong>
        </div>
      ))}
    </div>
  );
}

function Card({ title, sub, children, wide, right, visible = true }) {
  if (!visible) return null;
  return (
    <section className={`mc-card${wide ? ' mc-wide' : ''}`}>
      <header className="mc-card-head">
        <div>
          <h4>{title}</h4>
          <p>{sub}</p>
        </div>
        {right}
      </header>
      {children}
    </section>
  );
}

// 6 saat önceki tahmin ile ölçülen VPD; ikisi de o saatte biten 6 saatin ortalaması
function ForecastCheck({ days, refreshKey }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`${API}/api/ml/forecast_check?days=${days}`)
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(j => { if (live) { setD(j.data); setError(false); } })
      .catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [days, refreshKey]);

  if (!d) return <div className={`mc-state mc-wide${error ? ' bad' : ''}`} role={error ? 'alert' : 'status'}>{error ? 'Could not load the forecast check. Refresh the page to try again.' : 'Loading charts…'}</div>;

  const { rows } = d;
  const now = rows.findLast(r => r.actual != null)?.time;
  // Ölçülen ortalamanın eşiğin altında kaldığı aralıklar; tek saatlik aralık da görünsün diye bir sonraki saate uzar
  const humid = [];
  rows.forEach((r, i) => {
    if (r.actual == null || r.actual >= VPD_ALARM) return;
    const end = rows[Math.min(i + 1, rows.length - 1)].time;
    if (humid.at(-1)?.[1] === r.time) humid.at(-1)[1] = end;
    else humid.push([r.time, end]);
  });
  const dayHour = (t) => `${shortDay(t)}, ${hour(t)}`;

  return (
    <Card wide title="Did the forecast hold?" sub={`${periodText(rows[0].time, now, true)} · 6-hour mean VPD (kPa) and what the model said 6 hours earlier`}
      right={<div className="mc-legend"><span><i style={{ background: '#326e96' }} />Measured</span><span><i style={{ background: '#c2570c' }} />Forecast 6 h earlier</span><span><i style={{ background: '#cfe0ea' }} />Very humid (&lt;{VPD_ALARM})</span></div>}>
      {error && <div className="mc-note" role="alert">Could not load current data, showing the last data received.</div>}
      <dl className="mc-facts">
        <div><dt>Very humid hours foreseen</dt><dd>{d.humid ? `${d.caught} of ${d.humid}` : 'None occurred'}</dd></div>
        <div><dt>False warnings</dt><dd>{d.false} h</dd></div>
        <div><dt>Average error</dt><dd>{d.mae == null ? '--' : `${fmtK(d.mae)} kPa`}</dd></div>
      </dl>
      <div className="mc-chart" role="img" aria-label={`Measured and forecast VPD over ${days} days. ${d.caught} of ${d.humid} very humid hours were foreseen, ${d.false} false warnings.`}>
        <Reveal k={days}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows}>
              <CartesianGrid vertical={false} stroke="#eef2f7" />
              {humid.map(([a, b]) => <ReferenceArea key={a} x1={a} x2={b} fill="#cfe0ea" fillOpacity={0.6} />)}
              <XAxis dataKey="time" ticks={rows.filter(r => hour(r.time) === '00:00').map(r => r.time)} tickFormatter={shortDay} tick={AXIS} axisLine={false} tickLine={false} minTickGap={24} />
              <YAxis tick={AXIS} axisLine={false} tickLine={false} width={34} domain={[0, 'auto']} tickFormatter={v => v.toFixed(1)} />
              <Tooltip content={<Tip unit=" kPa" digits={2} fmt={dayHour} />} />
              <ReferenceLine y={VPD_ALARM} stroke="#64748b" strokeDasharray="5 4" />
              <Line type="monotone" dataKey="actual" name="Measured" stroke="#326e96" strokeWidth={2.5} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="forecast" name="Forecast 6 h earlier" stroke="#c2570c" strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </Reveal>
      </div>
      <p className="mc-heat-read">The forecast line runs 6 hours past the last measurement: that part has not happened yet in the recording.</p>
    </Card>
  );
}

export default function MonitoringCharts({ active = true, refreshKey = 0 }) {
  const [category, setCategory] = useState('climate');
  const [days, setDays] = useState(7);
  const [d, setD] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | ok | error
  const [sel, setSel] = useState(null);
  const [heatFocus, setHeatFocus] = useState([0, 0]);
  const reduce = useReducedMotion();
  const loading = status === 'loading';

  useEffect(() => {
    if (!active) return;
    let live = true;
    setStatus('loading');
    fetch(`${API}/api/monitoring/charts?days=${days}`)
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(j => {
        if (!live) return;
        setD(j.data); setStatus('ok');
      })
      .catch(() => { if (live) setStatus('error'); }); // eski veri silinmez
    return () => { live = false; };
  }, [days, active, refreshKey]);

  const head = (
    <div className="mc-head">
      <div>
        <h3>Historical data</h3>
        <p>Lettuce greenhouse recording; times are greenhouse local time.</p>
      </div>
      {category !== 'climate' ? <div className="mc-seg" role="group" aria-label="Time range">
        {[7, 14, MAX_D].map(n => (
          <button key={n} type="button" aria-pressed={days === n} onClick={() => { setSel(null); setHeatFocus([0, 0]); setDays(n); }}>{n === MAX_D ? 'Since planting' : `${n} days`}</button>
        ))}
      </div> : <span className="mc-period">24 hours</span>}
    </div>
  );

  const categories = <div className="mc-categories" role="group" aria-label="Chart type">
    {[['climate', 'Climate'], ['vpd', 'VPD analysis'], ['equipment', 'Equipment'], ['forecast', 'Forecast check']].map(([id, label]) =>
      <button key={id} aria-pressed={category === id} onClick={() => setCategory(id)}>{label}</button>)}
  </div>;

  if (!d) {
    const msg = status === 'error' ? 'Could not load chart data. Change the time range or refresh the page to try again.'
        : 'Loading charts…';
    return (
      <section className="mc-wrap">
        {head}
        {categories}
        <div className={`mc-state${status === 'error' ? ' bad' : ''}`} role={status === 'error' ? 'alert' : 'status'}>{msg}</div>
      </section>
    );
  }

  const total = d.vpd_histogram.reduce((s, b) => s + b.hours, 0);
  const inTarget = d.vpd_histogram.filter(b => b.bin >= 0.8 && b.bin < 1.2).reduce((s, b) => s + b.hours, 0);
  const usedEquip = Object.keys(d.equipment).filter(e => d.runtime_daily.some(r => (r[e] || 0) > 0));
  const heatDays = [...new Set(d.vpd_heatmap.map(c => c.day))];
  const heatMap = new Map(d.vpd_heatmap.map(c => [`${c.day}-${c.hour}`, c.vpd]));

  return (
    <section className="mc-wrap">
      {head}
      {categories}
      {status === 'error' && <div className="mc-note" role="alert">Could not load current data, showing the last data received.</div>}

      <motion.div className="mc-grid" aria-busy={loading} animate={{ opacity: loading ? 0.5 : 1 }} transition={{ duration: reduce ? 0 : 0.25 }}>
        {active && category === 'forecast' && <ForecastCheck days={days} refreshKey={refreshKey} />}

        <Card visible={active && category === 'vpd'} wide title="VPD distribution" sub={`${periodText(...d.vpd_period)} · ${total ? Math.round((inTarget / total) * 100) : 0}% within the reference range`}
          right={<div className="mc-legend"><span><i style={{ background: '#467c9b' }} />Humid &lt;0.8</span><span><i style={{ background: '#4a9277' }} />Reference 0.8–1.2</span><span><i style={{ background: '#c49a54' }} />Dry ≥1.2</span></div>}>
          <div className="mc-chart">
            <Reveal k={d.days}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={d.vpd_histogram} barCategoryGap="12%">
                  <CartesianGrid vertical={false} stroke="#eef2f7" />
                  <XAxis dataKey="bin" tick={AXIS} axisLine={false} tickLine={false} tickFormatter={v => v.toFixed(1)} />
                  <YAxis tick={AXIS} axisLine={false} tickLine={false} width={34} />
                  <Tooltip cursor={{ fill: 'rgba(148,163,184,0.12)' }} content={<Tip unit=" h" digits={0} fmt={v => `VPD ${Number(v).toFixed(1)}–${(Number(v) + 0.1).toFixed(1)} kPa`} />} />
                  <Bar dataKey="hours" name="Duration" radius={[8, 8, 0, 0]} isAnimationActive={false} {...EDGE}>
                    {d.vpd_histogram.map(b => <Cell key={b.bin} fill={binColor(b.bin)} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Reveal>
          </div>
        </Card>

        <Card visible={active && category === 'equipment'} wide title="Equipment run time" sub={`Daily total (min) · ${periodText(d.runtime_daily[0]?.day, d.runtime_daily.at(-1)?.day)}`}>
          <div className="mc-chart">
            <Reveal k={d.days}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={d.runtime_daily} barCategoryGap="22%">
                  <CartesianGrid vertical={false} stroke="#eef2f7" />
                  <XAxis dataKey="day" tickFormatter={shortDay} minTickGap={16} tick={AXIS} axisLine={false} tickLine={false} />
                  <YAxis tick={AXIS} axisLine={false} tickLine={false} width={40} />
                  <Tooltip cursor={{ fill: 'rgba(148,163,184,0.12)' }} content={<Tip unit=" min" fmt={shortDay} />} />
                  {usedEquip.map((e, k) => (
                    <Bar key={e} dataKey={e} name={d.equipment[e]} stackId="a" fill={EQUIP_COLOR[e] || '#64748b'} {...EDGE}
                      radius={k === usedEquip.length - 1 ? [6, 6, 0, 0] : 0} isAnimationActive={false} />
                  ))}
                  <Legend iconType="circle" iconSize={8} wrapperStyle={LEGEND_STYLE} />
                </BarChart>
              </ResponsiveContainer>
            </Reveal>
          </div>
        </Card>

        <Card visible={active && category === 'climate'} wide title="Compartment temperatures" sub={`${periodText(d.zones_24h[0]?.time, d.zones_24h.at(-1)?.time, true)} (°C)`}>
          <div className="mc-chart">
            <Reveal k="zones">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={d.zones_24h}>
                  <CartesianGrid vertical={false} stroke="#eef2f7" />
                  <XAxis dataKey="time" tickFormatter={hour} tick={AXIS} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={28} />
                  <YAxis tick={AXIS} axisLine={false} tickLine={false} width={34} domain={['dataMin - 1', 'dataMax + 1']} tickFormatter={v => Math.round(v)} />
                  <Tooltip content={<Tip unit=" °C" fmt={hour} />} />
                  {Object.entries(d.zones).map(([k, label], i) => (
                    <Line key={k} type="monotone" dataKey={k} name={label} stroke={ZONE_COLORS[i]} strokeWidth={2.5} dot={false} connectNulls isAnimationActive={false} />
                  ))}
                  <Legend iconType="circle" iconSize={8} wrapperStyle={LEGEND_STYLE} />
                </LineChart>
              </ResponsiveContainer>
            </Reveal>
          </div>
        </Card>

        <Card visible={active && category === 'vpd'} wide title="VPD heatmap" sub={`${periodText(heatDays[0], heatDays.at(-1))} · hour × day, mean VPD (kPa)`}
          right={<div className="mc-scale"><span>0.4 (humid)</span><i /><span>1.8 (dry)</span></div>}>
          <div className="mc-heat" role="grid" aria-label={`VPD heatmap, ${heatDays.length} days. Blue is humid, green is reference, sand is dry. Use the arrow keys to move between cells.`}>
            <div className="mc-heat-hours" aria-hidden="true">
              <span />
              {Array.from({ length: 24 }, (_, h) => <span key={h}>{h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span>)}
            </div>
            {heatDays.map((day, row) => (
              <div className="mc-heat-row" key={day} role="row">
                <span className="mc-heat-day" role="rowheader">{shortDay(day)}</span>
                {Array.from({ length: 24 }, (_, h) => {
                  const v = heatMap.get(`${day}-${h}`);
                  const txt = v == null ? `${shortDay(day)}, ${h}:00: no data` : `${shortDay(day)}, ${h}:00: ${fmtK(v)} kPa`;
                  return (
                    <button key={h} className={`mc-cell${sel === txt ? ' sel' : ''}`} title={txt} role="gridcell" aria-label={txt}
                      data-cell={`${row}-${h}`} tabIndex={heatFocus[0] === row && heatFocus[1] === h ? 0 : -1}
                      onFocus={() => { setHeatFocus([row, h]); setSel(txt); }} onClick={() => setSel(txt)}
                      onKeyDown={e => {
                        const [r, c] = e.key === 'ArrowRight' ? [row, Math.min(23, h + 1)]
                          : e.key === 'ArrowLeft' ? [row, Math.max(0, h - 1)]
                            : e.key === 'ArrowDown' ? [Math.min(heatDays.length - 1, row + 1), h]
                              : e.key === 'ArrowUp' ? [Math.max(0, row - 1), h]
                                : e.key === 'Home' ? [row, 0] : e.key === 'End' ? [row, 23] : [];
                        if (r == null) return;
                        e.preventDefault();
                        e.currentTarget.closest('.mc-heat').querySelector(`[data-cell="${r}-${c}"]`)?.focus();
                      }}
                      style={v == null ? undefined : { background: heatColor(v) }} />
                  );
                })}
              </div>
            ))}
          </div>
          <p className="mc-heat-read" aria-live="polite">{sel || 'Click a cell to see its value.'}</p>
          <table className="mc-sr">
            <caption>Daily VPD summary (greenhouse time)</caption>
            <thead><tr><th>Day</th><th>Mean VPD (kPa)</th><th>Driest hour</th></tr></thead>
            <tbody>
              {heatDays.map(day => {
                const hs = Array.from({ length: 24 }, (_, h) => [h, heatMap.get(`${day}-${h}`)]).filter(([, v]) => v != null);
                if (!hs.length) return <tr key={day}><td>{shortDay(day)}</td><td>no data</td><td>no data</td></tr>;
                const dry = hs.reduce((a, b) => (b[1] > a[1] ? b : a));
                return <tr key={day}><td>{shortDay(day)}</td><td>{fmtK(hs.reduce((s, [, v]) => s + v, 0) / hs.length)}</td><td>{dry[0]}:00: {fmtK(dry[1])} kPa</td></tr>;
              })}
            </tbody>
          </table>
        </Card>
      </motion.div>
    </section>
  );
}
