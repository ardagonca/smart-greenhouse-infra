// Yaprak sınıflarının kısa adı ve rengi: tüm yaprak grafiklerinde aynı sınıf aynı renkte
export const CLS = {
  healthy: ['Healthy', '#16a34a'],
  downy_mildew: ['Downy mildew', '#2563eb'],
  other_fungal: ['Other fungal', '#d97706'],
  bacterial: ['Bacterial', '#b91c1c'],
  viral: ['Viral', '#7c3aed'],
};
// Az fotoğraflı sınıflar: sonuç olarak tür adı verilmez (backend vision.WEAK ile aynı)
export const isWeak = (c) => c === 'other_fungal' || c === 'bacterial';
export const resultName = (c) => (isWeak(c) ? 'Moisture-related' : clsName(c));
export const clsName = (c) => CLS[c]?.[0] ?? c;
export const clsColor = (c) => CLS[c]?.[1] ?? '#64748b';
export const pct = (v, d = 0) => `${(v * 100).toFixed(d)}%`;
