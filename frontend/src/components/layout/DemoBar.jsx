import React, { useState, useEffect } from 'react';

const SAAT_MS = 1500; // 1 gerçek saat = 1,5 sn
const gun = (t) => new Date(t).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Denver' });

// Demo kapalıyken yalnız düğme; açıkken afiş + oynat/duraklat + ilerleme. i: App'in tuttuğu satır sırası.
export default function DemoBar({ rows, on, onToggle, i, setI }) {
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (!on || !playing || !rows) return;
    const id = setInterval(() => setI(k => (k + 1 < rows.length ? k + 1 : k)), SAAT_MS);
    return () => clearInterval(id);
  }, [on, playing, rows, setI]);

  const btn = { border: '1px solid #cbd5e1', background: 'white', borderRadius: '8px', padding: '4px 12px', fontWeight: 600, cursor: 'pointer' };
  if (!on) return <div><button style={btn} onClick={() => { setI(0); setPlaying(true); onToggle(); }}>Demo</button></div>;
  const done = rows && i >= rows.length - 1;
  return (
    <div style={{ background: '#eff6ff', color: '#1e40af', border: '1px solid #bfdbfe', borderRadius: '12px', padding: '8px 16px', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
      <b>{rows ? `DEMO — ${gun(rows[0].time)} – ${gun(rows[rows.length - 1].time)} gerçek veri tekrarı` : 'DEMO — yükleniyor…'}</b>
      {rows && <>
        <button style={btn} onClick={() => (done ? (setI(0), setPlaying(true)) : setPlaying(p => !p))}>{done ? 'Baştan' : playing ? 'Duraklat' : 'Oynat'}</button>
        <progress value={i} max={rows.length - 1} style={{ flex: 1, minWidth: '120px' }} />
        <span>{i + 1}/{rows.length} saat</span>
      </>}
      <button style={btn} onClick={onToggle}>Demoyu kapat</button>
      {rows?.[i]?.leaf && <span style={{ flexBasis: '100%' }}>Senaryo: alarm açıldıktan 1 saat sonra yüklenen yaprak fotoğrafı (gerçek model sonucu) → {rows[i].leaf.diagnosis} (güven %{Math.round(rows[i].leaf.confidence * 100)})</span>}
    </div>
  );
}
