# Akıllı Sera: Hastalık Riski için Erken Uyarı ve Teşhis Sistemi

[![tests](https://github.com/ardagonca/smart-greenhouse-infra/actions/workflows/tests.yml/badge.svg)](https://github.com/ardagonca/smart-greenhouse-infra/actions/workflows/tests.yml)

Örtü altı marul yetiştiriciliğinde yüksek nem kaynaklı hastalık riskini **belirtiler ortaya çıkmadan** öngörmeyi ve yaprak fotoğrafındaki bulguyla birleştirmeyi amaçlayan bir prototip (TÜBİTAK 1002-A önerisinin yazılım altyapısı).

Sistem, gerçek bir marul serasının **2022 kaydını** oynatır (3. Otonom Sera Yarışması, Wageningen Üniversitesi, Bleiswijk, Hollanda; 6 bölme × 2 deney, 5 dakikalık ölçüm). Günün saati gerçek saatle birlikte ilerler; arayüzdeki tüm tarihler kaydın kendi tarihleridir ve takvimden yalnız verisi olan günler (3 Şubat – 17 Mart 2022) seçilebilir. Canlı veri akışı yoktur.

## Mimari

```
Marul serası kaydı (app/ml/lettuce_*.csv.gz) ──────────────────────► FastAPI ─► Supabase (yaprak sonuçları, profil)
                                                                      │
                                                                      ├─ VPD tahmini (CNN-LSTM) + histerezisli alarm
Yaprak fotoğrafı (arayüzden) ─────────────────────────────────────────├─ Görüntü modeli (ConvNeXt-Tiny, ONNX)
                                                                      ├─ Karar düzeyinde birleştirme (öncelik)
                                                                      └─ REST + WebSocket ─► React/Electron arayüz

Verdify saatlik arşiv ─► publisher ─► MQTT ─► bridge ─► FastAPI ─► Supabase (yalnız arşivlenir, ekranda gösterilmez)
(gerçek sensör düğümleri bağlanırsa aynı hattı kullanabilir)
```

| Servis (Docker) | Görev |
|---|---|
| `greenhouse_mosquitto` | MQTT aracı (yalnız Docker ağı içinde) |
| `greenhouse_publisher` | Verdify arşivini 10 dakikada bir MQTT'ye yayınlar (sensör hattının denenmesi için; ekrana yansımaz) |
| `greenhouse_bridge` | MQTT mesajlarını `POST /api/telemetry` ile API'ye iletir; API veya veritabanı yoksa ölçümü diske (`bridge_spool` birimi) yazar, bağlantı gelince sırayla gönderir |
| `greenhouse_api` | FastAPI: veri, tahmin, alarm, görüntü teşhisi, birleştirme |

## Karar mantığı

1. **Tahmin:** Son 24 saatin sıcaklık, nem ve VPD'sinden sonraki 6 saatin ortalama VPD'si tahmin edilir (CNN-LSTM, 3 modelin ortalaması; ONNX ile çalışır). "Forecast check" ekranı (Monitoring → Historical data) her saatin 6 saat önceki tahminini ölçülen değerle yan yana gösterir.
2. **Alarm (kural tabanlı):** Tahmin **2 ardışık saat** 0,40 kPa'nın altındaysa alarm açılır; tahmin 0,50 kPa'yı geçince kapanır (histerezis, kısa dalgalanmalarda alarm üretmez).
3. **Görüntü:** Yüklenen marul yaprağı fotoğrafı 5 sınıfa ayrılır (sağlıklı, mildiyö, diğer mantar, bakteriyel, viral). Güven 0,7'nin altındaysa "Not sure" denir. Az fotoğraflı iki sınıfta (diğer mantar, bakteriyel) tür adı verilmez, sonuç "Moisture-related disease, type unclear" olarak gösterilir; nem alarmına etkisi değişmez. Sonuç veritabanına yazılır (`leaf_diagnosis`).
4. **Birleştirme:** Alarm açıkken son 24 saatteki güvenilir yaprak sonucunda neme bağlı hastalık olasılığı ≥ 0,5 ise öncelik **yüksek** olur. Alarm kararını görüntü vermez, yalnız önceliği değiştirir.
5. **Mildiyö enfeksiyon koşulu** (`app/ml/infection.py`): BREMCAST'ten uyarlanan kural. Gün doğumundan sonra en az 3 saat yaprak ıslak kalmışsa, bu sürede ortalama sıcaklık ≤ 20 °C ve sonraki 4 saatte ≤ 22 °C ise koşul oluşmuş sayılır (Kushalappa 2001; Wu ve ark. 2002, *Phytopathology* 92:631). Yaprak ıslaklığı sensörü olmadığı için nemin ≥ %90 olduğu saat ıslak kabul edilir. VPD alarmı riskin yaklaştığını, bu kural ise enfeksiyon için gereken koşulun gerçekleştiğini söyler.
6. **Eylem önerisi** (`app/advice.py`): Alarm açıkken son saatteki ekipman durumuna göre en çok iki öneri verilir (ısıtma kapalıysa 1 °C artırmanın VPD etkisi, mutlak nem sabit varsayımıyla fiziksel olarak hesaplanır; pencereler kapalıysa arala; enerji perdesi kapalıysa arala). Sistem hiçbir ekipmanı çalıştırmaz.
7. **Alarm geçmişi:** Kayıt oynatılırken geçmiş, kaydın son 14 gününden hesaplanır ve veritabanına yazılmaz (gerçek alarm değildir); "Seen" onayı API yeniden başlayınca silinir. Canlı kaynak bağlandığında açılış, kapanış ve öncelik `alarm_events` tablosuna yazılır.
8. **Bildirim** (`app/notify.py`, isteğe bağlı): Alarm açılınca ve önceliği yükselince Telegram'a bir kez mesaj gider (5 dakikada bir bakılır, gönderilemezse yeniden denenir). Kayıt oynatılırken mesajda "PAST RECORDING, not a real alarm" yazar.

## Çalıştırma

```bash
cp .env.example .env            # Supabase bağlantı adresini girin
docker compose up -d            # API http://localhost:8000
cd frontend && npm install && npm run dev   # Electron penceresi açılır (Docker servislerini de başlatır)
```

**Bildirim (isteğe bağlı):**

1. Telegram'da `@BotFather`'a `/newbot` yazın, verdiği anahtarı `.env` dosyasında `TELEGRAM_BOT_TOKEN` olarak girin.
2. Yeni bota herhangi bir mesaj yazın.
3. `docker compose up -d fastapi`, ardından `docker exec greenhouse_api python -m app.notify` çalıştırın; gösterdiği sayıyı `TELEGRAM_CHAT_ID` olarak girin.
4. Aynı iki komutu yeniden çalıştırın: telefona deneme mesajı gelir.

Değerlendirme ve simülasyon (API konteyneri içinde):

```bash
docker exec greenhouse_api python -m app.ml.forecast       # tahmin modelini yeniden eğitir -> app/ml/forecast_cnn.onnx
docker exec greenhouse_api python eval_models.py          # deney dışarıda bırakarak değerlendirme + Verdify -> app/ml/eval_results.json
docker exec greenhouse_api python alarm_curve.py          # alarm eşiği seçimi -> app/ml/alarm_curve.json
docker exec greenhouse_api python -m app.ml.infection     # mildiyö kuralının 12 bölmedeki özeti
docker exec greenhouse_api python simulate.py --leaf <foto>  # kayıttaki en uzun nemli dönemin uçtan uca simülasyonu -> sim.json
python backend/simulate.py --plot backend/sim.json         # grafik (matplotlib gerekir)
python backend/lettuce_data.py                             # marul kaydını 4TU.ResearchData'dan yeniden üretir (openpyxl gerekir)
```

**Testler:** Her push'ta GitHub Actions (`.github/workflows/tests.yml`) backend öz-testlerini (tahmin matematiği, enfeksiyon kuralı, bridge kuyruğu, publisher, alarm önceliği, lezyon, marul kaydı, alarm eşiği, simülasyon, öneriler) ve arayüz derlemesini çalıştırır.

Görüntü modeli GPU'lu bir ortamda eğitilir: `backend/ml_vision/lettuce_data.py` (veri hazırlığı, kopya gruplama) → `train_lettuce.py` (eğitim + değerlendirme) → `compare_backbones.py` (omurga karşılaştırması).

## Sonuçlar

### VPD tahmini (marul, 12 bölme, 11.520 test saati)

1. deney (Şubat–Mart 2022) ile eğitilip 2. deneyde (Mayıs–Haziran 2022), sonra tersi yönde sınandı. Güven aralıkları deney-hafta blok bootstrap ile (aynı haftanın bölmeleri tek blok).

| Model | MAE (kPa) | PR-AUC | MCC |
|---|---|---|---|
| Persistence (taban) | 0,222 [0,195–0,248] | 0,499 | 0,387 |
| Saatlik klimatoloji (taban) | 0,227 [0,211–0,243] | 0,383 | 0,129 |
| GBM | 0,149 [0,143–0,156] | 0,600 | 0,426 |
| **CNN-LSTM (sistemde kullanılan)** | 0,126 [0,122–0,131] | 0,719 | 0,559 |

- CNN-LSTM, GBM'den üç ölçüde de anlamlı olarak daha iyidir (eşli bootstrap; MAE farkı −0,023 [−0,027; −0,019]). PR-AUC ve MCC, 0,40 kPa eşiğine göredir.
- **Başka serada sınama:** Yalnız marulla eğitilen model, hiç görmediği Verdify serasında (Colorado, 11.231 saat) persistence'ı geçer: MAE 0,191'e karşı 0,222. Hata marul serasındakinin yaklaşık 1,5 katıdır; başka bir serada kullanılacaksa o seranın verisiyle yeniden eğitilmelidir.
- Arayüzde oynatılan 1. deney, sistemdeki modelin eğitiminde yoktur (yalnız 2. deneyle eğitildi).

### Alarm eşiği (`alarm_curve.py`)

Olay: en az 3 ardışık saat nem ≥ %90. Seçim kuralı: 2. deneyde olayların en az %90'ını yakalayan en küçük eşik. Eski 0,8 kPa eşiği marulda kullanılamaz: alarm zamanın yaklaşık %70'inde açık kalır.

| Kural | Deney | Yakalanan | En az 1 sa önce | Yanlış alarm / bölme / hafta | Alarmın açık kaldığı süre |
|---|---|---|---|---|---|
| **CNN-LSTM tahmini < 0,40 kPa** | 2 (seçim, 43 olay) | %95 | %81 | 3,0 | %20 |
| | 1 (40 olay) | %98 | %65 | 4,6 | %24 |
| GBM tahmini < 0,45 kPa (önceki) | 2 (seçim) | %91 | %77 | 4,3 | %23 |
| | 1 | %100 | %80 | 5,8 | %35 |
| Anlık VPD < 0,20 kPa, tahminsiz | 2 (seçim) | %98 | %5 | 0,6 | %6 |
| | 1 | %100 | %3 | 0,5 | %6 |

- Tahminin tek kazancı **erkenliktir**, bedeli 5–9 kat yanlış alarmdır: alarm çoğu gece açılır.
- CNN-LSTM'e geçiş, aynı seçim kuralıyla yanlış alarmı seçim deneyinde %30, 1. deneyde %22 azalttı. Karşılığında 1. deneyde 40 olaydan biri kaçtı ve erken uyarı payı %80'den %65'e düştü.
- Seçim kuralı, iki deneyin eşik tabloları keşif amacıyla görüldükten sonra yazıldı; 1. deney bu yüzden tam anlamıyla kilitli test sayılmaz.

### Mildiyö kuralı marul kaydında (`app/ml/infection.py`)

12 bölmenin 11'inde enfeksiyon koşulu hiç oluşmadı; 2. deneyde bir bölmede (cva) 41 günün 7'sinde oluştu. Saatlik ortalama yerine saatin en yüksek 5 dakikalık nemi kullanılırsa bu sayı 17 güne çıkar, yani sonuç ölçüm sıklığına duyarlıdır. Kayıtta mildiyö gözlemi olmadığı için kuralın doğruluğu ölçülemedi; canlı kural değiştirilmedi.

### Görüntü modeli (309 özgün fotoğraf grubu, 5 katlı grup bazlı çapraz doğrulama)

| Ölçüt | CNN (ConvNeXt-Tiny) | Renk tabanlı yöntem |
|---|---|---|
| Makro-F1, 5 sınıf | 0,68 [0,60–0,74] | 0,29 [0,24–0,34] |
| Makro-F1, sağlıklı / neme bağlı / viral | 0,85 [0,80–0,89] | – |
| Makro-F1, sağlıklı / hastalıklı | 0,94 [0,91–0,96] | 0,58 [0,53–0,64] |
| Dış test, sağlıklı yaprakta yanlış alarm | 0/30 | 30/30 |

Eğitime PlantSeg'deki diğer bitkilerin aynı tür hastalık fotoğrafları da katılır (2.486 adet; mildiyö, külleme/Septoria, bakteri lekesi, virüs). Ölçüm yalnız marul fotoğraflarıyla yapılır, marul fotoğrafının kopyası olanlar atılır. 3 tekrarlı karşılaştırmada makro-F1 0,65'ten 0,70'e çıktı (farkın %95 aralığı 0,02–0,09); denenen üç yöntemden en iyisi seçildiği için kazanç bir miktar iyimser olabilir. Bedeli: eğitimde olmayan solgunluk fotoğraflarında "sağlıklı değil" deme oranı %67'den %38'e, potasyum eksikliğinde %90'dan %82'ye, azot eksikliğinde %87'den %67'ye indi.

**Denendi, alınmadı: 6. sınıf (besin eksikliği/solgunluk).** Bu gerilemeyi gidermek için hidroponik marul karelerinden kesilen 1.155 besin eksikliği ve 625 sağlıklı bitki görüntüsü (ayberkgezer, MIT) eğitime eklendi; iki tarif 3 tekrar × 5 katla karşılaştırıldı. Dış testte "sağlıklı değil" deme oranı solgunlukta %41,6'dan %42,5'e, potasyum eksikliğinde %82,3'ten %87,2'ye, azot eksikliğinde %74,2'den %76,0'ya çıktı. Ortalama artış 2,5 puandır (%95 aralığı 0,02–5,3); önceden yazılan "aralık sıfırın üstünde olmalı" şartı kıl payı sağlandı, ancak alt sınır bootstrap tohumuna göre sıfırın altına inebiliyor ve 15 eğitim çiftinin yalnız 9'unda artış var. 5 sınıf makro-F1 0,707'den 0,698'e indi, 30 sağlıklı yaprakta ortalama yanlış alarm 0,67'den 0,13'e düştü. Solgunluk düzelmediği ve kazanç kararsız olduğu için 5 sınıflı model korundu.

Aynı fotoğrafın kopyaları (döndürme, kırpma, gürültü) tek grupta tutulur, eğitim ve teste birlikte düşmez. Kenarlardaki filigran ve açıklama yazıları modele ipucu olmasın diye görüntülerin ortadaki %70'i kullanılır.

- **Güven kalibrasyonu** (`ml_vision/calibrate.py`): Çapraz doğrulama tahminlerinde beklenen kalibrasyon hatası (ECE) 0,029; sıcaklık ölçekleme T = 0,95 buldu, yani model zaten iyi kalibre ve ölçekleme kazanç sağlamıyor. Güveni ≥ 0,7 olan tahminlerin %89'u doğru; fotoğrafların %24'ünde "Not sure" denir. 0,7 eşiği korundu.
- **Karar haritası:** Fotoğraf 4×4 karoya bölünür; her karo kapatıldığında modelin güveninin ne kadar düştüğü arayüzde kırmızı katman olarak gösterilir (modelin baktığı orta %70'lik alan üzerinde). 7×7 ızgara CPU'da ~9 sn sürdüğü için 4×4 seçildi; analiz süresi ~0,4 sn'den ~3 sn'ye çıkar.

## Sınırlılıklar

- **Yanlış alarm çok:** Seçilen eşikte bölme başına haftada 3–5 yanlış alarm vardır (yukarıdaki tablo).
- **Alarm nemi öngörür, hastalığı değil:** Kayıtta mildiyö gözlemi yok. Hasatta görülen Botrytis ile nemli saat sayısı arasında açık bir ilişki de bulunamadı (12 bölme; en çok Botrytis, yalnız 15 nemli saati olan bölmede). 2. deneyde Botrytis sütununun çoğu boştur; boşluğun "yok" mu "bakılmadı" mı olduğu belirsizdir.
- **Lamba durumu kullanılamadı:** Kayıttaki lamba sütunu, ışık ölçümü sıfırken de %100 yazdığı için alınmadı. Isıtma durumu boru sıcaklığından çıkarılır.
- **Görüntü verisi az ve karışık kaynaklı:** Bakteriyel (16 grup) ve diğer mantar (27 grup) sınıfları zayıftır (F1 0,59 ve 0,33). Sağlıklı ve hastalıklı fotoğraflar farklı kaynaklardan geldiği için model kısmen çekim tarzını öğrenmiş olabilir. Solgunluk ve besin eksikliği eğitimde yoktur.
- **Kendi ölçümümüz yok:** Tüm sonuçlar Hollanda'daki bir seranın kaydı ve açık fotoğraf setleriyle elde edildi; başka bir serada, örneğin Türkiye koşullarında doğrulanmadı.

## Veri kaynakları ve lisanslar

| Kaynak | Kullanım | Lisans |
|---|---|---|
| [3rd Autonomous Greenhouse Challenge](https://doi.org/10.4121/21960932.v1) (4TU.ResearchData, Wageningen) | Marul serası iklimi, dış hava, hasat ölçümleri | CC BY 4.0 |
| Verdify (lab.verdify.ai) | Yalnız başka serada sınama ve sensör hattının denenmesi | Kamuya açık |
| ashishjstar/lettuce-diseases (Kaggle) | Hastalıklı ve sağlıklı marul | Apache 2.0 |
| santoshshaha/lettuce-plant-disease-dataset (Kaggle) | Sağlıklı marul (yalnız özgün görüntüler) | CC0 |
| PlantSeg v3 (Zenodo 14935094) | Marul mildiyösü, mozaik virüsü; diğer bitkilerin aynı tür hastalıkları (yalnız eğitim) | CC BY 4.0 |
| rathorhome/lettuce-disease (Kaggle) | Yalnız dış test (hidroponik) | CC0 |

Ham fotoğraflar depoda tutulmaz; indirme ve işleme betikleri `backend/ml_vision/` altındadır.

## Klasör yapısı

```
backend/
  app/            FastAPI (main.py), veritabanı (db.py), marul kaydı (lettuce.py), Verdify arşivi (public_data.py), görüntü (vision.py)
  app/ml/         tahmin modeli (forecast.py, eğitim: cnn_lstm.py), lezyon analizi (lesion.py), eğitilmiş modeller ve sonuç dosyaları
  ingest/         MQTT publisher ve bridge
  ml_vision/      görüntü veri hazırlığı, eğitim ve karşılaştırma betikleri
  lettuce_data.py marul kaydını indirip hazırlar
  eval_models.py  tahmin değerlendirmesi (deney dışarıda bırakarak)
  alarm_curve.py  alarm eşiği seçimi
  simulate.py     uçtan uca simülasyon
frontend/src/components/
  pages/          Overview, Weather, Analytics, Monitoring, System Health
  overview/ monitoring/ layout/   sayfa bileşenleri
```
