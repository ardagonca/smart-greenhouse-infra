import { API } from '../../api';
import React, { useState, useEffect } from 'react';
import './LeafCheck.css';

const pct = (p) => `%${(p * 100).toFixed(1).replace('.', ',')}`;

export default function LeafCheck() {
  const [prev, setPrev] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [r, setR] = useState(null);

  // Önizleme nesne adresi bellekte kalmasın
  useEffect(() => () => prev && URL.revokeObjectURL(prev), [prev]);

  const pick = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = ''; // aynı dosya yeniden seçilince de onChange tetiklensin
    setPrev(URL.createObjectURL(file)); setR(null); setErr(null); setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`${API}/api/vision/inspect-leaf`, { method: 'POST', body: fd });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j || j.status !== 'success') throw new Error(j?.message || `HTTP ${res.status}`);
      setR(j);
    } catch (x) {
      setErr(x instanceof TypeError ? 'Sunucuya ulaşılamadı. Bağlantıyı kontrol edip tekrar deneyin.' : `Görüntü analiz edilemedi: ${x.message}`);
    } finally { setBusy(false); }
  };

  return (
    <section className="lc" aria-labelledby="lc-h">
      <div className="mn-card-head">
        <h3 id="lc-h">Yaprak kontrolü</h3>
        <span className="mn-meta">mildiyö · mantar · bakteriyel · viral</span>
      </div>
      <div className="lc-row">
        <label className={`lc-drop${busy ? ' busy' : ''}`}>
          <input type="file" accept="image/*" onChange={pick} disabled={busy} />
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>
          <b>{busy ? 'Analiz ediliyor…' : prev ? 'Başka fotoğraf seç' : 'Marul yaprağı fotoğrafı seç'}</b>
          <span>JPG veya PNG, en çok 5 MB</span>
        </label>
        {prev && <img className="lc-prev" src={prev} alt="Seçilen yaprak önizlemesi" />}
      </div>
      <div className="lc-out" aria-live="polite">
        {err && <p className="lc-err">{err}</p>}
        {r && (
          <>
            <div>
              <span className="lc-diag" style={{ color: r.color }}>{r.diagnosis}</span>
              {r.confidence != null && <> · Güven {pct(r.confidence)}</>}
              {r.confident === false && <span className="lc-unsure">Emin değilim</span>}
            </div>
            {r.top3?.length > 0 && (
              <ul className="lc-top">
                {r.top3.map((t) => (
                  <li key={t.class}>
                    <span>{t.label}</span>
                    <span className="lc-bar" aria-hidden="true"><i style={{ width: `${t.prob * 100}%` }} /></span>
                    <b>{pct(t.prob)}</b>
                  </li>
                ))}
              </ul>
            )}
            {r.occlusion && prev && (
              <figure className="lc-occ">
                <div className="lc-occ-box">
                  <img src={prev} alt="" />
                  <div className="lc-occ-grid" style={{ inset: `${((1 - r.occlusion.crop) / 2) * 100}%`, gridTemplateColumns: `repeat(${r.occlusion.grid.length}, 1fr)` }}>
                    {r.occlusion.grid.flat().map((v, i) => <i key={i} style={{ background: `rgba(239,68,68,${(v * 0.6).toFixed(2)})` }} />)}
                  </div>
                </div>
                <figcaption className="lc-note" title="Bölge kapatıldığında modelin güveni ne kadar düşüyorsa o kadar kırmızı">Kırmızı: kararı en çok etkileyen bölgeler</figcaption>
              </figure>
            )}
            <p>{r.recommendation}</p>
            {r.note && <p className="lc-note">{r.note}</p>}
            {r.macro_f1 && <p className="lc-note" title="%95 güven aralığı, 5 katlı çapraz doğrulama">Makro-F1 {r.macro_f1.value.toFixed(2).replace('.', ',')} ({r.macro_f1.ci.map((v) => v.toFixed(2).replace('.', ',')).join('–')})</p>}
          </>
        )}
      </div>
      <p className="lc-warn" title="309 özgün görüntü grubuyla eğitildi; mantar ve bakteri sınıflarında zayıf">Kesin tanı yerine geçmez.</p>
    </section>
  );
}
