import { API, sharedJson } from '../../api';
import React, { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import GreenhouseModel from './GreenhouseModel';

function Loader() {
  return (
    <Html center>
      <div style={{
        color: '#1e293b', 
        fontWeight: 600, 
        background: 'rgba(255,255,255,0.92)', 
        padding: '8px 16px', 
        borderRadius: '8px', 
        boxShadow: '0 4px 15px rgba(0,0,0,0.1)', 
        whiteSpace: 'nowrap',
        fontSize: '0.85rem'
      }}>
        🌱 3D Model Yükleniyor...
      </div>
    </Html>
  );
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMsg: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, errorMsg: error.message };
  }

  componentDidCatch(error, errorInfo) {
    console.error("3D Model Error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          display:'flex', 
          alignItems:'center', 
          justifyContent:'center', 
          height:'100%', 
          background:'#fee2e2', 
          color:'#b91c1c', 
          padding:'20px', 
          borderRadius:'12px', 
          textAlign:'center', 
          flexDirection:'column'
        }}>
          <span style={{fontSize:'2rem', marginBottom:'12px'}}>⚠️</span>
          <strong>3D Model Yüklenemedi</strong>
          <span style={{fontSize:'0.8rem', marginTop:'8px'}}>{this.state.errorMsg}</span>
          <button 
            onClick={() => this.setState({ hasError: false, errorMsg: '' })}
            style={{
              marginTop: '12px',
              padding: '6px 14px',
              background: '#0f172a',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              cursor: 'pointer'
            }}
          >
            Yeniden Dene
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Gölge kamerası sınırları R3F'de otomatik güncellenmediği için elle ayarlanır.
function Sun() {
  const ref = useRef();
  useLayoutEffect(() => {
    const c = ref.current.shadow.camera;
    Object.assign(c, { left: -38, right: 38, top: 38, bottom: -38, near: 1, far: 110 }); // ada 54×46 m + türbinler
    c.updateProjectionMatrix();
  }, []);
  return (
    <directionalLight
      ref={ref} position={[-8, 14, -4]} color="#ffe8c4" intensity={3.9} castShadow
      shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.03} shadow-radius={2} shadow-blurSamples={16}
    />
  );
}

// memo: WebSocket her sensör verisinde Overview yeniden çizilir; 3D sahne bundan etkilenmesin
export default React.memo(ThreeDModel);
// Sistem sağlığı kartıyla aynı kurallar: yüksek/orta risk, mildiyö koşulu, yüksek öncelikli yaprak bulgusu, ilk öneri.
function modelAlerts(r, alarms) {
  // açık alarmlar (kapanmamış): onaylanmamışsa kırmızı, görüldüyse turuncu
  const out = alarms.filter((a) => !a.closed_at).map((a) => ({
    key: `alarm${a.id}`, tone: a.acknowledged_at ? "mid" : "high",
    title: `Açık alarm${a.priority === "high" ? " · yüksek öncelik" : ""}`,
    sub: [a.min_pred_vpd != null && `VPD tahmini ${a.min_pred_vpd.toFixed(2).replace(".", ",")} kPa`, `${new Date(a.opened_at).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })} itibarıyla`, a.acknowledged_at && "görüldü"].filter(Boolean).join(" · "),
  }));
  if (!r || r.risk_probability == null) return out;
  const pct = `%${Math.round(r.risk_probability * 100)}`;
  if (r.is_high_risk) out.push({ key: "risk", tone: "high", title: "Yüksek hastalık riski", sub: `${pct} · müdahale gerekli` });
  else if (r.risk_probability >= 0.3) out.push({ key: "risk", tone: "mid", title: "Orta hastalık riski", sub: pct });
  if (r.infection?.favorable) out.push({ key: "inf", tone: "high", title: "Mildiyö koşulu", sub: `${r.infection.morning_wet_h} sa yüksek nem` });
  if (r.is_high_risk && r.priority === "high") out.push({ key: "leaf", tone: "high", title: "Yaprak bulgusu", sub: "Neme bağlı belirti" });
  if (r.is_high_risk && r.advice?.length) out.push({ key: "adv", tone: "mid", title: "Öneri", sub: String(r.advice[0]).split(":")[0] });
  return out;
}

