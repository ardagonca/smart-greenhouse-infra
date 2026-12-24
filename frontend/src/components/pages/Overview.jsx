import { API } from '../../api';
import React, { useState, useEffect, lazy, Suspense } from 'react';
import CurrentConditions from '../overview/CurrentConditions';
import Alerts from '../overview/Alerts';
// three.js paketin en büyük parçası: ayrı yüklenir, kartlar 3D modeli beklemeden açılır
const ThreeDModel = lazy(() => import('../overview/ThreeDModel'));
import GrowthMetrics from '../overview/GrowthMetrics';
import ClimateTrends from '../overview/ClimateTrends';
import '../overview/OverviewCards.css';

export default function Overview({ sensorData, aiRisk, active = true }) {
  const [picked, setSelectedDate] = useState(null); // null: kaydın şu an oynatılan günü
  const [historicalData, setHistoricalData] = useState(null);

  const today = sensorData?.time?.slice(0, 10);
  const selectedDate = picked ?? today;
  const isToday = selectedDate === today;

  useEffect(() => {
    // İki istek paralel döner; ikisi de birleştirir (biri diğerini silmesin), eski tarihin geç yanıtı yok sayılır
    let stale = false;
    setHistoricalData(null);
    if (!isToday) {
      fetch(`${API}/api/conditions/date?date=${selectedDate}`)
        .then(res => res.json())
        .then(data => {
          if (!stale && data && data.data) setHistoricalData(prev => ({ ...prev, ...data.data }));
        })
        .catch(err => console.error("Error fetching historical data:", err));

      fetch(`${API}/api/ml/predict_date?date=${selectedDate}`)
        .then(res => res.json())
        .then(data => {
          if (!stale && data && data.status === "success") {
            setHistoricalData(prev => ({
              ...prev,
              ai_risk_score: data.risk_probability,
              is_high_risk: data.is_high_risk,
              ai_infection: data.infection // mildiyö (en yüksek nem vb.): Sistem sağlığı kartı kullanır
            }));
          }
        })
        .catch(err => console.error("Error fetching historical ML risk:", err));

    }
    return () => { stale = true; };
  }, [selectedDate, isToday]);

  const activeData = isToday ? sensorData : historicalData;
  
  let activeAiRisk = aiRisk;
  if (!isToday) {
    if (historicalData && historicalData.ai_risk_score !== undefined && historicalData.ai_risk_score !== null) {
      activeAiRisk = {
        risk_probability: historicalData.ai_risk_score,
        is_high_risk: historicalData.is_high_risk,
        infection: historicalData.ai_infection
      };
    } else {
      activeAiRisk = null; 
    }
  }

  return (
    <main className="dashboard-grid">
      {/* LEFT COLUMN */}
      <div className="left-col">
        <CurrentConditions sensorData={activeData} isToday={isToday} />
        <Alerts aiRisk={activeAiRisk} date={isToday ? undefined : selectedDate} />
      </div>

      {/* CENTER COLUMN (3D Model) */}
      <Suspense fallback={<div className="center-col" style={{ borderRadius: '20px', background: '#dfe2da' }} />}>
        <ThreeDModel active={active} aiRisk={activeAiRisk} date={isToday ? undefined : selectedDate} />
      </Suspense>

      {/* RIGHT COLUMN */}
      <div className="right-col" style={{display: 'flex', flexDirection: 'column', gap: '24px'}}>
        <div style={{display: 'flex', flexDirection: 'column'}}>
          <GrowthMetrics isToday={isToday} sensorData={activeData} selectedDate={selectedDate} setSelectedDate={setSelectedDate} />
        </div>
        <ClimateTrends selectedDate={selectedDate} />
      </div>
    </main>
  );
}
