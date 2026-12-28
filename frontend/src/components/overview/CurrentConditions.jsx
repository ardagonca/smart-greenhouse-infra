import { recordedText } from '../../api';
import React from 'react';
import { CountUp } from '../../motionKit';

export default function CurrentConditions({ sensorData, isToday }) {

  const tempC = (sensorData && sensorData.temperature !== null) ? ((sensorData.temperature - 32) * 5/9).toFixed(1) : '--';
  const vpd = (sensorData && sensorData.vpd !== null) ? sensorData.vpd.toFixed(2) : '--';
  const humidity = (sensorData && sensorData.humidity !== null) ? sensorData.humidity.toFixed(0) : '--';

  // °F -> °C
  const dewPoint = (sensorData && sensorData.dew_point != null) ? ((sensorData.dew_point - 32) * 5/9).toFixed(1) : '--';

  return (
    <div className="panel ov-card">
      <div className="ov-head">
        <div>
          <h3>{isToday ? 'Current conditions' : 'Selected day'}</h3>
          <p className="ov-sub">{sensorData?.time ? `Recording · ${recordedText(sensorData.time, isToday)}` : 'Lettuce greenhouse recording'}</p>
        </div>
        <span className={`ov-live${sensorData ? ' on' : ''}`}>{sensorData ? 'Recording' : 'No data'}</span>
      </div>

      <div className="ov-kpis">
        <div className="ov-kpi dark">
          <span>Temperature</span>
          <b><CountUp value={tempC} decimals={1} /><small>°C</small></b>
        </div>
        <div className="ov-kpi">
          <span>Humidity</span>
          <b><CountUp value={humidity} decimals={0} /><small>%</small></b>
        </div>
        <div className="ov-kpi">
          <span>VPD</span>
          <b><CountUp value={vpd} decimals={2} /><small>kPa</small></b>
        </div>
        <div className="ov-kpi">
          <span>Dew point</span>
          <b><CountUp value={dewPoint} decimals={1} /><small>°C</small></b>
        </div>
      </div>

      <p className="ov-note">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
        <span>{isToday ? 'Not live: a recording from a lettuce greenhouse in the Netherlands is replayed day by day.' : 'Averages for this recorded day.'}</span>
      </p>
    </div>
  );
}
