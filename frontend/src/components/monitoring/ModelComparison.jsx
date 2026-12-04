import { API } from '../../api';
import React, { useEffect, useState } from 'react';
import './ModelComparison.css';

const f = (v) => (v == null ? '–' : v.toFixed(3).replace('.', ','));
const rng = (c) => (c ? `${f(c[0])}–${f(c[1])}` : '');
const NOTE = {
  persistence: 'Son ölçümü olduğu gibi tekrarlar (taban çizgisi)',
  'saatlik klimatoloji': 'Günün saatine göre ortalama (taban çizgisi)',
  GBM: 'Canlı sistemde kullanılan model',
  'CNN-LSTM': 'Derin öğrenme alternatifi',
};

function AlarmCurve() {
  const [a, setA] = useState(null);
  useEffect(() => {
    fetch(`${API}/api/ml/alarm_curve`).then((r) => r.json()).then((j) => setA(j.data), () => setA(null));
  }, []);
  if (!a) return null;
  const pts = a.curve.map((c) => c.test);
  const xm = Math.max(1, ...pts.map((p) => p.false_alarms_per_week), a.current.test.false_alarms_per_week);
  const X = (v) => 40 + (v / xm) * 250;
  const Y = (v) => 130 - v * 110;
  const mark = (m, fill, label, dy = 4) => (
    <g>
      <circle cx={X(m.false_alarms_per_week)} cy={Y(m.early_ge1h)} r="5" fill={fill} />
      <text x={X(m.false_alarms_per_week) + 8} y={Y(m.early_ge1h) + dy} fontSize="11" fill="currentColor">{label}</text>
    </g>
  );
  return (
    <>
      <h3>Alarm ödünleşimi (olasılıksal kural, kilitli test)</h3>
      <p className="cmp-note">
        Alarm: {a.k_on} ardışık saat olasılık ≥ p_on ile açılır, olasılık &lt; {a.p_off} olunca kapanır. p_on, yalnız doğrulamada
        (yanlış alarm/hf ≤ mevcut kural, en yüksek erken uyarı payı) seçildi; test sonucu seçimi etkilemedi.
      </p>
      <svg viewBox="0 0 320 160" role="img" aria-label="Yanlış alarm/hafta ve en az 1 saat erken uyarılan olay payı" style={{ maxWidth: 420, width: '100%' }}>
        <line x1="40" y1="130" x2="290" y2="130" stroke="currentColor" opacity=".4" />
        <line x1="40" y1="20" x2="40" y2="130" stroke="currentColor" opacity=".4" />
        <polyline fill="none" stroke="#94a3b8" strokeWidth="1.5" points={pts.map((p) => `${X(p.false_alarms_per_week)},${Y(p.early_ge1h)}`).join(' ')} />
        {mark(a.selected.test, '#16a34a', `seçilen p_on=${a.selected.p_on}`)}
        {mark(a.current.test, '#dc2626', 'mevcut kural', -8)}
        <text x="40" y="142" fontSize="9" textAnchor="middle" fill="currentColor">0</text>
        <text x="290" y="142" fontSize="9" textAnchor="middle" fill="currentColor">{xm.toFixed(1)}</text>
        <text x="36" y="133" fontSize="9" textAnchor="end" fill="currentColor">%0</text>
        <text x="36" y="23" fontSize="9" textAnchor="end" fill="currentColor">%100</text>
        <text x="165" y="153" fontSize="10" textAnchor="middle" fill="currentColor">yanlış alarm / hafta</text>
        <text x="12" y="75" fontSize="10" fill="currentColor" transform="rotate(-90 12 75)" textAnchor="middle">≥1 sa erken uyarı payı</text>
      </svg>
      <p className="cmp-note">
        Test: seçilen {a.selected.test.false_alarms_per_week} yanlış alarm/hf, erken uyarı %{Math.round(a.selected.test.early_ge1h * 100)}, yakalama %{Math.round(a.selected.test.caught * 100)};
        mevcut kural {a.current.test.false_alarms_per_week} yanlış alarm/hf, erken uyarı %{Math.round(a.current.test.early_ge1h * 100)}, yakalama %{Math.round(a.current.test.caught * 100)}.
        Test yalnızca {a.selected.test.events} olay içerir; fark küçük örneklemdir.
      </p>
    </>
  );
}

export default function ModelComparison() {
  const [d, setD] = useState(undefined);
  useEffect(() => {
    fetch(`${API}/api/ml/compare`).then((r) => r.json()).then((j) => setD(j.data), () => setD(null));
  }, []);
  if (d === undefined) return null;
  if (!d) return <p className="cmp-note">Model karşılaştırması henüz üretilmedi (docker exec greenhouse_api python eval_models.py).</p>;
  const best = Math.min(...d.rows.map((r) => r.MAE));
  return (
    <section className="cmp" aria-labelledby="cmp-h">
      <h3 id="cmp-h">Model doğruluğu: {d.horizon_h} saat sonrası VPD tahmini</h3>
      <p className="cmp-note">
        {d.from} – {d.to} arası {d.samples} saat, {d.blocks} ardışık test bloğu (eğitim hep testten öncedir). Risk = tahmin &lt; {d.threshold} kPa;
        testte risk oranı %{Math.round(d.risk_rate * 100)}. Köşeli parantez: %95 güven aralığı.
      </p>
      <div className="cmp-scroll">
        <table>
          <thead>
            <tr><th>Model</th><th>MAE (kPa) ↓</th><th>PR-AUC ↑</th><th>Yakalama ↑</th><th>MCC ↑</th></tr>
          </thead>
          <tbody>
            {d.rows.map((r) => (
              <tr key={r.model} className={r.MAE === best ? 'cmp-best' : ''}>
                <th scope="row">{r.model}<span>{NOTE[r.model]}</span></th>
                <td>{f(r.MAE)}<span>{rng(r.ci.MAE)}</span></td>
                <td>{f(r.PRAUC)}<span>{rng(r.ci.PRAUC)}</span></td>
                <td>{f(r.rec)}<span>{rng(r.ci.rec)}</span></td>
                <td>{f(r.MCC)}<span>{rng(r.ci.MCC)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.cnn_minus_gbm && (
        <p className="cmp-note">
          CNN-LSTM − GBM farkı (eşli bootstrap, %95): {Object.entries(d.cnn_minus_gbm).map(([k, v]) => (
            `${k === 'PRAUC' ? 'PR-AUC' : k} ${f(v.diff)} [${f(v.ci[0])}; ${f(v.ci[1])}] ${v.ci[0] > 0 || v.ci[1] < 0 ? 'anlamlı' : 'anlamlı değil'}`
          )).join(' · ')}
        </p>
      )}
      <AlarmCurve />
    </section>
  );
}
