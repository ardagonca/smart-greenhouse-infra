import { API, sharedJson, VPD_ALARM } from '../../api';
import React, { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import Calendar from 'react-calendar';
import './Calendar.css';

export default function GrowthMetrics({ sensorData, isToday, selectedDate, setSelectedDate }) {
  const [mounted, setMounted] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [span, setSpan] = useState(null); // kayıtta verisi olan ilk ve son gün
  useEffect(() => { sharedJson(`${API}/api/greenhouse/info`).then(j => setSpan(j.data)).catch(() => {}); }, []);
  const calendarRef = useRef(null);
  const barRef = useRef(null);
  const [calPos, setCalPos] = useState({ top: 0, right: 0 });

  // Takvim body'ye (portal) çizilir: .right-col kaydırılabilir olduğu için içinde kalırsa alttaki kartları iter ya da kırpılır
  const toggleCalendar = () => {
    if (!showCalendar && barRef.current) {
      const r = barRef.current.getBoundingClientRect();
      setCalPos({ top: r.bottom + 8, right: window.innerWidth - r.right });
    }
    setShowCalendar(!showCalendar);
  };

  // Sütun kaydırılır ya da pencere yeniden boyutlanırsa açık takvim yerinden ayrılmasın diye kapat
  useEffect(() => {
    if (!showCalendar) return;
    const close = () => setShowCalendar(false);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); };
  }, [showCalendar]);

  // Close calendar when clicking outside
  useEffect(() => {
    function handleClickOutside(event) {
      if (calendarRef.current && !calendarRef.current.contains(event.target)) {
        setShowCalendar(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [calendarRef]);

  const [trends, setTrends] = useState([]);

  useEffect(() => {
    if (!selectedDate) return;
    const load = () => sharedJson(`${API}/api/trends/date?date=${selectedDate}`)
      .then(json => {
        if (json && json.data) {
          setTrends(json.data);
        } else {
          setTrends([]);
        }
      })
      .catch(err => {
        console.error("Error fetching trends for insights:", err);
        setTrends([]);
      });
    load();
    const id = setInterval(load, 600000); // yeni saatler 10 dakikada bir gelebilir
    return () => clearInterval(id);
  }, [selectedDate]);

  const validTemps = trends.filter(t => t.temperature !== null);
  const maxTempObj = validTemps.length > 0 ? validTemps.reduce((prev, current) => (prev.temperature > current.temperature) ? prev : current) : null;
  const minTempObj = validTemps.length > 0 ? validTemps.reduce((prev, current) => (prev.temperature < current.temperature) ? prev : current) : null;
  
  const maxTempC = maxTempObj ? ((maxTempObj.temperature - 32) * 5/9).toFixed(1) : null;
  const minTempC = minTempObj ? ((minTempObj.temperature - 32) * 5/9).toFixed(1) : null;
  
  // Calculate Avg VPD for the day, or use current sensorData if today and active
  const validVpds = trends.filter(t => t.vpd !== null);
  const avgVpd = validVpds.length > 0 ? (validVpds.reduce((sum, curr) => sum + curr.vpd, 0) / validVpds.length).toFixed(2) : (sensorData && sensorData.vpd ? sensorData.vpd.toFixed(2) : null);
  
  // 0,8–1,2 kPa: marul için referans aralık; VPD_ALARM altı: nem alarmı bölgesi
  let vpdStatusText = 'Veri yok';
  let vpdPercent = 0;
  
  if (avgVpd !== null) {
    const vpd = parseFloat(avgVpd);
    vpdPercent = Math.min((vpd / 2.5) * 100, 100); // map 0-2.5 to 0-100%
    if (vpd >= 0.8 && vpd <= 1.2) {
      vpdStatusText = 'İdeal terleme aralığı';
    } else if (vpd < VPD_ALARM) {
      vpdStatusText = 'Çok nemli · küf riski';
    } else if (vpd < 0.8) {
      vpdStatusText = 'Referansın altında · nemli';
    } else {
      vpdStatusText = 'Yüksek · bitki stresi';
    }
  }
  
  const getDisplayLabel = () => {
    if (isToday) return 'Oynatılan gün';
    return new Date(selectedDate).toLocaleDateString('tr-TR', { weekday: 'long' });
  };

  const handleDateChange = (date) => {
    // Format to YYYY-MM-DD
    const offset = date.getTimezoneOffset()
    date = new Date(date.getTime() - (offset*60*1000))
    setSelectedDate(date.toISOString().split('T')[0]);
    setShowCalendar(false);
  };

  const displayDateStr = selectedDate ? new Date(selectedDate).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  const vpdNum = avgVpd !== null ? parseFloat(avgVpd) : null;

  // Gösterge: 220° yay üzerinde 44 çentik; VPD 0–2,5 kPa ölçeğinde dolar
  const TICKS = 44, A0 = 200, SWEEP = 220;
  const ticks = Array.from({ length: TICKS }, (_, i) => {
    const a = ((A0 - (SWEEP * i) / (TICKS - 1)) * Math.PI) / 180;
    const long = i % 4 === 0;
    const r1 = long ? 96 : 100, r2 = 116;
    return { x1: 140 + Math.cos(a) * r1, y1: 132 - Math.sin(a) * r1, x2: 140 + Math.cos(a) * r2, y2: 132 - Math.sin(a) * r2, on: vpdNum !== null && i / (TICKS - 1) <= vpdPercent / 100, long };
  });
  const hours = validVpds.slice(-24);

  useEffect(() => setMounted(true), []);

  return (
    <>
      <div ref={barRef} className="panel ov-datebar">
        <div style={{display: 'flex', gap: '8px', alignItems: 'center', color: 'var(--text-muted)'}}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
          <span style={{fontSize: '0.9rem', color: '#0f172a', fontWeight: '500'}}>{getDisplayLabel()}</span>
        </div>
        <button type="button" className="ov-datebtn" onClick={toggleCalendar} aria-label={`Tarih seç, seçili ${displayDateStr}`}>{displayDateStr}</button>

        {showCalendar && createPortal(
          <div ref={calendarRef} style={{ position: 'fixed', top: calPos.top, right: calPos.right, zIndex: 1000 }}>
            <Calendar
              onChange={handleDateChange}
              value={new Date(`${selectedDate}T00:00`)}
              minDate={span ? new Date(`${span.first_day}T00:00`) : undefined}
              maxDate={span ? new Date(`${span.last_day}T00:00`) : undefined}
              minDetail="year"
              locale="tr-TR"
              calendarType="gregory"
            />
          </div>,
          document.body
        )}
      </div>

      <div className="ov-gauge-card">
        <div className="ov-head">
          <h3>VPD performansı</h3>
          <span className="ov-date">{validVpds.length ? 'Günlük ortalama' : isToday ? 'Anlık' : ''}</span>
        </div>

        <div className="ov-gauge">
          <svg viewBox="0 0 280 170" role="img" aria-label={`VPD ${avgVpd ?? 'veri yok'} kPa, ${vpdStatusText}`}>
            {ticks.map((t, i) => (
              <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke="#fff" strokeOpacity={t.on ? 1 : 0.4} strokeWidth={t.long ? 2.6 : 1.6} strokeLinecap="round" />
            ))}
          </svg>
          <div className="ov-gauge-val">
            <b>{avgVpd !== null ? Number(avgVpd).toLocaleString('tr-TR', { minimumFractionDigits: 2 }) : '--'}</b><small>kPa</small>
            <span>{vpdStatusText}</span>
          </div>
        </div>

        <div className="ov-hist" role="img" aria-label="Saatlik VPD değerleri">
          {hours.map((t, i) => <i key={i} className={t.vpd >= 0.8 && t.vpd <= 1.2 ? '' : 'off'} style={{ height: `${Math.max(6, Math.min(100, (t.vpd / 2.5) * 100))}%` }} title={`${t.time} · ${t.vpd} kPa`} />)}
        </div>

        <div className="ov-pills">
          <div className="ov-pill"><span>En yüksek</span><b>{maxTempC !== null ? `${maxTempC.replace('.', ',')} °C` : '--'}</b>{maxTempObj && <small>{maxTempObj.time}</small>}</div>
          <div className="ov-pill"><span>En düşük</span><b>{minTempC !== null ? `${minTempC.replace('.', ',')} °C` : '--'}</b>{minTempObj && <small>{minTempObj.time}</small>}</div>
          <div className="ov-pill"><span title="Marul için referans VPD aralığı">Referans</span><b>0,8–1,2</b><small>kPa</small></div>
        </div>
      </div>
    </>
  );
}
