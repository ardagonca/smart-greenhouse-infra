import { API, MAX_D, SERA_TZ, VPD_ALARM, periodText } from '../../api';
import React, { useState, useEffect } from 'react';
import {
  AreaChart, Area, BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine
} from 'recharts';
import { motion, useReducedMotion } from 'motion/react';
import { NumberTicker } from '@/components/ui/number-ticker';
import './Analytics.css';

const RISK_THRESHOLD = 0.5; // olasılık skoru için görsel "yüksek risk" sınırı
const VPD_REF_LOW = 0.8; // marul referans aralığının altı (kPa)
const AXIS = { stroke: '#94a3b8', tick: { fontSize: 11, fill: '#94a3b8' }, tickLine: false, axisLine: false };
const WET_RH = 85; // mildiyö için ıslaklık eşiğine yakın nem (Overview'daki ıslaklık eşiği %90)
const RANGES = [{ hours: 24, label: '24 saat' }, { hours: 168, label: '7 gün' }, { hours: MAX_D * 24, label: 'Dikimden beri' }];

const fmt = (v) => (typeof v === 'number' ? v.toLocaleString('tr-TR', { maximumFractionDigits: 2 }) : v);
const fullTime = (t) => new Date(t).toLocaleString('tr-TR', { timeZone: SERA_TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

function ChartTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="an-tip">
      <b>{fullTime(row.time)} <span className="an-tz">(sera saati)</span></b>
      {payload.map((e) => (
        <div key={e.name}>
          {e.name}: <strong>{fmt(e.value)}</strong>
          {e.dataKey === 'vpd' && typeof e.value === 'number' && e.value < VPD_ALARM && <span className="an-tip-flag"> ▲ Çok nemli</span>}
        </div>
      ))}
    </div>
  );
}

const stats = (data, k) => {
  const v = data.map((d) => d[k]).filter((x) => typeof x === 'number');
  return v.length ? { avg: v.reduce((a, b) => a + b, 0) / v.length, min: Math.min(...v), max: Math.max(...v), n: v.length } : null;
};
const f1 = (x) => x.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
const ITEM = { hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: 'easeOut' } } };

const ICONS = {
  temp: <path d="M14 14.76V5a2 2 0 1 0-4 0v9.76a4 4 0 1 0 4 0Z" />,
  hum: <path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z" />,
  vpd: <><path d="M3 12h4l3-7 4 14 3-7h4" /></>,
  risk: <><path d="M12 3 2 20h20L12 3Z" /><path d="M12 10v4M12 17h.01" /></>,
  band: <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></>,
};
const Icon = ({ k }) => (
  <span className="an-ic" aria-hidden="true">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{ICONS[k]}</svg>
  </span>
);

// Kart başlığı: ikon dairesi + başlık + sağda gri meta
function Head({ icon, id, title, meta }) {
  return (
    <div className="an-head2">
      <Icon k={icon} />
      <h3 id={id}>{title}</h3>
      {meta && <span className="an-meta">{meta}</span>}
    </div>
  );
}

// Küçük özet kutusu: ikon + etiket, büyük sayı + birim, altta aralık
function Tile({ icon, label, value, d = 1, unit, sub, tone }) {
  return (
    <motion.section variants={ITEM} className="an-card an-tile" aria-label={label}>
      <Head icon={icon} title={label} />
      <div className="an-num">
        <b className={tone === 'bad' ? 'bad' : ''}>{value == null ? '--' : <NumberTicker value={value} decimalPlaces={d} className="tracking-tight text-inherit" />}</b>
        {unit && <small>{unit}</small>}
      </div>
      <span className="an-meta">{sub}</span>
    </motion.section>
  );
}

