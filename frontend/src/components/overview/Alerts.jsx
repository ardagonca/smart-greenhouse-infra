import React, { useState, useEffect, useCallback, useRef } from 'react';
import { API, SERA_TZ, sharedJson } from '../../api';

const fmt = (t) => new Date(t).toLocaleString('tr-TR', { timeZone: SERA_TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export default function Alerts({ aiRisk, date }) {
  const current = useRef(date);
  // date: takvimden seçilen gün (yalnız o günün alarmları); yoksa oynatılan ana kadarki son 5 alarm
  const [loaded, setLoaded] = useState({ rows: [] }); // hangi günün listesi olduğu birlikte tutulur: eski günün geç yanıtı gösterilmesin
  const loadHistory = useCallback(() => {
    sharedJson(`${API}/api/alarms?limit=5${date ? `&date=${date}` : ''}`, 5000).then(d => Array.isArray(d) && current.current === date && setLoaded({ date, rows: d })).catch(() => {});
  }, [date]);
  useEffect(() => { current.current = date; loadHistory(); const t = setInterval(loadHistory, 60000); return () => clearInterval(t); }, [loadHistory, date]);
  const ready = loaded.date === date;
  const history = ready ? loaded.rows : [];
  const ack = (id) => fetch(`${API}/api/alarms/${id}/ack${date ? `?date=${date}` : ''}`, { method: 'POST' }).then(() => sharedJson.clear()).then(loadHistory).catch(() => {});

  // Determine risk level based on probability
  let riskLevel = 'loading';
  let prob = 0;
  
  if (aiRisk && aiRisk.risk_probability !== undefined) {
    prob = aiRisk.risk_probability;
    // 'high' yalnızca histerezisli alarm aktifken (2 ardışık saat); tek saatlik sıçrama uyarı üretmez
    if (aiRisk.is_high_risk) riskLevel = 'high';
    else if (prob >= 0.3) riskLevel = 'moderate';
    else riskLevel = 'low';
  }

  const inf = aiRisk?.infection; // mildiyö enfeksiyon koşulu (BREMCAST uyarlaması), son yerel gün
  const alertCount = (riskLevel === 'high' || riskLevel === 'moderate' ? 1 : 0) + (inf?.favorable ? 1 : 0); // ekrandaki uyarı kartı sayısı

  const pct = (v) => (typeof v === 'number' ? Math.max(0, Math.min(100, v)) : null);
  const riskPct = riskLevel === 'loading' ? null : pct(prob * 100);
  const rhPct = pct(inf?.max_rh);
  const bars = [
    { label: 'Nem riski', v: riskPct, tone: riskLevel === 'high' ? 'high' : riskLevel === 'moderate' ? 'mid' : 'low' },
    { label: 'En yüksek nem', v: rhPct, tone: rhPct == null ? 'low' : rhPct >= 90 ? 'high' : rhPct >= 80 ? 'mid' : 'low' },
  ];
  const MSG = {
    loading: ['none', 'Yapay zekâ verisi yok', 'Bu tarih için risk hesabı bulunmuyor.'],
    low: ['low', 'Koşullar uygun', `6 saat içinde çok nemli ortam olasılığı %${(prob * 100).toFixed(1)} (düşük)`],
    moderate: ['moderate', 'Orta risk uyarısı', `6 saat içinde çok nemli ortam olasılığı %${(prob * 100).toFixed(1)} (dikkat)`],
    high: ['high', 'Nem alarmı açık', `6 saat içinde çok nemli ortam olasılığı %${(prob * 100).toFixed(1)}`],
  }[riskLevel];

  return (
    <div className="panel ov-card">
      <div className="ov-head">
        <h3>Sistem sağlığı</h3>
        <span className="ov-sub">Nem ve mildiyö</span>
      </div>

      <p className="ov-attn">{riskLevel === 'loading' ? 'Risk verisi bekleniyor' : <><b>{alertCount}</b>{alertCount ? 'uyarı dikkat gerektiriyor' : 'uyarı yok, her şey yolunda'}</>}</p>

      <div className="ov-bars">
        {bars.map((b) => (
          <div key={b.label} className="ov-bar">
            <div className="ov-track" role="img" aria-label={`${b.label}: ${b.v == null ? 'veri yok' : `yüzde ${Math.round(b.v)}`}`}>
              {b.v != null && <div className={`ov-fill ${b.tone}`} style={{ height: `${Math.max(b.v, 6)}%` }} />}
              <span className="ov-badge" style={{ bottom: b.v == null ? 55 : Math.max(4, (Math.max(b.v, 6) / 100) * 150 - 44), transform: 'translateX(-50%)' }}>{b.v == null ? '--' : `%${Math.round(b.v)}`}</span>
            </div>
            <span>{b.label}</span>
          </div>
        ))}
      </div>

      <div className={`ov-msg ${MSG[0]}`} style={riskLevel === 'high' ? { animation: 'pulse-red 2s infinite' } : undefined}>
        <strong>{MSG[1]}</strong>
        {MSG[2]}
        {riskLevel === 'high' && aiRisk?.priority === 'high' && <><br /><b>Yüksek öncelik: son yaprak fotoğrafında neme bağlı hastalık belirtisi var</b></>}
        {riskLevel === 'high' && aiRisk?.advice?.map((a, i) => <span key={i} style={{ display: 'block', marginTop: 4 }}>• {a}</span>)}
      </div>

      {inf && (inf.favorable ? (
        <div className="ov-msg high">
          <strong>Mildiyö enfeksiyon koşulu oluştu</strong>
          Gün doğumundan sonra {inf.morning_wet_h} saat yüksek nem (≥ %90), sıcaklık enfeksiyona uygun
        </div>
      ) : (
        <p className="ov-sub">Mildiyö enfeksiyon koşulu yok · günün en yüksek nemi %{String(inf.max_rh).replace(".", ",")} (ıslaklık eşiği %90)</p>
      ))}

      {date && ready && !history.length && riskLevel !== 'loading' && <p className="ov-sub">Bu gün alarm yok</p>}
      {history.length > 0 && (
        <div className="ov-hist-list">
          <span>{date ? 'Bu günün alarmları' : 'Kayıttaki alarmlar'}</span>
          {history.map(a => (
            <div key={a.id} className="ov-hist-row">
              <span>
                {fmt(a.opened_at)} → {a.closed_at ? fmt(a.closed_at) : <b style={{color: '#dc2626'}}>açık</b>}
                {' · '}{a.priority === 'high' ? 'yüksek' : 'normal'}
              </span>
              {a.acknowledged_at ? <span style={{color: '#16a34a'}}>✓ görüldü</span> : (
                <button className="ov-ack" onClick={() => ack(a.id)}>Gördüm</button>
              )}
            </div>
          ))}
        </div>
      )}

      <style>{`
        @keyframes pulse-red {
          0% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.4); }
          70% { box-shadow: 0 0 0 10px rgba(239, 68, 68, 0); }
          100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
        }
      `}</style>
    </div>
  );
}
