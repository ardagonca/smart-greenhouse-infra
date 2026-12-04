import { API } from '../../api';
import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import MonitoringCharts from '../monitoring/MonitoringCharts';
import LiveCameras from '../monitoring/LiveCameras';
import LeafCheck from '../monitoring/LeafCheck';
import { Spark } from '../monitoring/MonitoringViz';
import { NumberTicker } from '@/components/ui/number-ticker';
import { MagicCard } from '@/components/ui/magic-card';
import { BorderBeam } from '@/components/ui/border-beam';
import { DotPattern } from '@/components/ui/dot-pattern';
import { BlurFade } from '@/components/ui/blur-fade';
import { AnimatedShinyText } from '@/components/ui/animated-shiny-text';
import './Monitoring.css';

const MARK = { ok: '✓', warn: '!', bad: '✕' };
// Durum kartının kenar ışığı: renk durumu taşır, metin + ikon ayrıca yazılır (renk körlüğü)
const BEAM = { ok: ['#34d399', '#38bdf8'], warn: ['#f59e0b', '#fde047'], bad: ['#ef4444', '#fb923c'], offline: ['#ef4444', '#fb923c'], '': ['#94a3b8', '#cbd5e1'] };

// Sayı yoksa '--'; varsa Magic UI NumberTicker (tr-TR)
function Num({ v, d = 0 }) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '--';
  return <NumberTicker value={v} decimalPlaces={d} className="tracking-tight text-inherit" />;
}

// Durum değişince rozet kısa süre belirir (ilk yüklemede animasyon yok)
function Swap({ k, children, className }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.span key={k} className={className} style={{ display: 'inline-block' }} initial={{ opacity: 0, scale: reduce ? 1 : 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.18 }}>{children}</motion.span>
    </AnimatePresence>
  );
}

function State({ level, children }) {
  if (!level) return <span className="mn-state"><i aria-hidden="true">–</i>{children}</span>;
  return <span className={`mn-state ${level}`}><i aria-hidden="true">{MARK[level]}</i>{children}</span>;
}

const ACT_LABEL = { RUNNING: 'Çalışıyor', IDLE: 'Boşta', STANDBY: 'Hazırda', UNKNOWN: 'Bilinmiyor (veri yok)', OPEN: 'Açık', CLOSED: 'Kapalı', ACTIVE: 'Etkin' };
function ActPill({ status }) {
  const on = status === 'RUNNING' || status === 'ACTIVE';
  const cls = on ? ' on' : status === 'OPEN' ? ' open' : !(status in ACT_LABEL) || status === 'UNKNOWN' ? ' unk' : '';
  return <Swap k={status} className={`mn-pill${cls}`}>{ACT_LABEL[status] || 'Bilinmiyor (veri yok)'}</Swap>;
}
// Türkçe ondalık, sabit hane: tüm kartlarda aynı sayı biçimi
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '--');
const hhmm = (d) => d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
const shortName = (name = '') => name.replace(/\s*\([^)]*\)/g, '').trim();
const VIEWS = [['live', 'Anlık izleme'], ['history', 'Geçmiş veriler'], ['leaf', 'Yaprak kontrolü']];
const VIEW_SUB = { live: 'İklim, ekipman, kamera', history: 'Grafikler ve dağılımlar', leaf: 'Fotoğraftan hastalık analizi' };
const ico = (d) => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const VIEW_ICON = {
  live: ico(<><path d="M3 12h4l3-8 4 16 3-8h4" /></>),
  history: ico(<><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></>),
  leaf: ico(<><path d="M11 20A7 7 0 0 1 4 13c0-6 7-10 16-10 0 9-4 16-10 16" /><path d="M4 21c4-6 8-9 12-11" /></>),
};

// Ölçüm kartı: Magic Card (fareyi izleyen ışık) + değer + durum + mini eğilim
function Metric({ title, hint, value, d, unit, delay, children }) {
  return (
    <BlurFade delay={delay} className="mn-metric">
      <MagicCard className="h-full rounded-2xl" gradientSize={220} gradientColor="#eef4ff" gradientOpacity={0.7} gradientFrom="#6ee7b7" gradientTo="#7dd3fc">
        <div className="flex min-h-[172px] flex-col gap-2.5 p-5">
          <h3 className="flex flex-wrap items-center gap-1.5 text-[.875rem] font-medium text-[#64748b]">{title}{hint}</h3>
          <div className="mn-val"><b><Num v={value} d={d} /></b><span>{unit}</span></div>
          {children}
        </div>
      </MagicCard>
    </BlurFade>
  );
}

