import React from 'react';
import './MonitoringCharts.css';
import { ResponsiveContainer, ComposedChart, Area, Line, YAxis } from 'recharts';

// Monitoring kartları için küçük görsel öğeler (yazı yerine grafik)

// Mini trend: area (ana seri) + isteğe bağlı kesikli hedef/ikinci çizgi
export function Spark({ data, k, color, k2, color2, gid, active = true }) {
  if (!active) return null;
  if (!data?.some(d => d[k] != null)) return <div className="mv-spark mv-empty">no data</div>;
  return (
    <div className="mv-spark" role="img" aria-label={`${({ vpd: 'VPD', temp: 'Temperature', dew: 'Dew point', solar: 'Solar radiation' })[k] || 'Reading'} trend`}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} accessibilityLayer={false} margin={{ top: 4, right: 2, bottom: 2, left: 2 }}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={color} stopOpacity={0.14} />
              <stop offset="95%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <YAxis hide domain={['dataMin - 1', 'dataMax + 1']} />
          <Area type="monotone" dataKey={k} stroke={color} strokeWidth={2.2} fill={`url(#${gid})`} dot={false} connectNulls isAnimationActive={false} />
          {k2 && <Line type="monotone" dataKey={k2} stroke={color2} strokeWidth={1.6} strokeDasharray="4 4" dot={false} connectNulls isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
