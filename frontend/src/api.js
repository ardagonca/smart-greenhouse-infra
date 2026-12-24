export const SERA_TZ = 'Europe/Amsterdam';
export const VPD_ALARM = 0.4; // kPa: backend app/ml/forecast.py THR ile aynı; altı çok nemli
// Kaydın zamanı (sera saati): "17 Şub 2022 14:40"
export const recordedText = (iso, time = true) => (iso ? new Date(`${iso.slice(0, 16)}Z`).toLocaleString('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', ...(time && { hour: '2-digit', minute: '2-digit' }) }) : '');
const utc = (iso) => new Date(`${iso.slice(0, 10)}T${iso.slice(11, 16) || '00:00'}Z`);
export const shortDay = (iso) => utc(iso).toLocaleDateString('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'short' }); // "17 Şub"
// Ekrandaki verinin gerçek aralığı: "11 – 18 Şub 2022"; time: saatleriyle
export const periodText = (first, last, time) => (first && last ? new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', ...(time && { hour: '2-digit', minute: '2-digit' }) }).formatRange(utc(first), utc(last)) : '');
export const MAX_D = 43; // dikimden hasada gün: backend app/lettuce.py MAX_D ile aynı
export const API = import.meta.env.VITE_API_URL || 'http://localhost:8000';
export const WS = API.replace(/^http/, 'ws');

// Aynı adrese aynı anda giden istekleri birleştirir (ör. iki kart aynı trend verisini ister); sonuç 30 sn tekrar kullanılır
const _shared = new Map();
export function sharedJson(url, ttl = 30000) {
  // ttl: aynı sonuç bu kadar ms tekrar kullanılır
  const hit = _shared.get(url);
  if (hit && Date.now() - hit.t < ttl) return hit.p;
  const p = fetch(url).then((r) => r.json());
  p.catch(() => _shared.delete(url)); // hata önbellekte kalmasın
  _shared.set(url, { p, t: Date.now() });
  return p;
}
sharedJson.clear = () => _shared.clear(); // veri değişince (ör. alarm onayı) önbelleği boşalt
