# Akıllı Sera: Hastalık Riski için Erken Uyarı ve Teşhis Sistemi

[![tests](https://github.com/ardagonca/smart-greenhouse-infra/actions/workflows/tests.yml/badge.svg)](https://github.com/ardagonca/smart-greenhouse-infra/actions/workflows/tests.yml)

Örtü altı marul yetiştiriciliğinde yüksek nem kaynaklı hastalık riskini **belirtiler ortaya çıkmadan** öngörmeyi ve yaprak fotoğrafındaki bulguyla birleştirmeyi amaçlayan bir prototip (TÜBİTAK 1002-A önerisinin yazılım altyapısı).

Kabin ve sensör düğümleri kurulana kadar sistem, ABD Colorado'daki gerçek bir seranın ([Verdify](https://lab.verdify.ai)) kamuya açık saatlik verisiyle çalışır.

## Mimari

```
Verdify saatlik arşiv ─► publisher ─► MQTT (Mosquitto) ─► bridge ─► FastAPI ─► Supabase (PostgreSQL)
(ileride: ESP32 sensör düğümleri)                                     │
                                                                      ├─ VPD tahmini (GBM) + histerezisli alarm
Yaprak fotoğrafı (arayüzden) ─────────────────────────────────────────├─ Görüntü modeli (ConvNeXt-Tiny, ONNX)
                                                                      ├─ Karar düzeyinde birleştirme (öncelik)
                                                                      └─ REST + WebSocket ─► React/Electron arayüz
```

| Servis (Docker) | Görev |
|---|---|
| `greenhouse_mosquitto` | MQTT aracı (yalnız Docker ağı içinde) |
| `greenhouse_publisher` | Verdify arşivini 10 dakikada bir MQTT'ye yayınlar (gerçek sensör yerine geçer) |
| `greenhouse_bridge` | MQTT mesajlarını `POST /api/telemetry` ile API'ye iletir; API veya veritabanı yoksa ölçümü diske (`bridge_spool` birimi) yazar, bağlantı gelince sırayla gönderir |
| `greenhouse_api` | FastAPI: veri, tahmin, alarm, görüntü teşhisi, birleştirme; tahmin modeli 7 günde bir kendini yeniden eğitir |

## Karar mantığı

1. **Tahmin:** Son 24 saatin sıcaklık, nem ve VPD'sinden sonraki 6 saatin ortalama VPD'si tahmin edilir (gradyan artırmalı ağaçlar, GBM).
2. **Alarm (kural tabanlı):** Tahmin **2 ardışık saat** 0,8 kPa'nın altındaysa alarm açılır; tahmin 0,9 kPa'yı geçince kapanır (histerezis, kısa dalgalanmalarda alarm üretmez).
3. **Görüntü:** Yüklenen marul yaprağı fotoğrafı 5 sınıfa ayrılır (sağlıklı, mildiyö, diğer mantar, bakteriyel, viral). Güven 0,7'nin altındaysa "Emin değilim" denir. Sonuç veritabanına yazılır (`leaf_diagnosis`).
4. **Birleştirme:** Alarm açıkken son 24 saatteki güvenilir yaprak sonucunda neme bağlı hastalık olasılığı ≥ 0,5 ise öncelik **yüksek** olur. Alarm kararını görüntü vermez, yalnız önceliği değiştirir.
5. **Mildiyö enfeksiyon koşulu** (`app/ml/infection.py`): BREMCAST'ten uyarlanan kural. Gün doğumundan sonra en az 3 saat yaprak ıslak kalmışsa, bu sürede ortalama sıcaklık ≤ 20 °C ve sonraki 4 saatte ≤ 22 °C ise koşul oluşmuş sayılır (Kushalappa 2001; Wu ve ark. 2002, *Phytopathology* 92:631). Yaprak ıslaklığı sensörü olmadığı için nemin ≥ %90 olduğu saat ıslak kabul edilir. VPD alarmı riskin yaklaştığını, bu kural ise enfeksiyon için gereken koşulun gerçekleştiğini söyler.
6. **Eylem önerisi** (`app/advice.py`): Alarm açıkken Verdify'ın son saatlik ekipman durumuna göre en çok iki öneri verilir (sisleme çalışıyorsa durdur; ısıtma kapalıysa 1 °C artırmanın VPD etkisi, mutlak nem sabit varsayımıyla fiziksel olarak hesaplanır; havalandırma ve fanlar kapalıysa aç). Sistem hiçbir ekipmanı çalıştırmaz.
7. **Alarm geçmişi:** Arka planda 5 dakikada bir alarm durumu kontrol edilir; açılış, kapanış, öncelik ve en düşük tahmin `alarm_events` tablosuna yazılır. Kullanıcı Overview'dan "Gördüm" ile onaylar.

## Çalıştırma

```bash
cp .env.example .env            # Supabase bağlantı adresini girin
docker compose up -d            # API http://localhost:8000
cd frontend && npm install && npm run dev   # Electron penceresi açılır (Docker servislerini de başlatır)
```

Değerlendirme ve simülasyon (API konteyneri içinde):

```bash
docker exec greenhouse_api python eval_models.py          # zamana dayalı model değerlendirmesi -> app/ml/eval_results.json
docker exec greenhouse_api python simulate.py --leaf <foto>  # son 7 günün uçtan uca simülasyonu -> sim.json
python backend/simulate.py --plot backend/sim.json         # grafik (matplotlib gerekir)
docker exec greenhouse_api python simulate.py --demo         # demo için gerçek geçmiş olay -> app/ml/demo_replay.json
docker exec greenhouse_api python winter_eval.py            # kış deneyi -> app/ml/winter_eval.json
docker exec greenhouse_api python alarm_curve.py            # olasılıklı alarm eğrisi -> app/ml/alarm_curve.json
docker exec greenhouse_api python advice_eval.py            # önerilerin gerçek kontrolcüyle karşılaştırması -> app/ml/advice_eval.json
```

**Demo modu:** Arayüzdeki "Demo" düğmesi, 25–27 Ekim 2026'daki gerçek bir düşük VPD olayını (44 saat, model yalnız olaydan önceki veriyle eğitilmiş) saat başına 1,5 saniyede oynatır: tahmin, alarm, o saatteki gerçek ekipman durumuna göre öneri ve öncelik. Alarm açıldıktan 1 saat sonra gerçek bir mildiyö fotoğrafının model sonucu **senaryo** olarak eklenir (ekranda belirtilir; `simulate.py --demo --leaf <foto>`). Kapatınca canlı veriye dönülür.

**Testler:** Her push'ta GitHub Actions (`.github/workflows/tests.yml`) backend öz-testlerini (tahmin matematiği, enfeksiyon kuralı, bridge kuyruğu, publisher, alarm önceliği, lezyon, simülasyon, öneriler) ve arayüz derlemesini çalıştırır.

Görüntü modeli GPU'lu bir ortamda eğitilir: `backend/ml_vision/lettuce_data.py` (veri hazırlığı, kopya gruplama) → `train_lettuce.py` (eğitim + değerlendirme) → `compare_backbones.py` (omurga karşılaştırması).

## Sonuçlar

### VPD tahmini ve alarm (Temmuz–Kasım 2026, 3394 test saati, 5 ardışık blok)

Eğitim her blokta testten önceki veriyle (30 saat boşlukla) yapılır; güven aralıkları 7 günlük blok bootstrap ile.

| Model | MAE (kPa) | PR-AUC | MCC |
|---|---|---|---|
| Persistence (taban) | 0,198 | 0,676 | 0,465 |
| Saatlik klimatoloji (taban) | 0,170 | 0,554 | 0,440 |
| **GBM (canlı sistem)** | 0,122 | 0,897 | 0,748 |
| CNN-LSTM | 0,103 | 0,900 | 0,743 |

- GBM ve CNN-LSTM, iki taban modeli PR-AUC ve MCC'de güven aralıkları örtüşmeden geçer.
- CNN-LSTM'in MAE avantajı eşli bootstrap ile anlamlıdır; PR-AUC ve MCC farkı anlamlı değildir.
- Histerezisli alarm haftalık yanlış alarmı ham kurala göre azaltır (1,25 → 0,35).

### Kış deneyi: ekipman verisi ve son verilere ağırlık (`winter_eval.py`)

Verdify'ın günlük arşivlerinden Nisan–Kasım saatlik geçmişi (ekipman çalışma süreleriyle) birleştirildi. Son 14 gün (12–26 Kasım) **kilitli test**, önceki 14 gün doğrulama; aday yalnız doğrulama MAE'sine göre seçildi.

| Aday | Doğrulama MAE | Test MAE | Test MCC | Alarmlı saatlerde isabet | Yanlış alarm / hafta |
|---|---|---|---|---|---|
| A: yalnız iç iklim (canlı model) | 0,097 | 0,108 | 0,58 | %52 | 1,9 |
| B: + ısıtıcı, sisleme, havalandırma, fan süreleri | 0,088 | 0,106 | 0,59 | %53 | 1,9 |
| C: B + giriş havası sıcaklığı | 0,089 | 0,109 | 0,59 | %54 | 1,9 |
| **C+w: C, son verilere ağırlık (yarılanma 30 gün)** | **0,076** | **0,087** | 0,55 | %50 | 1,9 |

- Seçilen C+w, A'ya göre test MAE'sini 0,022 kPa düşürür (eşli bootstrap, günlük bloklar: [−0,038, −0,010], anlamlı). PR-AUC ve MCC farkı anlamlı değildir.
- **Kış yanlış alarmları değişmedi:** dört adayda da haftada 1,9 yanlış alarm ve aynı erkenlik (14 olayın %79'u yakalandı, medyan 1 saat). Tahmin hatası azalsa da VPD gece eşiğin hemen çevresinde dolaştığı için alarm kararları değişmiyor. Bu sorunun çözümü tahmin modelinde değil alarm kuralındadır (yol haritası madde 3).
- Ekipman süreleri tek başına küçük katkı yapar; asıl iyileşme son verilere ağırlıktan gelir (mevsim değişimine uyum).
- Tablo Kasım 2026'daki eski arşivle üretildi. Verdify Aralık 2026'da giriş havası sütununu kaldırdı; betik artık C adayında onun yerine dış hava sıcaklığını kullanır, yeniden koşulursa sonuçlar bu tabloyla birebir karşılaştırılamaz.
- Canlı model değiştirilmedi: C+w, veritabanında tutulmayan ekipman sütunlarına ihtiyaç duyar.

### Olasılıklı alarm (`alarm_curve.py`, 16–30 Kasım kilitli test)

Alarm, tahminin eşik altında kalma olasılığı p ≥ p_on olduğunda (2 ardışık saat) açılır, p < p_on/2 olunca kapanır. p_on, teste bakmadan doğrulama döneminde seçildi: yanlış alarm sayısı mevcut kuraldan fazla olmayan noktalar arasında en yüksek erken uyarı oranı. Eğri System Health > Model karşılaştırması bölümünde.

| Kural (test) | Yanlış alarm / hafta | Yakalanan olay | En az 1 sa önce uyarılan |
|---|---|---|---|
| Mevcut (tahmin < 0,8, 2 saat) | 2,33 | 9/9 | %67 |
| Olasılıklı, p_on = 0,75 | 1,75 | 8/9 | %56 |

- Yanlış alarm yaklaşık %25 azaldı ama bir olay kaçtı ve erken uyarı payı düştü. Test yalnız 9 olay içerdiği için fark anlamlı değildir; **canlı kural değiştirilmedi.**
- Doğrulama döneminde mevcut kural hiç yanlış alarm üretmediği için eğri orada düzdü; seçim zayıf bir ayrıma dayanıyor. Daha uzun doğrulama verisi biriktikçe yeniden yapılmalıdır.
- Bu test penceresi kış deneyindekinden 4 gün sonra biter; iki tablodaki sayılar doğrudan karşılaştırılamaz.

### Eylem önerileri ve Verdify'ın gerçek kontrolcüsü (`advice_eval.py`)

VPD < 0,8 olan saatlerde (Nisan–Kasım, 1793 saat) önerinin yönünde, sonraki 2 saatte gerçek kontrolcünün de hareket edip etmediğine bakıldı. Taban: aynı ekipman durumunda VPD ≥ 0,8 saatleri.

| Öneri | Saat | Kontrolcü aynı yönde | Taban |
|---|---|---|---|
| Isıtmayı artır | 648 | %28,7 | %4,3 |
| Sislemeyi durdur | 13 | %38,5 | %66,7 |
| Havalandırma/fan aç | 1207 | %22,5 | %36,9 |

- Isıtma önerisi gerçek kontrolcünün davranışıyla tutarlı: nemli saatlerde ısıtmaya geçme olasılığı tabandan yaklaşık 7 kat yüksek.
- Sisleme için örnek çok az (Verdify nemliyken zaten neredeyse hiç sislemiyor). Havalandırma önerisi kontrolcünün davranışıyla **uyuşmuyor** (tabandan düşük): kontrolcü muhtemelen soğuk havada dış havayı almak yerine ısıtmayı tercih ediyor; bu öneri zayıf dayanaklıdır.
- Bu ölçüm yalnız yön uyumudur, önerinin işe yarayıp yaramadığını (nedensellik) göstermez; Verdify kontrolcüsü "doğru cevap" değil, bir referanstır.

### Görüntü modeli (309 özgün fotoğraf grubu, 5 katlı grup bazlı çapraz doğrulama)

| Ölçüt | CNN (ConvNeXt-Tiny) | Renk tabanlı yöntem |
|---|---|---|
| Makro-F1, 5 sınıf | 0,61 [0,54–0,67] | 0,29 [0,24–0,34] |
| Makro-F1, sağlıklı / neme bağlı / viral | 0,83 [0,78–0,88] | – |
| Makro-F1, sağlıklı / hastalıklı | 0,92 [0,89–0,95] | 0,58 [0,53–0,64] |
| Dış test, sağlıklı yaprakta yanlış alarm | 0/30 | 30/30 |

Aynı fotoğrafın kopyaları (döndürme, kırpma, gürültü) tek grupta tutulur, eğitim ve teste birlikte düşmez. Kenarlardaki filigran ve açıklama yazıları modele ipucu olmasın diye görüntülerin ortadaki %70'i kullanılır.

- **Güven kalibrasyonu** (`ml_vision/calibrate.py`): Çapraz doğrulama tahminlerinde beklenen kalibrasyon hatası (ECE) 0,059; sıcaklık ölçekleme T = 1,01 buldu, yani model zaten iyi kalibre ve ölçekleme kazanç sağlamıyor. Güveni ≥ 0,7 olan tahminlerin %87'si doğru; fotoğrafların %21'inde "Emin değilim" denir. 0,7 eşiği korundu.
- **Karar haritası:** Fotoğraf 4×4 karoya bölünür; her karo kapatıldığında modelin güveninin ne kadar düştüğü arayüzde kırmızı katman olarak gösterilir (modelin baktığı orta %70'lik alan üzerinde). 7×7 ızgara CPU'da ~9 sn sürdüğü için 4×4 seçildi; analiz süresi ~0,4 sn'den ~3 sn'ye çıkar.

## Sınırlılıklar

- **Mevsimsel kayma:** Kasım simülasyonlarında alarm neredeyse her gece açıldı; alarmlı saatlerin yalnız %16'sında (19–26 Kasım) ve %25'inde (23–30 Kasım) sonraki 6 saat gerçekten eşiğin altındaydı. Gece ısıtması VPD'yi eşiğin hemen üstünde tuttuğu için yaz-sonbahar verisiyle eğitilen model kışın fazla alarm üretir.
- **Erken uyarı süresi kısa:** Ölçülen VPD'nin eşiğin altına indiği 155 olayda histerezisli alarmın medyan erkenliği 0 saattir; olayların %37'sinde en az 1 saat önce uyarır. Histerezis yanlış alarmı azaltırken erkenliği de azaltır.
- **Görüntü verisi az ve karışık kaynaklı:** Bakteriyel (16 grup) ve diğer mantar (27 grup) sınıfları zayıftır (F1 0,49 ve 0,16). Sağlıklı ve hastalıklı fotoğraflar farklı kaynaklardan geldiği için model kısmen çekim tarzını öğrenmiş olabilir. Solgunluk ve besin eksikliği eğitimde yoktur.
- **Verdify serasında enfeksiyon koşulu hiç oluşmadı:** Nisan–Kasım 2026 arasındaki 223 günde saatlik ortalama nem hiç %90'a ulaşmadı (en yüksek %86,5; günlük en yüksek değerin medyanı %75,2), dolayısıyla mildiyö kuralı hiçbir gün tetiklenmedi. İklimi sıkı kontrol edilen bu serada 0,8 kPa VPD alarmı enfeksiyon koşulundan önce gelen bir ara uyarıdır. Kuralın gerçek tetiklenme davranışı ancak kabin verisiyle (ve tercihen yaprak ıslaklığı sensörüyle) ölçülebilir. Saatlik ortalama, kısa süreli nem tepelerini de düzleştirir.
- **Veri kaynağı orkide serası, kurallar marul için:** Verdify serası, kabin kurulana kadar kullanılan vekil veri kaynağıdır ve Vanda orkide yetiştirir. Bu yüzden şu parçalar orkide serasını yansıtır:
  - ölçülen tüm iklim verisi,
  - Verdify'ın bölge ve sıcaklık hedefleri (arayüzde "Verdify hedefi" olarak geçer),
  - bu veriyle eğitilen 6 saatlik VPD tahmin modeli.

  Şu parçalar ise projenin hedef bitkisi olan marul için seçilmiştir:
  - 0,8 kPa alarm eşiği ve 0,8–1,2 kPa referans aralığı (arayüzde "referans (marul)"),
  - mildiyö kuralı (BREMCAST, *Bremia lactucae*),
  - görüntü modeli.

  Orkide genelde yüksek nemde yetiştirildiğinden düşük VPD o serada olağan bir işletme durumudur. Kasım'daki sık alarmın bir kısmı bu uyumsuzluktan kaynaklanıyor olabilir. Eşikler bilerek orkideye göre değiştirilmedi; kabin verisiyle marulda yeniden ölçülmelidir.
- **Görüntü modeli için orkide verisi yok:** Orkide yaprak hastalığı için açık lisanslı ve yeterli büyüklükte bir veri seti bulunamadı (Aralık 2026 taraması: Kaggle, Zenodo, Mendeley, Roboflow). Bulunan setler birkaç yüz görüntülük, çoğunlukla Phalaenopsis ve nesne tespiti biçiminde. 1.888 görüntülük Phalaenopsis virüs seti (Tsai vd., 2022, Frontiers in Plant Science) ise yayımlanmamış. Bu yüzden yaprak sonucu orkide serasının iklim alarmıyla yalnız yöntem gösterimi olarak birleştirilir.
- **Gerçek kabin verisi henüz yok:** Tüm sonuçlar başka bir seranın verisi ve açık fotoğraf setleriyle elde edildi; kabin kurulduğunda yeniden ölçülmelidir.

## Veri kaynakları ve lisanslar

| Kaynak | Kullanım | Lisans |
|---|---|---|
| Verdify (lab.verdify.ai, graphs.verdify.ai) | Sera iklim verisi, kameralar | Kamuya açık |
| ashishjstar/lettuce-diseases (Kaggle) | Hastalıklı ve sağlıklı marul | Apache 2.0 |
| santoshshaha/lettuce-plant-disease-dataset (Kaggle) | Sağlıklı marul (yalnız özgün görüntüler) | CC0 |
| PlantSeg v3 (Zenodo 14935094) | Marul mildiyösü, mozaik virüsü | CC BY 4.0 |
| rathorhome/lettuce-disease (Kaggle) | Yalnız dış test (hidroponik) | CC0 |

Ham fotoğraflar depoda tutulmaz; indirme ve işleme betikleri `backend/ml_vision/` altındadır.

## Klasör yapısı

```
backend/
  app/            FastAPI (main.py), veritabanı (db.py), Verdify erişimi (public_data.py, scada.py), görüntü (vision.py)
  app/ml/         tahmin modeli (forecast.py), lezyon analizi (lesion.py), eğitilmiş modeller ve sonuç dosyaları
  ingest/         MQTT publisher ve bridge
  ml_vision/      görüntü veri hazırlığı, eğitim ve karşılaştırma betikleri
  eval_models.py  zamana dayalı tahmin değerlendirmesi
  simulate.py     uçtan uca simülasyon
frontend/src/components/
  pages/          Overview, Weather, Analytics, Monitoring, System Health
  overview/ monitoring/ layout/   sayfa bileşenleri
```
