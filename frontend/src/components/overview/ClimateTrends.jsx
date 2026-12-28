import { API, sharedJson } from '../../api';
import React, { useState, useEffect } from 'react';
import { ScatterChart, Scatter, XAxis, YAxis, ZAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';

// Baloncuk rengi sıcaklığa göre: serin sarı -> sıcak turuncu
const tone = (t, lo, hi) => {
  const k = hi > lo ? (t - lo) / (hi - lo) : 0.5;
  return `hsl(${46 - k * 24} 95% ${62 - k * 8}%)`;
};
function Tip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return <div className="ov-tip"><b>{d.time}</b>{d.temperature} °C · humidity {d.humidity ?? '--'}%</div>;
}

export default React.memo(ClimateTrends);
function ClimateTrends({ selectedDate }) {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    if (!selectedDate) return;
    const load = () => sharedJson(`${API}/api/trends/date?date=${selectedDate}`)
      .then(json => {
        if (json && json.data) {
          const convertedData = json.data.map(d => ({
            ...d,
            temperature: d.temperature !== null ? Number(((d.temperature - 32) * 5/9).toFixed(1)) : null
          }));
          setData(convertedData);
        } else {
          setData([]);
        }
        setLoading(false);
      })
      .catch(err => {
        console.error("Error fetching trends:", err);
        setData([]);
        setLoading(false);
      });
    load();
    const id = setInterval(load, 600000);
    return () => clearInterval(id);
  }, [selectedDate]);

  const pts = data.filter(d => d.temperature != null).map(d => {
    const [h, m] = String(d.time).split(':').map(Number);
    return { ...d, h: h + (m || 0) / 60 };
  });
  const temps = pts.map(p => p.temperature);
  const lo = Math.min(...temps), hi = Math.max(...temps);
  const avg = temps.length ? temps.reduce((a, b) => a + b, 0) / temps.length : null;
  const f1 = (v) => v.toLocaleString('en-GB', { maximumFractionDigits: 1 });

  return (
    <div className="panel ov-card">
      <div className="ov-head">
        <div>
          <h3>Daily climate</h3>
          <p className="ov-sub">Hourly temperature · bubble size is humidity</p>
        </div>
      </div>
      {loading ? <div className="ov-empty">Loading trends…</div> : !pts.length ? <div className="ov-empty">No hourly records for this date.</div> : (
        <>
          <div className="ov-big">
            <b>{f1(avg)}</b><small>°C avg</small>
            <span className="ov-delta">{f1(lo)} – {f1(hi)} °C</span>
          </div>
          <div className="ov-bubbles" role="img" aria-label={`Hourly temperature, between ${f1(lo)} and ${f1(hi)} °C`}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <ScatterChart margin={{ top: 10, right: 12, left: 12, bottom: 0 }}>
                <XAxis type="number" dataKey="h" domain={[0, 24]} ticks={[0, 6, 12, 18]} tickFormatter={(h) => `${String(h % 24).padStart(2, '0')}:00`} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#94a3b8' }} />
                <YAxis type="number" dataKey="temperature" hide domain={['dataMin - 1', 'dataMax + 1']} />
                <ZAxis type="number" dataKey="humidity" range={[40, 520]} />
                <Tooltip content={<Tip />} cursor={false} />
                <Scatter data={pts} isAnimationActive={false}>
                  {pts.map((p, i) => <Cell key={i} fill={tone(p.temperature, lo, hi)} fillOpacity={0.85} />)}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </div>
  );
}
