// Seranın (Colorado) bugünkü tarihi, YYYY-MM-DD: günlük özetler Denver saatine göre gruplanır
export const denverToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' });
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
