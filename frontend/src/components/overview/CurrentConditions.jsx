import { recordedText, seraToday } from '../../api';
import React from 'react';
import { CountUp } from '../../motionKit';

export default function CurrentConditions({ sensorData, selectedDate }) {
  const isToday = !selectedDate || selectedDate === seraToday();

  const tempC = (sensorData && sensorData.temperature !== null) ? ((sensorData.temperature - 32) * 5/9).toFixed(1) : '--';
  const vpd = (sensorData && sensorData.vpd !== null) ? sensorData.vpd.toFixed(2) : '--';
  const humidity = (sensorData && sensorData.humidity !== null) ? sensorData.humidity.toFixed(0) : '--';

  // °F -> °C
  const dewPoint = (sensorData && sensorData.dew_point != null) ? ((sensorData.dew_point - 32) * 5/9).toFixed(1) : '--';

  return (
    <div className="panel ov-card">
      <div className="ov-head">
        <div>
          <h3>{isToday ? 'Anlık koşullar' : 'Geçmiş koşullar'}</h3>
          <p className="ov-sub">{sensorData?.recorded ? `Kayıt · ${recordedText(sensorData.recorded, isToday)}` : 'Marul serası kaydı'}</p>
        </div>
        <span className={`ov-live${sensorData ? ' on' : ''}`}>{sensorData ? 'Kayıt' : 'Veri yok'}</span>
      </div>

      <div className="ov-kpis">
        <div className="ov-kpi dark">
          <span>Sıcaklık</span>
          <b><CountUp value={tempC} decimals={1} /><small>°C</small></b>
        </div>
        <div className="ov-kpi">
          <span>Nem</span>
          <b><CountUp value={humidity} decimals={0} /><small>%</small></b>
        </div>
        <div className="ov-kpi">
          <span>VPD</span>
          <b><CountUp value={vpd} decimals={2} /><small>kPa</small></b>
        </div>
        <div className="ov-kpi">
          <span>Çiy noktası</span>
          <b><CountUp value={dewPoint} decimals={1} /><small>°C</small></b>
        </div>
      </div>

      <p className="ov-note">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
        <span>{isToday ? 'Canlı ölçüm değil: Hollanda’daki marul serasının kaydı, saati korunarak bugün gibi oynatılıyor.' : 'Bu kayıt gününün ortalamaları.'}</span>
      </p>
    </div>
  );
}