function ThreeDModel({ active = true, aiRisk, live = true }) {
  // açık alarmlar anlık durumdur: yalnız bugün görünümünde gösterilir (Alerts kartıyla aynı istek, birleştirilir)
  const [alarms, setAlarms] = useState([]);
  useEffect(() => {
    if (!live) { setAlarms([]); return; }
    const load = () => sharedJson(`${API}/api/alarms?limit=5`, 5000).then((d) => Array.isArray(d) && setAlarms(d)).catch(() => {});
    load();
    const id = setInterval(load, 60000);
    return () => clearInterval(id);
  }, [live]);
  const alerts = useMemo(() => modelAlerts(aiRisk, alarms), [aiRisk, alarms]);
  const [isRotating, setIsRotating] = useState(false); // açılışta sabit referans açısı; oynat düğmesiyle döner
  // Verdify API: sera adı, aktif ürün, bugünkü enerji. Olmayan alan '--' gösterilir (sabit/uydurma değer yok)
  const [info, setInfo] = useState(null);
  useEffect(() => {
    const load = () => fetch(`${API}/api/greenhouse/info`)
      .then(r => r.json()).then(j => setInfo(j.data ?? null)).catch(() => {});
    load();
    const id = setInterval(load, 300000);
    return () => clearInterval(id);
  }, []);
  const crop = info?.crop;
  const kwh = info?.energy?.modeled_kwh;
  const part = info?.energy?.measured_partial_kwh;
  const n1 = (v) => v.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
  const STAGE = { vegetative: 'Vejetatif', seedling: 'Fide', flowering: 'Çiçeklenme', fruiting: 'Meyve', harvest: 'Hasat', germination: 'Çimlenme' };
  const field = (label, value) => (
    <div>
      <div style={{color: 'var(--text-muted)'}}>{label}</div>
      <div style={{fontWeight: '600', color: 'var(--text-main)'}}>{value || '--'}</div>
    </div>
  );

  return (
    <div className="center-col" style={{position: 'relative', height: '100%', display: 'flex', flexDirection: 'column', background: 'radial-gradient(ellipse at 50% 30%, #f3f4f0 0%, #dfe2da 55%, #c6cbc0 100%)', overflow: 'hidden', borderRadius: '20px'}}>
      
      {/* Play/Pause Button */}
      <button 
        onClick={() => setIsRotating(!isRotating)}
        style={{
          position: 'absolute', top: '16px', right: '16px', zIndex: 10,
          background: 'rgba(255,255,255,0.9)', border: 'none', borderRadius: '50%',
          width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center',
          cursor: 'pointer', boxShadow: '0 4px 10px rgba(0,0,0,0.1)', color: '#0f172a'
        }}
        title={isRotating ? "Dönmeyi Durdur" : "Döndür"}
      >
        {isRotating ? (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>
        ) : (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
        )}
      </button>

      <div style={{flex: 1, width: '100%', position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 0}}>
        <ErrorBoundary>
          <Canvas 
            shadows="variance"
            frameloop={active ? (isRotating ? 'always' : 'demand') : 'never'} // sekme gizliyse hiç, dönme durunca yalnız sürükleyince çizilir (türbinler de durur)
            dpr={[1, 1.25]} // sabit: değişen çözünürlük her harekette efekt hedeflerini yeniden ayırıp takılma yapıyordu
            camera={{ position: [-44, 72, 112], fov: 28, near: 1, far: 500 }} // önden-soldan ~32° yukarıdan hafif perspektif (referans diorama açısı)
            gl={{ powerPreference: 'default', antialias: true, alpha: true, failIfMajorPerformanceCaveat: false }}
            onCreated={({ gl }) => {
              gl.toneMappingExposure = 1.02;
              gl.shadowMap.autoUpdate = false; // sahne sabit, yalnız kamera döner: gölge haritasını GreenhouseModel bir kez çizdirir
              gl.domElement.addEventListener('webglcontextlost', (e) => {
                e.preventDefault();
              }, false);
            }}
          >
            
            <hemisphereLight args={["#c4dcff", "#4d5c33", 0.3]} />
            <Sun />
            <directionalLight position={[-4, 5, 10]} color="#a8c8ff" intensity={0.35} />
            <directionalLight position={[9, 6, 8]} color="#ffe2c4" intensity={0.7} />

            <OrbitControls
              makeDefault
              enablePan={false}
              target={[0, 1, 0]}
              minDistance={35}
              maxDistance={220}
              maxPolarAngle={Math.PI / 2.1}
              autoRotate={isRotating}
              autoRotateSpeed={1.2}
            />

            <Suspense fallback={<Loader />}>
              <GreenhouseModel alerts={alerts} />
            </Suspense>
          </Canvas>
        </ErrorBoundary>
      </div>
      
      <div className="overlay-info" style={{zIndex: 1, pointerEvents: 'none', position: 'absolute', bottom: 0, width: '100%', background: 'linear-gradient(to top, #c6cbc0, transparent)'}}>
        <div>
          <h2>{info?.name || 'Sera'}</h2>
          <p style={{color: 'var(--text-muted)', fontSize: '0.9rem'}}>{crop?.zone ? `Bölge: ${crop.zone[0].toUpperCase()}${crop.zone.slice(1)}` : 'Verdify'}</p>

          <div style={{display: 'flex', gap: '24px', marginTop: '16px', fontSize: '0.85rem', flexWrap: 'wrap'}}>
            {field('Ürün', crop && [crop.name, crop.variety].filter(Boolean).join(' · '))}
            {field('Ekim tarihi', crop?.planted_date && new Date(crop.planted_date).toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' }))}
            {field('Evre', crop?.stage && (STAGE[crop.stage] || crop.stage))}
          </div>
        </div>

        <div style={{textAlign: 'right'}}>
          <div style={{fontSize: '2rem', fontWeight: '700'}}>{kwh == null ? '--' : n1(kwh)} <span style={{fontSize: '1rem', color: 'var(--text-muted)'}}>kWh</span></div>
          <div style={{color: 'var(--text-muted)', fontSize: '0.85rem'}}>Bugünkü enerji (model)</div>
          {part != null && <div style={{color: 'var(--text-muted)', fontSize: '0.75rem', marginTop: 2}}>Sayaç ölçümü {n1(part)} kWh · kısmi</div>}
        </div>
      </div>
    </div>
  );
}
