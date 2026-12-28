import { API } from '../../api';
import React, { useEffect, useState } from 'react';
import './ModelComparison.css';

const f = (v) => (v == null ? '–' : v.toFixed(3));
const f1 = (v) => v.toFixed(1);
const f2 = (v) => v.toFixed(2);
const pc = (v) => Math.round(v * 100);
const rng = (c) => (c ? `${f(c[0])}–${f(c[1])}` : '');
const NAME = { 'saatlik klimatoloji': 'hourly climatology' }; // eval_models.py çıktısındaki ad
const NOTE = {
  persistence: 'Repeats the last reading (baseline)',
  'saatlik klimatoloji': 'Average for the hour of day (baseline)',
  GBM: 'Tree-based alternative (previous model)',
  'CNN-LSTM': 'Model used in the system',
};

function AlarmCurve() {
  const [a, setA] = useState(null);
  useEffect(() => {
    fetch(`${API}/api/ml/alarm_curve`).then((r) => r.json()).then((j) => setA(j.data), () => setA(null));
  }, []);
  if (!a) return null;
  const pts = a.curve.map((c) => c.test);
  const xm = Math.max(1, ...pts.map((p) => p.false_alarms_per_week));
  const X = (v) => 40 + (v / xm) * 250;
  const Y = (v) => 130 - v * 110;
  const mark = (m, fill, label, dy, side = 1) => (
    <g>
      <circle cx={X(m.false_alarms_per_week)} cy={Y(m.early_ge1h)} r="5" fill={fill} />
      <text x={X(m.false_alarms_per_week) + 8 * side} y={Y(m.early_ge1h) + dy} fontSize="11" textAnchor={side < 0 ? 'end' : 'start'} fill="currentColor">{label}</text>
    </g>
  );
  return (
    <>
      <h3>Alarm threshold: early warning vs false alarms</h3>
      <p className="cmp-note">
        Event: {a.event}. The alarm opens when the forecast stays below the threshold for {a.k_on} hours in a row. Selection rule: {a.rule}.
        The line shows the result in experiment 1, which was not used for the selection.
      </p>
      <svg viewBox="0 0 320 160" role="img" aria-label="False alarms per week against the share of events warned at least 1 hour early" style={{ maxWidth: 420, width: '100%' }}>
        <line x1="40" y1="130" x2="290" y2="130" stroke="currentColor" opacity=".4" />
        <line x1="40" y1="20" x2="40" y2="130" stroke="currentColor" opacity=".4" />
        <polyline fill="none" stroke="#94a3b8" strokeWidth="1.5" points={pts.map((p) => `${X(p.false_alarms_per_week)},${Y(p.early_ge1h)}`).join(' ')} />
        {mark(a.selected.test, '#16a34a', `forecast, threshold ${f2(a.selected.thr)}`, 0, -1)}
        {mark(a.instant.test, '#dc2626', `current VPD, threshold ${f2(a.instant.thr)}`, -4)}
        <text x="40" y="142" fontSize="9" textAnchor="middle" fill="currentColor">0</text>
        <text x="290" y="142" fontSize="9" textAnchor="middle" fill="currentColor">{f1(xm)}</text>
        <text x="36" y="133" fontSize="9" textAnchor="end" fill="currentColor">0%</text>
        <text x="36" y="23" fontSize="9" textAnchor="end" fill="currentColor">100%</text>
        <text x="165" y="153" fontSize="10" textAnchor="middle" fill="currentColor">false alarms / compartment / week</text>
        <text x="12" y="75" fontSize="10" fill="currentColor" transform="rotate(-90 12 75)" textAnchor="middle">share warned ≥1 h early</text>
      </svg>
      <p className="cmp-note">
        With the forecast ({a.selected.test.events} events): {pc(a.selected.test.caught)}% caught, {pc(a.selected.test.early_ge1h)}% at least 1 hour early, {f1(a.selected.test.false_alarms_per_week)} false alarms per week.
        Without it, using current VPD: {pc(a.instant.test.caught)}% caught, {pc(a.instant.test.early_ge1h)}% at least 1 hour early, {f1(a.instant.test.false_alarms_per_week)} false alarms per week.
        The forecast buys time; the price is more false alarms.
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
  if (!d) return <p className="cmp-note">The model comparison has not been generated yet (docker exec greenhouse_api python eval_models.py).</p>;
  const best = Math.min(...d.rows.map((r) => r.MAE));
  return (
    <section className="cmp" aria-labelledby="cmp-h">
      <h3 id="cmp-h">Model accuracy: VPD forecast {d.horizon_h} hours ahead</h3>
      <p className="cmp-note">
        Lettuce, {d.compartments} compartments, {d.samples} hours. Trained on one experiment, tested on the other. Risk = forecast &lt; {f2(d.threshold)} kPa;{' '}
        {Math.round(d.risk_rate * 100)}% of test hours were at risk. Small figures: 95% confidence interval.
      </p>
      <div className="cmp-scroll">
        <table>
          <thead>
            <tr><th>Model</th><th>MAE (kPa) ↓</th><th>PR-AUC ↑</th><th>Recall ↑</th><th>MCC ↑</th></tr>
          </thead>
          <tbody>
            {d.rows.map((r) => (
              <tr key={r.model} className={r.MAE === best ? 'cmp-best' : ''}>
                <th scope="row">{NAME[r.model] ?? r.model}<span>{NOTE[r.model]}</span></th>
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
          CNN-LSTM − GBM difference (paired bootstrap, 95%): {Object.entries(d.cnn_minus_gbm).map(([k, v]) => (
            `${k === 'PRAUC' ? 'PR-AUC' : k} ${f(v.diff)} [${f(v.ci[0])}; ${f(v.ci[1])}] ${v.ci[0] > 0 || v.ci[1] < 0 ? 'significant' : 'not significant'}`
          )).join(' · ')}
        </p>
      )}
      <p className="cmp-note">
        In another greenhouse (Verdify, mostly orchids, {d.external.samples} hours, not in training): MAE is {f(d.external.model.MAE)} for our model and {f(d.external.persistence.MAE)} for repeating the last reading.
        {d.external.model.MAE < d.external.persistence.MAE ? ' The model beats the baseline there too.' : ' The model does not beat the baseline there: a new greenhouse needs retraining on its own data.'}
      </p>
      <AlarmCurve />
    </section>
  );
}