function downloadCsv(rows) {
  const lines = ['zaman,sicaklik_c,nem,vpd_kpa,risk', ...rows.map(d => [d.time, d.temp, d.hum, d.vpd, d.risk].join(','))];
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `gecmis-veri-${rows[0].time.slice(0, 10)}_${rows[rows.length - 1].time.slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function Analytics() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [range, setRange] = useState(RANGES[0]);
  const [drawing, setDrawing] = useState(true); // çizgi çizimi yalnızca ilk yüklemede oynar
  const reduce = useReducedMotion();

  useEffect(() => {
    const ctrl = new AbortController(); // aralık değişince eski istek iptal edilir
    const load = () => fetch(`${API}/api/analytics/historical?hours=${range.hours}`, { signal: ctrl.signal })
      .then(res => { if (!res.ok) throw new Error(res.status); return res.json(); })
      .then(json => {
        const rows = json.data || [];
        const first = rows.length ? Date.parse(rows[0].time) : 0;
        const last = rows.length ? Date.parse(rows[rows.length - 1].time) : 0;
        const opts = last - first > 36 * 60 * 60 * 1000
          ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }
          : { hour: '2-digit', minute: '2-digit' };
        setData(rows.map(d => ({ ...d, temp: d.temp == null ? null : (d.temp - 32) * 5 / 9, timeLabel: new Date(d.time).toLocaleString('tr-TR', { ...opts, timeZone: SERA_TZ }) })));
        setFailed(false);
        setLoading(false);
      })
      .catch(err => {
        if (err.name === 'AbortError') return;
        console.error('Error fetching analytics', err);
        setData([]);
        setFailed(true);
        setLoading(false);
      });
    load();
    const id = setInterval(load, 600000); // yeni saatler arşive ~saatte bir düşer; sayfa açık kaldıkça tazelenir
    return () => { clearInterval(id); ctrl.abort(); };
  }, [range]);

  useEffect(() => {
    if (loading) return undefined;
    const t = setTimeout(() => setDrawing(false), 1300);
    return () => clearTimeout(t);
  }, [loading]);

  const pick = (r) => { if (r !== range) { setLoading(true); setRange(r); } };

  const risks = data.map(d => d.risk).filter(v => typeof v === 'number');
  const hasRisk = risks.length > 0; // geçmiş satırlarda yapay zekâ skoru yalnızca canlı telemetri geldiyse dolu olur
  const peak = hasRisk ? Math.max(...risks) : null;
  const vpds = data.map(d => d.vpd).filter(v => typeof v === 'number');
  const humid = vpds.filter(v => v < VPD_ALARM).length;
  const lowVpd = vpds.filter(v => v < VPD_REF_LOW).length;
  const animate = drawing && !reduce;
  const sT = stats(data, 'temp'), sH = stats(data, 'hum'), sV = stats(data, 'vpd');
  const inBand = vpds.filter(v => v >= VPD_REF_LOW && v <= 1.2).length;
  const highVpd = vpds.length - inBand - lowVpd;
  const wet = data.filter(d => typeof d.hum === 'number' && d.hum >= WET_RH).length;

  const period = loading || !data.length ? range.label : periodText(data[0].time, data[data.length - 1].time, range.hours === 24) + (range.hours > 168 ? ` (${Math.round(data.length / 24)} gün)` : '');

  const container = { hidden: {}, show: { transition: { staggerChildren: reduce ? 0 : 0.1 } } };

  return (
    <main className="an">
      <div className="an-head">
        <div>
          <h2>Geçmiş veri analizi</h2>
          <p>{period} · marul serası kaydı · sera saati</p>
        </div>
        <div className="an-tools">
            <div className="an-seg" role="group" aria-label="Zaman aralığı">
              {RANGES.map(r => (
                <button key={r.hours} type="button" aria-pressed={range === r} className={range === r ? 'on' : ''} onClick={() => pick(r)}>
                  {range === r && <motion.span layoutId="an-seg-pill" className="an-seg-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                  <span className="relative">{r.label}</span>
                </button>
              ))}
            </div>
            {data.length > 0 && <button type="button" className="an-btn" onClick={() => downloadCsv(data)}>CSV indir</button>}
        </div>
      </div>

      {loading ? (
        <div className="an-state" role="status"><strong>Geçmiş veriler yükleniyor</strong>Sunucudan ölçümler alınıyor, birkaç saniye sürebilir.</div>
      ) : failed ? (
        <div className="an-state"><strong>Sunucuya ulaşılamadı</strong>Arka uç ({API}) kapalı olabilir. Sunucuyu başlatıp aralığı yeniden seçin.</div>
      ) : data.length === 0 ? (
        <div className="an-state"><strong>{range.label} için kayıt yok</strong>Bu aralıkta sensör kaydı bulunmuyor olabilir. Daha geniş bir zaman aralığı seçin ya da sunucunun veri kaydettiğinden emin olun.</div>
      ) : (
        <motion.div className="an-grid" variants={container} initial="hidden" animate="show">
          <Tile icon="temp" label="Ortalama sıcaklık" value={sT?.avg} unit="°C" sub={sT ? `${f1(sT.min)} – ${f1(sT.max)} °C` : 'Veri yok'} />
          <Tile icon="hum" label="Ortalama nem" value={sH?.avg} d={0} unit="%" sub={sH ? `%${f1(sH.min)} – %${f1(sH.max)}` : 'Veri yok'} />
          <Tile icon="vpd" label="Ortalama VPD" value={sV?.avg} d={2} unit="kPa" sub={sV ? `${fmt(sV.min)} – ${fmt(sV.max)} kPa` : 'Veri yok'} />
          {hasRisk
            ? <Tile icon="risk" label="En yüksek risk" value={peak} d={2} tone={peak >= RISK_THRESHOLD ? 'bad' : ''} sub={peak >= RISK_THRESHOLD ? `▲ ${fmt(RISK_THRESHOLD)} eşiği aşıldı` : `✓ ${fmt(RISK_THRESHOLD)} eşiğinin altında`} />
            : <Tile icon="risk" label="Çok nemli" value={vpds.length ? humid : null} d={0} unit="saat" tone={humid > 0 ? 'bad' : ''} sub={`${humid > 0 ? '▲' : '✓'} VPD ${fmt(VPD_ALARM)} kPa altında`} />}

          {/* Ana grafik: vurgulu sütunlar */}
          <motion.section variants={ITEM} className="an-card an-hero2" aria-labelledby="an-main">
            <Head icon={hasRisk ? 'risk' : 'vpd'} id="an-main" title={hasRisk ? 'Hastalık riski skoru' : 'VPD (kPa)'}
              meta={hasRisk ? `Turuncu: ${fmt(RISK_THRESHOLD)} eşiğini aşan saatler` : null} />
            <div className="an-num">
              <b>{hasRisk ? fmt(peak) : sV ? fmt(Number(sV.avg.toFixed(2))) : '--'}</b>
              <small>{hasRisk ? 'dönemin en yüksek skoru' : 'kPa ort.'}</small>
              {!hasRisk && <span className="an-legend"><i className="o" />Çok nemli (&lt;{fmt(VPD_ALARM)}) <i className="g" />Referans (0,8–1,2) <i className="s" />Diğer</span>}
            </div>
            <div className="an-hero-chart" role="img" aria-label={hasRisk ? `Risk skoru grafiği, en yüksek ${fmt(peak)}` : `VPD grafiği, ${vpds.length} saatin ${humid} tanesi ${fmt(VPD_ALARM)} kPa altında`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap="22%">
                  <CartesianGrid vertical={false} stroke="#eef1f4" />
                  <XAxis dataKey="timeLabel" {...AXIS} minTickGap={40} />
                  <YAxis {...AXIS} domain={hasRisk ? [0, 1] : [0, 'auto']} width={40} tickFormatter={fmt} />
                  <Tooltip content={<ChartTip />} cursor={{ fill: '#0f172a08' }} />
                  <ReferenceLine y={hasRisk ? RISK_THRESHOLD : VPD_ALARM} stroke="#94a3b8" strokeDasharray="5 4" />
                  <Bar dataKey={hasRisk ? 'risk' : 'vpd'} name={hasRisk ? 'Risk skoru' : 'VPD (kPa)'} radius={[3, 3, 0, 0]} isAnimationActive={animate} animationDuration={900}>
                    {data.map((d, i) => {
                      const v = hasRisk ? d.risk : d.vpd;
                      const c = v == null ? '#e2e8f0' : hasRisk ? (v >= RISK_THRESHOLD ? '#f47b2f' : '#cbd2d9') : v < VPD_ALARM ? '#f4a259' : v >= VPD_REF_LOW && v <= 1.2 ? '#6a9f45' : '#cbd2d9';
                      return <Cell key={i} fill={c} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </motion.section>

          {/* Sıcaklık: basamak + çizgili dolgu */}
          <motion.section variants={ITEM} className="an-card an-side" aria-labelledby="an-temp">
            <Head icon="temp" id="an-temp" title="Sıcaklık" />
            <div className="an-num"><b>{sT ? f1(sT.max) : '--'}</b><small>°C en yüksek</small></div>
            <div className="an-side-chart" role="img" aria-label="Sıcaklık grafiği, °C">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                  <defs>
                    <pattern id="an-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                      <rect width="6" height="6" fill="#f1f7ec" />
                      <line x1="0" y1="0" x2="0" y2="6" stroke="#d3e6c6" strokeWidth="2" />
                    </pattern>
                  </defs>
                  <CartesianGrid vertical={false} stroke="#eef1f4" strokeDasharray="3 3" />
                  <XAxis dataKey="timeLabel" {...AXIS} minTickGap={50} />
                  <YAxis {...AXIS} domain={['dataMin - 1', 'dataMax + 1']} width={40} tickFormatter={(v) => f1(v)} />
                  <Tooltip content={<ChartTip />} />
                  <Area type="stepAfter" dataKey="temp" name="Sıcaklık (°C)" stroke="#6a9f45" strokeWidth={2} fill="url(#an-hatch)" isAnimationActive={animate} animationDuration={900} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </motion.section>

          {/* Nem: ince sütunlar, %85 ve üstü vurgulu */}
          <motion.section variants={ITEM} className="an-card an-half" aria-labelledby="an-hum">
            <Head icon="hum" id="an-hum" title="Nem" meta={`≥%${WET_RH} nemli saat: ${wet}`} />
            <div className="an-num"><b>{sH ? f1(sH.max) : '--'}</b><small>% en yüksek</small></div>
            <div className="an-half-chart" role="img" aria-label={`Nem grafiği; ${wet} saat yüzde ${WET_RH} ve üstünde`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barCategoryGap="35%">
                  <XAxis dataKey="timeLabel" {...AXIS} minTickGap={50} />
                  <YAxis {...AXIS} domain={[0, 100]} width={32} />
                  <Tooltip content={<ChartTip />} cursor={{ fill: '#0f172a08' }} />
                  <Bar dataKey="hum" name="Nem (%)" radius={[3, 3, 3, 3]} isAnimationActive={animate} animationDuration={900}>
                    {data.map((d, i) => <Cell key={i} fill={d.hum >= WET_RH ? '#0891b2' : '#d5dbe1'} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </motion.section>

          {/* VPD hedef bandı özeti */}
          <motion.section variants={ITEM} className="an-card an-half" aria-labelledby="an-band">
            <Head icon="band" id="an-band" title="VPD referans bandı" meta="0,8–1,2 kPa · marul" />
            <div className="an-num"><b>{vpds.length ? `%${Math.round((inBand / vpds.length) * 100)}` : '--'}</b><small>sürenin bantta geçti</small></div>
            {vpds.length > 0 && (
              <>
                <div className="an-band" role="img" aria-label={`${vpds.length} saatin ${inBand} tanesi referans aralıkta, ${lowVpd} tanesi düşük, ${highVpd} tanesi yüksek`}>
                  {[[lowVpd, 'o'], [inBand, 'g'], [highVpd, 's']].map(([n, c]) => n > 0 && <i key={c} className={c} style={{ flexGrow: n }} />)}
                </div>
                <div className="an-band-legend">
                  <span><i className="o" />Düşük <b>{lowVpd} sa</b></span>
                  <span><i className="g" />Referans <b>{inBand} sa</b></span>
                  <span><i className="s" />Yüksek <b>{highVpd} sa</b></span>
                </div>
              </>
            )}
          </motion.section>
        </motion.div>
      )}
    </main>
  );
}
