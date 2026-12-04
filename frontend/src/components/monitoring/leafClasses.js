// Yaprak sınıflarının kısa adı ve rengi: tüm yaprak grafiklerinde aynı sınıf aynı renkte
export const CLS = {
  healthy: ['Sağlıklı', '#16a34a'],
  downy_mildew: ['Mildiyö', '#2563eb'],
  other_fungal: ['Diğer mantar', '#d97706'],
  bacterial: ['Bakteriyel', '#dc2626'],
  viral: ['Viral', '#7c3aed'],
};
export const clsName = (c) => CLS[c]?.[0] ?? c;
export const clsColor = (c) => CLS[c]?.[1] ?? '#64748b';
export const pct = (v, d = 0) => `%${(v * 100).toFixed(d).replace('.', ',')}`;
