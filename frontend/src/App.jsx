import { WS, API } from './api';
import React, { useState, useEffect } from 'react';
import Header from './components/layout/Header';
import Overview from './components/pages/Overview';
import Analytics from './components/pages/Analytics';
import Monitoring from './components/pages/Monitoring';
import SystemHealth from './components/pages/SystemHealth';

import WeatherMap from './components/pages/WeatherMap';
import DemoBar from './components/layout/DemoBar';
import { animate, stagger } from 'motion/react';

function App() {
  const [activeTab, setActiveTab] = useState('Overview');
  const [sensorData, setSensorData] = useState(null);
  const [aiRisk, setAiRisk] = useState(null);
  const [offline, setOffline] = useState(false);
  const [demo, setDemo] = useState(false);
  const [demoRows, setDemoRows] = useState(null);
  const [demoI, setDemoI] = useState(0);

  // Demo açıkken canlı veri (WebSocket dahil) state'te akmaya devam eder; yalnız gösterilen değerler tekrar satırından gelir
  useEffect(() => {
    if (!demo || demoRows) return;
    fetch(`${API}/api/demo/replay`).then(r => r.json()).then(j => j.data && setDemoRows(j.data.rows.map(row => ({ ...row, leaf: j.data.leaf_time && row.time >= j.data.leaf_time ? j.data.leaf : null })))).catch(() => setDemo(false));
  }, [demo, demoRows]);
  const r = demo && demoRows ? demoRows[demoI] : null;
  const shownSensor = r ? { ...sensorData, vpd: r.vpd, time: r.time } : sensorData;
  const shownRisk = r ? { risk_probability: r.risk_probability, is_high_risk: r.alarm, priority: r.priority, advice: r.advice } : aiRisk;

  useEffect(() => {
    let ws = null;
    let reconnectTimeout = null;

    const connect = () => {
      ws = new WebSocket(`${WS}/ws`);
      
      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.type === 'sensor_update') {
            // MQTT hattı arşiv saatlerini yeniden yayınlar (geçmiş kayıt); yalnız mevcut değerden daha yeni olanı göster
            const t = new Date(payload.data.timestamp);
            setSensorData((prev) => (prev && !(t > new Date(prev.time || prev.timestamp)) ? prev : { ...payload.data, time: payload.data.timestamp }));
          }
        } catch(e) {
          console.error(e);
        }
      };

      ws.onclose = () => {
        console.log('WebSocket disconnected. Reconnecting in 3 seconds...');
        reconnectTimeout = setTimeout(connect, 3000);
      };

      ws.onerror = (err) => {
        console.warn('WebSocket bağlantı uyarısı (yeniden deneniyor):', err?.message || 'bağlantı kurulamadı');
        ws.close();
      };
    };

    // Backend hazır değilse (Docker yeni açılıyor) 3 sn'de bir yeniden dener; bağlanınca dakikada bir yeniler
    let stopped = false;
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const fetchLatestData = async () => {
      const res = await fetch(`${API}/api/conditions/latest`); // bağlanamazsa fırlatır -> yeniden dene
      const json = await res.json();
      if (json.data) setSensorData(json.data);
      try {
        const mlJson = await (await fetch(`${API}/api/ml/predict_today`)).json();
        if (mlJson.status === "success") {
          setAiRisk({ risk_probability: mlJson.risk_probability, is_high_risk: mlJson.is_high_risk, priority: mlJson.priority });
        }
      } catch (e) { /* risk paneli boş kalır, ana veri yine de gösterilir */ }
    };
    const refreshLoop = async () => {
      while (!stopped) {
        try {
          await fetchLatestData();
          setOffline(false);
          await sleep(60000);
        } catch (e) {
          setOffline(true);
          await sleep(3000);
        }
      }
    };
    refreshLoop();
    connect();

    return () => {
      stopped = true;
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
      if (ws) {
        ws.onclose = null;
        ws.onerror = null;
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        } else {
          ws.onopen = () => {
            try { ws.close(); } catch (_) {}
          };
        }
      }
    };
  }, []);

  // Sekme değişince görünür panelleri sırayla yukarı kaydırarak göster (sayfalar bağlı kaldığı için DOM üzerinden)
  useEffect(() => {
    if (activeTab === 'Weather') return;
    const id = requestAnimationFrame(() => {
      const els = [...document.querySelectorAll('.dashboard-layout .panel')].filter(e => e.offsetParent !== null);
      if (!els.length) return;
      // Bitince satır içi stilleri sil: kalan transform/opacity her paneli ayrı katman yapıp takvim açılır penceresini arkada bırakır
      animate(els, { opacity: [0, 1], transform: ['translateY(18px)', 'none'] }, { duration: 0.45, delay: stagger(0.06), ease: 'easeOut' })
        .then(() => els.forEach(e => { e.style.transform = ''; e.style.opacity = ''; }));
    });
    return () => cancelAnimationFrame(id);
  }, [activeTab]);

  return (
    <div className={`dashboard-layout ${activeTab === 'Weather' ? 'weather-active' : ''}`}>
      <Header activeTab={activeTab} onTabChange={setActiveTab} />
      <DemoBar rows={demoRows} on={demo} onToggle={() => setDemo(d => !d)} i={demoI} setI={setDemoI} />
      {offline && <div style={{ background: '#fffbeb', color: '#b45309', border: '1px solid #fde68a', borderRadius: '12px', padding: '8px 16px', fontSize: '0.85rem', fontWeight: 600 }}>Sunucuya bağlanılıyor… (Docker açılıyorsa birkaç saniye sürebilir)</div>}

      <div style={{ display: activeTab === 'Overview' ? 'contents' : 'none' }}>
        <Overview sensorData={shownSensor} aiRisk={shownRisk} />
      </div>
      {activeTab === 'Weather' && <WeatherMap sensorData={sensorData} />}
      {activeTab === 'Analytics' && <Analytics />}
      <div style={{ display: activeTab === 'Monitoring' ? 'contents' : 'none' }}>
        <Monitoring active={activeTab === 'Monitoring'} />
      </div>
      {activeTab === 'System Health' && <SystemHealth sensorData={sensorData} />}
    </div>
  );
}

export default App;
