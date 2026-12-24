import { API, periodText, recordedText, shortDay } from '../../api';
import React, { useState, useEffect } from 'react';
import { MapContainer, TileLayer, Marker, ZoomControl, Polygon, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { AreaChart, Area, XAxis, YAxis, Tooltip as RechartsTooltip, ResponsiveContainer, LineChart, Line } from 'recharts';
import { motion } from 'motion/react';
import { cardIn, CountUp, Reveal } from '../../motionKit';
import 'leaflet/dist/leaflet.css';
import './WeatherMap.css';
import '../overview/OverviewCards.css';

const trendLabel = (t) => (String(t).length > 10 ? t.slice(11, 16) : shortDay(String(t))); // saatlik satır: saat, günlük satır: gün

export default function WeatherMap({ sensorData }) {
  const [weatherData, setWeatherData] = useState(null);
  const [zoomLevel, setZoomLevel] = useState(11);
  const [pollutionTab, setPollutionTab] = useState('REAL TIME');

  // Component to track map zoom changes
  const MapEvents = () => {
    useMapEvents({
      zoomend: (e) => {
        setZoomLevel(e.target.getZoom());
      }
    });
    return null;
  };
  
  const RANGE = { 'REAL TIME': 'day', WEEKLY: 'week', ALL: 'all' };
  const [solarTrend, setSolarTrend] = useState([]);
  const [dewTrend, setDewTrend] = useState([]);

  useEffect(() => {
    let stale = false; // eski aralığın geç yanıtı yeni düğmenin altında görünmesin
    setSolarTrend([]);
    fetch(`${API}/api/weather/solar-trend?range=${RANGE[pollutionTab]}`)
      .then(r => r.json()).then(j => { if (!stale) setSolarTrend(j.data || []); }).catch(() => {});
    return () => { stale = true; };
  }, [pollutionTab]);

  useEffect(() => {
    fetch(`${API}/api/weather/dew-trend`)
      .then(r => r.json()).then(j => setDewTrend(j.data || [])).catch(() => setDewTrend([]));
  }, []);

  const activePollutionData = solarTrend;
  const carbonData = dewTrend;

  useEffect(() => {
    const fetchWeather = async () => {
      try {
        const res = await fetch(`${API}/api/weather/latest`);
        const json = await res.json();
        if (json.data) {
          setWeatherData(json.data);
        }
      } catch(e) {
        console.error("Failed to fetch weather data:", e);
      }
    };
    fetchWeather();
    const interval = setInterval(fetchWeather, 60000); // refresh every minute
    return () => clearInterval(interval);
  }, []);

  const temp = weatherData?.temperature_c != null ? weatherData.temperature_c.toFixed(1).replace('.', ',') : '--';
  const humidity = weatherData?.humidity != null ? weatherData.humidity.toFixed(0) : '--';
  const rain = weatherData ? (weatherData.raining ? 'Var' : 'Yok') : '--';
  const windSpeed = weatherData?.wind_speed_kmh != null ? weatherData.wind_speed_kmh.toFixed(1) : '--';
  
  // Use solar irradiance instead of PM2.5 since we have outdoor solar data
  const solar = weatherData?.solar_irradiance_w_m2 != null ? weatherData.solar_irradiance_w_m2.toFixed(0) : '--';
  
  const dewPoint = sensorData?.dew_point != null ? ((sensorData.dew_point - 32) * 5/9).toFixed(1) : '--';
  const windDir = weatherData?.wind_direction_deg || 0;
  const windSpeedNum = weatherData?.wind_speed_kmh || 0;

  // Yumuşak, organik leke: yalnızca düşük dereceli harmonikler (sivri uç yok) + rüzgar yönünde hafif uzama
  const generateDeformedBlob = (centerLat, centerLng, baseRadiusMeters, layerIndex = 1) => {
    const points = [];
    const blowToRad = ((270 - windDir + 180) % 360) * (Math.PI / 180); // rüzgarın estiği yön
    const stretch = Math.min(windSpeedNum / 40, 0.5); // rüzgar yoksa dairesel kalır
    const metersPerLat = 111320;
    const metersPerLng = 40075000 * Math.cos(centerLat * Math.PI / 180) / 360;
    const ph = layerIndex * 1.3; // katman başına farklı faz: iç içe ama birbirinin kopyası değil

    for (let i = 0; i < 360; i += 3) {
      const a = i * (Math.PI / 180);
      const w = a - blowToRad;
      const r = baseRadiusMeters * (1
        + stretch * Math.cos(w) // rüzgar yönünde uzar, ters yönde daralır
        + 0.16 * Math.cos(2 * (a + ph))
        + 0.10 * Math.sin(3 * a + ph * 2));
      points.push([centerLat + (r * Math.sin(a)) / metersPerLat, centerLng + (r * Math.cos(a)) / metersPerLng]);
    }
    return points;
  };

  const centerPos = [52.03, 4.53]; // Bleiswijk, Hollanda (kaydın serası)

  // Calculate dynamic scale factor so bubbles scale and move inwards/outwards naturally when zooming
  const baseZoom = 11;
  const zoomScale = Math.pow(2, zoomLevel - baseZoom);
  const clampedScale = Math.max(0.3, Math.min(zoomScale, 2.5));

  const centerIcon = L.divIcon({
    className: 'custom-blob-marker',
    html: `
      <div class="center-pin"><span></span></div>
      ${zoomLevel >= 9 ? `
      <div class="floating-bubbles-map-anchored" style="transform: scale(${clampedScale}); transition: transform 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);">
        <div class="bubble bubble-rain">
          <div class="b-icon"><i></i><i></i><i></i></div>
          <div class="label">Yağış</div>
          <div class="value">${rain}</div>
        </div>
        <div class="bubble bubble-temp">
          <div class="b-icon"><i></i><i></i><i></i></div>
          <div class="label">Sıcaklık</div>
          <div class="value">${temp}</div>
          <div class="unit">°C</div>
        </div>
        <div class="bubble bubble-humidity">
          <div class="b-icon"><i></i><i></i><i></i></div>
          <div class="label">Nem</div>
          <div class="value">${humidity}</div>
          <div class="unit">%</div>
        </div>
        <div class="bubble bubble-aqi">
          <div class="b-icon"><i></i><i></i><i></i></div>
          <div class="label">Güneş ışınımı</div>
          <div class="value">${solar}</div>
          <div class="unit">W/m²</div>
        </div>
      </div>
      ` : ''}
    `,
    iconSize: [0, 0], iconAnchor: [0, 0]
  });

  return (
    <div className="weather-map-container">
      {/* Background Map */}
      <MapContainer 
        center={centerPos} 
        zoom={11} 
        scrollWheelZoom={true}
        zoomControl={false}
        className="leaflet-map-background"
      >
        <ZoomControl position="topright" />
        {/* Esri Light Gray Canvas: hızlı CDN, anahtarsız, açık gri altlık + ayrı etiket katmanı.
            OSM'in ücretsiz sunucusu yavaştı (döşeme başına 1-2 sn). Kullanım şartı: Esri atfı görünür olmalı. */}
        <TileLayer
          url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}"
          maxZoom={16}
          attribution='Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap katkıcıları'
        />
        <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}" maxZoom={16} />

        {/* Heatmap Blobs using dynamic Polygons that deform based on Wind Direction! */}
        <Polygon positions={generateDeformedBlob(centerPos[0], centerPos[1], 17000, 1)} pathOptions={{ color: '#0f766e', weight: 1, opacity: 0.35, fillColor: '#5eead4', fillOpacity: 0.22, interactive: false }} />
        <Polygon positions={generateDeformedBlob(centerPos[0], centerPos[1], 10500, 2)} pathOptions={{ color: '#0f766e', weight: 1, opacity: 0.4, fillColor: '#2dd4bf', fillOpacity: 0.28, interactive: false }} />
        <Polygon positions={generateDeformedBlob(centerPos[0], centerPos[1], 5800, 3)} pathOptions={{ color: '#0f766e', weight: 1, opacity: 0.45, fillColor: '#14b8a6', fillOpacity: 0.32, interactive: false }} />

        <MapEvents />

        {/* Center Pin & Floating Bubbles */}
        <Marker position={centerPos} icon={centerIcon} />

      </MapContainer>

      {/* Alt kartlar: Overview kart diliyle aynı (başlık + gri alt başlık, büyük sayı, hap sekmeler) */}
      <div className="bottom-cards">

        <motion.div className="glass-card pollution-card" {...cardIn(0)}>
          <div className="ov-head">
            <div>
              <h3>Güneş ışınımı</h3>
              <p className="ov-sub">Dış ortam · {periodText(solarTrend[0]?.time, solarTrend.at(-1)?.time)}{pollutionTab === 'REAL TIME' ? '' : ' · günlük tepe'}</p>
            </div>
            <div className="wm-seg" role="group" aria-label="Zaman aralığı">
              {[['REAL TIME', '24 saat'], ['WEEKLY', '7 gün'], ['ALL', 'Dikimden beri']].map(([k, label]) => (
                <button key={k} type="button" aria-pressed={pollutionTab === k} className={pollutionTab === k ? 'on' : ''} onClick={() => setPollutionTab(k)}>{label}</button>
              ))}
            </div>
          </div>
          <div className="wm-row">
            <div className="ov-big"><b>{solar}</b><small>W/m² şu an</small></div>
            <div className="chart-container wm-chart">
              <Reveal k={pollutionTab + activePollutionData.length}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={activePollutionData} margin={{ top: 6, right: 6, left: 6, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorValue" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f99a4c" stopOpacity={0.45}/>
                      <stop offset="95%" stopColor="#f99a4c" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="time" tickFormatter={trendLabel} axisLine={false} tickLine={false} tick={{fill: '#94a3b8', fontSize: 11}} minTickGap={24} />
                  <YAxis hide domain={['dataMin - 10', 'dataMax + 10']} />
                  <RechartsTooltip contentStyle={{ borderRadius: 10, border: 'none', boxShadow: '0 6px 20px #0f172a1f', fontSize: 12 }} labelFormatter={trendLabel} formatter={(v) => [`${v} W/m²`, 'Işınım']} />
                  <Area isAnimationActive={false} type="monotone" dataKey="value" stroke="#f47b2f" strokeWidth={2.5} fillOpacity={1} fill="url(#colorValue)" />
                </AreaChart>
              </ResponsiveContainer>
              </Reveal>
            </div>
          </div>
        </motion.div>

        <motion.div className="glass-card airflow-card" {...cardIn(1)}>
          <div className="ov-head" style={{ width: '100%' }}>
            <div>
              <h3>Rüzgâr</h3>
              <p className="ov-sub">Dış ortam · {weatherData?.time ? `kayıt ${recordedText(weatherData.time)}` : 'yön ve hız'}</p>
            </div>
          </div>
          <div className="airflow-content">
            <div className="ov-big wm-wind"><b><CountUp value={windSpeed} /></b><small>km/sa</small></div>

            <div className="compass-radar" role="img" aria-label={weatherData?.wind_direction_deg != null ? `Rüzgâr yönü ${Math.round(windDir)} derece` : 'Rüzgâr yönü yok'}>
              <div className="compass-center">
                <span className="val">{windSpeedNum > 0 ? (windSpeedNum / 3.6).toFixed(1).replace('.', ',') : '0,0'}</span>
                <span className="unit">m/s</span>
              </div>
              <span className="dir n">K</span>
              <span className="dir e">D</span>
              <span className="dir s">G</span>
              <span className="dir w">B</span>
              <span className="dot dot-ne"></span>
              <span className="dot dot-se"></span>
              <span className="dot dot-sw"></span>
              <span className="dot dot-nw"></span>

              {weatherData?.wind_direction_deg != null && <motion.div className="wind-pointer" animate={{ rotate: windDir }} transition={{ type: 'spring', stiffness: 60, damping: 14 }} />}
            </div>
          </div>
          <div className={`ov-msg ${weatherData?.wind_speed_kmh == null ? 'none' : 'low'}`} style={{ width: '100%', boxSizing: 'border-box' }}>
            <strong>{weatherData?.wind_speed_kmh == null ? 'Rüzgâr verisi yok' : windSpeedNum >= 5 ? 'Hava hareketi var' : 'Sakin hava'}</strong>
            {weatherData?.wind_speed_kmh == null ? 'Veri kaynağı rüzgârı yayınlamıyor' : windSpeedNum >= 5 ? `Dış ortamda ${windSpeed.replace('.', ',')} km/sa rüzgâr` : 'Şu an dışarıda hava hareketi az'}
          </div>
        </motion.div>

        <motion.div className="glass-card carbon-card" {...cardIn(2)}>
          <div className="ov-head">
            <div>
              <h3>Çiy noktası</h3>
              <p className="ov-sub">Dış ortam · {periodText(dewTrend[0]?.time, dewTrend.at(-1)?.time)}</p>
            </div>
            <div className="legend">
              <span className="dot current"></span> Çiy noktası
              <span className="dot baseline"></span> Hava
            </div>
          </div>
          <div className="chart-container" style={{height: '72px'}}>
            <Reveal k={carbonData.length}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={carbonData}>
                <XAxis dataKey="time" hide />
                <YAxis hide domain={['auto', 'auto']} />
                <RechartsTooltip contentStyle={{ borderRadius: 10, border: 'none', boxShadow: '0 6px 20px #0f172a1f', fontSize: 12 }} labelFormatter={trendLabel} formatter={(v, n) => [`${v} °C`, n === 'current' ? 'Çiy noktası' : 'Hava']} />
                <Line isAnimationActive={false} type="monotone" dataKey="current" stroke="#10b981" strokeWidth={2.5} dot={false} />
                <Line isAnimationActive={false} type="monotone" dataKey="baseline" stroke="#3b82f6" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
            </Reveal>
          </div>
          <div className="ov-kpi dark wm-indoor">
            <span>Sera içi çiy noktası</span>
            <b><CountUp value={dewPoint} /><small>°C</small></b>
          </div>
        </motion.div>

      </div>
    </div>
  );
}