// Kart başlığı: tüm panellerde aynı kalıp
function Head({ id, title, meta, sub }) {
  return (
    <div className="mn-card-head">
      <div><h3 id={id}>{title}</h3>{sub && <p className="mn-meta m-0 mt-1">{sub}</p>}</div>
      {meta != null && <span className="mn-meta">{meta}</span>}
    </div>
  );
}

export default function Monitoring({ active = true }) {
  const [scadaData, setScadaData] = useState(null);
  const [lastOk, setLastOk] = useState(null); // son başarılı SCADA yanıtı
  const [down, setDown] = useState(false);
  const [showAllLogs, setShowAllLogs] = useState(false);
  const [view, setView] = useState('live');
  const [historyOpened, setHistoryOpened] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [kpi, setKpi] = useState([]); // yalnızca grafik çizgileri: saatlik seriler
  const [activeModalActuator, setActiveModalActuator] = useState(null);
  const dlgRef = useRef(null);
  const openerRef = useRef(null);
  const refreshRef = useRef(false);

  const refresh = async () => {
    if (refreshRef.current) return;
    refreshRef.current = true;
    setRefreshing(true);
    setRefreshKey(key => key + 1);
    try { await Promise.all([fetchScada(), fetchKpi()]); }
    finally { refreshRef.current = false; setRefreshing(false); }
  };

  const selectView = (next) => {
    setView(next);
    if (next === 'history') setHistoryOpened(true);
  };

  const moveTab = (e, index) => {
    const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (index + 1) % VIEWS.length
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (index + VIEWS.length - 1) % VIEWS.length
        : e.key === 'Home' ? 0 : e.key === 'End' ? VIEWS.length - 1 : null;
    if (next == null) return;
    e.preventDefault();
    selectView(VIEWS[next][0]);
    document.getElementById(`mn-tab-${VIEWS[next][0]}`)?.focus();
  };

  const fetchKpi = async () => {
    try {
      const r = await fetch(`${API}/api/monitoring/kpi`);
      if (r.ok) setKpi((await r.json()).data || []);
    } catch { /* önceki seri kalır */ }
  };
  const fetchScada = async () => {
    try {
      const res = await fetch(`${API}/api/monitoring/scada`);
      if (!res.ok) throw new Error(res.status);
      setScadaData(await res.json());
      setLastOk(new Date());
      setDown(false);
    } catch (err) {
      console.error('SCADA fetch error:', err);
      setDown(true);
    }
  };

  // Sekme gizliyken hiçbir periyodik istek atılmaz; açılınca hemen yenilenir
  useEffect(() => {
    if (!active) return;
    fetchScada(); fetchKpi();
    const a = setInterval(fetchScada, 15000);
    const b = setInterval(fetchKpi, 60000);
    return () => { clearInterval(a); clearInterval(b); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Ayrıntı penceresi: odak hapsi, Escape, kapanınca odağı açana geri ver
  useEffect(() => {
    if (!activeModalActuator) return;
    const opener = openerRef.current;
    const onKey = (e) => {
      if (e.key === 'Escape') return setActiveModalActuator(null);
      if (e.key !== 'Tab' || !dlgRef.current) return;
      const f = [...dlgRef.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')];
      if (!f.length) return e.preventDefault();
      const first = f[0], last = f[f.length - 1], cur = document.activeElement;
      if (!dlgRef.current.contains(cur)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && cur === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); opener?.focus?.(); };
  }, [activeModalActuator]);

  const facility = scadaData?.facility || {};
  const actuators = scadaData?.actuators || [];
  const zones = scadaData?.zones || [];
  const allLogs = scadaData?.logs || [];

  const center = zones.find(z => z.id === 'center');
  const liveTemp = center?.temperature_c ?? null;
  const target = facility.temp_target_c ?? null;
  const dewC = facility.dew_point_c ?? null;
  const tempDelta = liveTemp != null && target != null ? liveTemp - target : null;
  const dewMargin = liveTemp != null && dewC != null ? liveTemp - dewC : null; // büyük sayı ve marj aynı anlık kaynaktan
  const updatedText = down ? (lastOk ? `Bağlantı yok · son güncelleme ${hhmm(lastOk)}` : 'Bağlantı yok · veri alınamadı') : lastOk ? `Canlı · son güncelleme ${hhmm(lastOk)}` : 'Veri bekleniyor';

  const isOn = (s) => s === 'RUNNING' || s === 'ACTIVE' || s === 'OPEN';
  const runningCount = actuators.filter(a => isOn(a.status)).length;

  // Anlık durum düzeyleri
  const vpd = facility.vpd_kpa;
  const vpdLevel = vpd == null ? null : vpd >= 0.8 && vpd <= 1.2 ? 'ok' : 'warn';
  const tempLevel = tempDelta == null ? null : Math.abs(tempDelta) < 1 ? 'ok' : 'warn';
  const dewLevel = dewMargin == null ? null : dewMargin < 2 ? 'bad' : dewMargin < 4 ? 'warn' : 'ok';
  const known = [vpdLevel, tempLevel, dewLevel].filter(Boolean);
  const nBad = known.filter(l => l === 'bad').length;
  const nWarn = known.filter(l => l === 'warn').length;
  const missing = 3 - known.length; // hedefi/ölçümü olmayan göstergeler hüküm dışı kalır
  const tail = missing ? ` ${missing} gösterge için veri veya hedef yok.` : '';
  const verdict = !known.length ? ['', 'Veri bekleniyor', 'Anlık ölçümler henüz alınamadı.']
    : nBad ? ['bad', 'Kontrol önerilir', 'Kondensasyon riski yüksek olabilir, değerleri kontrol edin.' + tail]
    : nWarn ? ['warn', `${nWarn} değer hedefin dışında`, (known.length - nWarn ? 'Diğer ölçümler hedef aralığında.' : 'Ölçülen değerlerin hepsi hedef dışında.') + tail]
    : ['ok', missing ? 'Ölçülen değerler hedefte' : 'Sera hedef aralığında', (missing ? 'Hüküm yalnızca mevcut ölçümlere dayanıyor.' : 'VPD, sıcaklık ve çiy noktası marjı normal.') + tail];
  const level = down ? 'offline' : verdict[0];
  const reduce = useReducedMotion();
  const sparkOn = active && view === 'live';
  const fx = sparkOn && !reduce; // sonsuz döngülü efektler yalnız görünürken çalışır
  const logs = allLogs.length > 5 && !showAllLogs ? allLogs.slice(0, 5) : allLogs;

  return (
    <main className="mn" aria-label="Sera izleme">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-[1.75rem] leading-tight font-semibold tracking-[-.045em]">Sera İzleme</h2>
          <p className="m-0 mt-1.5 text-[.875rem] text-[#64748b]">İklim, ekipman ve sera görüntüleri tek yerde.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span role="status" className={`inline-flex min-h-9 items-center gap-2 rounded-full bg-white px-3.5 shadow-[0_2px_10px_#0f172a0d] text-[.8125rem] tabular-nums backdrop-blur-md ${down ? 'text-[#b42318]' : 'text-[#50635a]'}`}>
            <span className="relative flex size-2" aria-hidden="true">
              {!down && lastOk && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />}
              <span className={`relative inline-flex size-2 rounded-full ${down ? 'bg-red-500' : lastOk ? 'bg-emerald-500' : 'bg-slate-400'}`} />
            </span>
            {!down && lastOk ? <AnimatedShinyText className="mx-0 max-w-none text-[#43574c] dark:text-[#43574c]">{updatedText}</AnimatedShinyText> : updatedText}
          </span>
          <button className="inline-flex min-h-11 items-center gap-2 rounded-full border-0 bg-[#0f172a] px-5 text-[.875rem] font-medium text-white hover:bg-[#1e293b]"
            onClick={refresh} disabled={refreshing} aria-busy={refreshing}>
            <span className={`text-[1.15rem] leading-none ${refreshing ? 'mn-spinning' : ''}`} aria-hidden="true">↻</span>
            {refreshing ? 'Yenileniyor…' : 'Yenile'}
          </button>
        </div>
      </div>

      <div className="mn-shell">
      {/* Görünüm seçimi: dar simge şeridi, üstüne gelince içeriğin üstünde açılır */}
      <nav className="mn-side" aria-label="İzleme bölümleri">
        <div role="tablist" aria-orientation="vertical" aria-label="İzleme görünümü" className="mn-side-list">
          {VIEWS.map(([id, label], index) => (
            <button key={id} id={`mn-tab-${id}`} role="tab" aria-selected={view === id}
              aria-controls={`mn-view-${id}`} tabIndex={view === id ? 0 : -1}
              className={`mn-side-tab${view === id ? ' on' : ''}`}
              onKeyDown={(e) => moveTab(e, index)} onClick={() => selectView(id)}>
              {view === id && <motion.span layoutId="mn-tab-pill" className="mn-side-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
              <span className="mn-side-ico" aria-hidden="true">{VIEW_ICON[id]}</span>
              <span className="mn-side-txt"><b>{label}</b><small>{VIEW_SUB[id]}</small></span>
            </button>
          ))}
        </div>
      </nav>
      <div className="mn-body">

      <div id="mn-view-live" role="tabpanel" aria-labelledby="mn-tab-live" hidden={view !== 'live'}>
        <div className="mn-bento">
          {/* Durum: kenar ışığı + nokta deseni, sıcaklık ve genel hüküm */}
          <BlurFade className={`mn-hero ${level}`}>
            <div className="mn-hero-card" role="status">
              <DotPattern width={18} height={18} className="mn-hero-dots" />
              {fx && <BorderBeam size={140} duration={9} borderWidth={1.5} colorFrom={BEAM[level][0]} colorTo={BEAM[level][1]} />}
              <div className="relative flex items-start gap-3">
                <span className="mn-hero-icon" aria-hidden="true">{down ? '!' : MARK[verdict[0]] || '…'}</span>
                <div className="min-w-0">
                  <span className="text-[.75rem] font-medium tracking-wide text-[#94a3b8] uppercase">Sera durumu</span>
                  <strong className="mt-1 block text-[1.2rem] leading-snug font-semibold tracking-[-.02em] text-white">{down ? 'Güncel veriye ulaşılamıyor' : verdict[1]}</strong>
                  <p className="m-0 mt-1 text-[.8125rem] leading-relaxed text-[#c3c9d1]">{down ? 'Bağlantı yeniden deneniyor. Görünen ölçümler son başarılı güncellemeden.' : verdict[2]}</p>
                </div>
              </div>
              <div className="relative mt-auto">
                <span className="text-[.875rem] font-medium text-[#c3c9d1]">Sıcaklık · merkez bölge</span>
                <div className="mt-1 flex items-baseline gap-2">
                  <b className="text-[clamp(3rem,5vw,4.5rem)] leading-none font-semibold tracking-[-.06em] tabular-nums text-white"><Num v={liveTemp} d={1} /></b>
                  <span className="text-[1.1rem] text-[#c3c9d1]">°C</span>
                </div>
                <div className="mt-2"><State level={tempLevel}>{tempDelta == null ? 'Hedef veya ölçüm yok' : `Verdify hedefi ${num(target, 1)} °C · ${tempDelta > 0 ? '+' : ''}${num(tempDelta, 1)} °C`}</State></div>
              </div>
              <div className="mn-hero-spark relative"><Spark active={sparkOn} data={kpi} k="temp" color="#6ee7b7" k2="target" color2="#94a3b8" gid="kpiTemp" /></div>
            </div>
          </BlurFade>

          <Metric title="VPD" hint={<span className="mn-info" title="Buhar basıncı açığı: havanın bitkiden nem alma kapasitesi. 0,8–1,2 kPa marul için referans aralık; veri orkide serasından.">Referans 0,8–1,2 (marul)</span>} value={vpd} d={2} unit="kPa" delay={0.06}>
            <State level={vpdLevel}>{vpd == null ? 'Veri yok' : vpd < 0.8 ? 'Düşük, ortam nemli' : vpd <= 1.2 ? 'Hedef bandında' : 'Yüksek, ortam kuru'}</State>
            <Spark active={sparkOn} data={kpi} k="vpd" color="#0369a1" gid="kpiVpd" />
          </Metric>
          <Metric title="Nem" value={center?.humidity_pct ?? null} d={0} unit="%" delay={0.1}>
            <span className="mn-note">Merkez bölge, bağıl nem</span>
            {typeof center?.humidity_pct === 'number' && <div className="mn-bar" title={`%${num(center.humidity_pct, 0)} / %100`}><motion.i initial={{ width: 0 }} animate={{ width: `${Math.min(100, center.humidity_pct)}%` }} transition={{ duration: reduce ? 0 : 0.8, ease: 'easeOut' }} /></div>}
          </Metric>
          <Metric title="Çiy noktası" value={dewC} d={1} unit="°C" delay={0.14}>
            <State level={dewLevel}>{dewMargin == null ? 'Veri yok' : `Yoğuşma riski ${dewMargin < 2 ? 'yüksek' : dewMargin < 4 ? 'orta' : 'düşük'}`}</State>
            <Spark active={sparkOn} data={kpi} k="dew" color="#0369a1" k2="temp" color2="#94a3b8" gid="kpiDew" />
          </Metric>
          <Metric title="Güneş ışınımı" value={facility.solar_irradiance_w_m2} d={0} unit="W/m²" delay={0.18}>
            <span className="mn-note">Dış ortam</span>
            <Spark active={sparkOn} data={kpi} k="solar" color="#b45309" gid="kpiSolar" />
          </Metric>

          <BlurFade delay={0.22} className="mn-cam-col relative rounded-[24px]">
            <LiveCameras active={sparkOn} />
            {fx && <BorderBeam size={110} duration={12} colorFrom="#6ee7b7" colorTo="#7dd3fc" />}
          </BlurFade>

          <BlurFade delay={0.26} className="mn-col">
            <section className="mn-panel h-full" aria-labelledby="mn-zone-h">
              <Head id="mn-zone-h" title="Bölgesel iklim" sub="Durum her bölgenin Verdify hedefine göre (orkide serası); marul referansı 0,8–1,2 kPa." meta={`${zones.length} bölge`} />
              {!zones.length ? <p className="mn-empty m-0">Bölge verisi bekleniyor.</p> : (
                <ul className="mn-zones">
                  {zones.map(zone => {
                    const v = zone.vpd_kpa;
                    const diff = v != null && zone.vpd_target != null ? v - zone.vpd_target : null;
                    const zl = diff == null ? null : Math.abs(diff) < 0.2 ? 'ok' : 'warn';
                    return (
                      <li key={zone.id} className={`mn-zone ${zl || ''}`}>
                        <div className="flex items-center justify-between gap-2">
                          <strong title={zone.name} className="truncate text-[.875rem] font-semibold">{shortName(zone.name)}</strong>
                          <State level={zl}>{zl == null ? (v == null ? 'Veri yok' : 'Hedef yok') : zl === 'ok' ? 'Hedefte' : 'Sapma var'}</State>
                        </div>
                        <dl className="mn-zone-vals">
                          <div><dt>Sıcaklık</dt><dd>{num(zone.temperature_c, 1)}<span> °C</span></dd></div>
                          <div><dt>Nem</dt><dd>{num(zone.humidity_pct, 0)}<span> %</span></dd></div>
                          <div><dt>VPD</dt><dd>{num(v, 2)}<span> kPa</span></dd></div>
                        </dl>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </BlurFade>

          <BlurFade delay={0.3} className="mn-col">
            <section className="mn-panel h-full" aria-labelledby="mn-act-h">
              <Head id="mn-act-h" title="Ekipman" sub="Ayrıntı için bir ekipmana tıklayın." meta={`${actuators.length ? `${runningCount}/${actuators.length} etkin · ` : ''}son 24 saat`} />
              {!actuators.length && <p className="mn-empty m-0">Ekipman verisi bekleniyor.</p>}
              <div className="mn-devs">
                {actuators.map((act) => {
                  const on = isOn(act.status);
                  const unk = !(act.status in ACT_LABEL) || act.status === 'UNKNOWN';
                  return (
                    <button key={act.id} className={`mn-dev${on ? ' on' : ''}`} onClick={(e) => { openerRef.current = e.currentTarget; setActiveModalActuator(act); }}
                      aria-label={`${act.name}, ${ACT_LABEL[act.status] || 'durum bilinmiyor'}, ayrıntılar`}>
                      <span className="relative flex size-2.5 flex-none" aria-hidden="true">
                        {on && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-50" />}
                        <span className={`relative inline-flex size-2.5 rounded-full ${on ? 'bg-emerald-500' : unk ? 'border border-dashed border-slate-500 bg-transparent' : 'bg-slate-300'}`} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[.8125rem] font-medium" title={act.name}>{shortName(act.name)}</span>
                        <span className="mt-0.5 block text-[.75rem] text-[#50635a] tabular-nums">{act.runtime_min == null ? 'Süre yok' : `${(act.runtime_min / 60).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} sa çalıştı`}</span>
                      </span>
                      <ActPill status={act.status} />
                    </button>
                  );
                })}
              </div>
            </section>
          </BlurFade>

          <BlurFade delay={0.34} className="mn-col">
            <section className="mn-panel h-full" aria-labelledby="mn-log-h">
              <Head id="mn-log-h" title="Çalışma kayıtları" meta={`${allLogs.length} kayıt`} />
              {!allLogs.length && <p className="mn-empty m-0">Henüz kayıt yok.</p>}
              <ol className="mn-log">
                {logs.map((log, idx) => (
                  <li key={idx}>
                    <time>{(t => `${t.slice(8, 10)}.${t.slice(5, 7)} · ${t.slice(11, 16)}`)(String(log.time))}</time>
                    <span className="m">{String(log.message).replace(/^([a-z0-9_]+)(?=:)/i, (id) => shortName(actuators.find(a => a.id === id || (id === 'drip_wall' && a.id === 'irrigation_wall'))?.name || id))}</span>
                  </li>
                ))}
              </ol>
              {allLogs.length > 5 && <button className="mn-link" onClick={() => setShowAllLogs((s) => !s)}>{showAllLogs ? 'Daha az göster' : `Tüm kayıtları göster (${allLogs.length})`}</button>}
            </section>
          </BlurFade>
        </div>
      </div>

      <div id="mn-view-history" role="tabpanel" aria-labelledby="mn-tab-history" hidden={view !== 'history'}>
        {historyOpened && <MonitoringCharts active={active && view === 'history'} refreshKey={refreshKey} />}
      </div>
      <div id="mn-view-leaf" role="tabpanel" aria-labelledby="mn-tab-leaf" hidden={view !== 'leaf'}>
        <div className="mn-leaf-grid">
          <LeafCheck />
        </div>
      </div>
      </div>
      </div>

      <AnimatePresence>
      {activeModalActuator && (
        <motion.div key="dlg" className="mn-modal" onClick={(e) => e.target === e.currentTarget && setActiveModalActuator(null)}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.18 }}>
          <motion.div ref={dlgRef} className="mn-dialog" role="dialog" aria-modal="true" aria-labelledby="mn-dlg-h"
            initial={{ opacity: 0, y: reduce ? 0 : 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduce ? 0 : 8 }} transition={{ duration: reduce ? 0 : 0.2, ease: 'easeOut' }}>
            <header>
              <h3 id="mn-dlg-h">{activeModalActuator.name}</h3>
              <button className="mn-x" onClick={() => setActiveModalActuator(null)} aria-label="Kapat" autoFocus>✕</button>
            </header>
            <p className="mn-meta">{activeModalActuator.description}</p>
            <dl className="mn-dl">
              <dt>Mevcut durum</dt><dd><ActPill status={activeModalActuator.status} /></dd>
              <dt>Son 24 saat çalışma</dt><dd>{activeModalActuator.runtime_min ?? '--'} dk</dd>
              <dt>Veri kaynağı</dt><dd>Verdify Grafana (HTTP)</dd>
            </dl>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>
    </main>
  );
}
