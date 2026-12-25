# Yol Haritası

> **24 Aralık 2026:** Sistem tamamen marul verisine geçirildi (Wageningen, 2022 kaydı). Aşağıdaki 1–4 ve 9. maddelerin sonuçları eski Verdify verisiyle alınmıştı; `winter_eval.py`, `advice_eval.py` ve demo modu kaldırıldı, `orkide-son` etiketinde duruyor. Güncel sonuçlar README'de.

Kapsam: donanım yok. Veri kaynağı Verdify'ın kamuya açık sera verisi (saatlik arşiv, iklim, dış hava, ekipman durumu). Görüntü tarafı arayüzden yüklenen yaprak fotoğraflarıyla devam eder.

Kapsam dışı: sensör/kamera donanımı, dil modelleri, Kafka, ekipmanı gerçekten çalıştıran kontrol.

Sıra: **1 → 2 → 3 → 6 → 4 → 9 → 10**. Zaman kısıtlıysa en az 1, 2, 6 ve 9 yapılmalı.

---

## Aşama 1: Bilimsel temel (öncelik: en yüksek)

Mevcut ölçülmüş zayıflıklar: kışın alarmların yalnız %16'sı doğru, medyan erken uyarı süresi 0 saat, VPD ile hastalık arasındaki bağ doğrudan kurulmamış.

### 1. Hastalık risk endeksi — ✅ yapıldı (`app/ml/infection.py`)
- Sonuç: Verdify'da 223 günün hiçbirinde koşul oluşmadı (nem hiç %90'a ulaşmadı). Ayrıntı README'nin sınırlılıklar bölümünde.
- Verdify'ın saatlik iç sıcaklık ve nem verisinden: nemin %90 üstünde kaldığı ardışık saatler ve çiy noktası farkı (hava sıcaklığı − çiy noktası) küçük olan saatler.
- Bunlardan, literatürdeki mildiyö risk modellerine dayanan bir günlük enfeksiyon riski endeksi hesaplanır.
- Eşik değerleri kaynaktan doğrulanıp README'de kaynakça ile verilir.
- **Bitti sayılır:** endeks API'de ve Overview'da görünür; hesaplama birim testiyle doğrulanmış.

### 2. Kış kaymasının giderilmesi — ✅ deney yapıldı (`winter_eval.py`), canlı modele alınmadı
- Sonuç: son verilere ağırlık MAE'yi anlamlı düşürdü (0,108 → 0,087), ama yanlış alarm sayısı ve erkenlik değişmedi. Ayrıntı README'de. Yanlış alarmlar için asıl kaldıraç madde 3.
- Modele Verdify'da bulunan ek girdiler eklenir: dış sıcaklık ve nem, güneş ışınımı, ısıtıcı çalışma süresi. Geçmiş verisi yeterince geriye gitmeyen girdi kullanılmaz.
- Son 2 hafta en başta **kilitli test** olarak ayrılır; tüm seçimler ondan önceki veriyle yapılır.
- **Bitti sayılır:** kilitli testte eski ve yeni model aynı tabloda; alarm doğruluğu ve haftalık yanlış alarm sayısı raporlanmış.

### 3. Olasılıklı alarm ve ödünleşim eğrisi — ✅ deney yapıldı (`alarm_curve.py`), canlı kural değiştirilmedi
- Sonuç: yanlış alarm %25 azaldı, bir olay kaçtı; 9 olaylık testte fark anlamlı değil. Ayrıntı README'de.
- Model "sonraki 6 saatte VPD 0,8 kPa altına düşer mi" olasılığını verir.
- Farklı uyarı eşiklerinde erken uyarı süresi ile haftalık yanlış alarm sayısı arasındaki ilişkiyi gösteren bir eğri çizilir. Kullanılan eşik doğrulama verisinde seçilir.
- **Bitti sayılır:** eğri Model Karşılaştırma sayfasında; seçilen nokta gerekçesiyle README'de.

## Aşama 2: Karar destek

### 4. Eylem önerisi — ✅ yapıldı (`app/advice.py`, değerlendirme `advice_eval.py`)
- Sonuç: ısıtma önerisi gerçek kontrolcüyle tutarlı, havalandırma önerisi tutarsız. Ayrıntı README'de.
- Alarm açıkken ekipmanın o anki durumu Verdify'dan okunur (ısıtıcı, fan, sisleme, havalandırma) ve öneri buna göre verilir. Örnek: "sisleme çalışıyor, durdurulması önerilir"; "ısıtma kapalı, 1 °C artırılması VPD'yi yaklaşık 0,1 kPa yükseltir".
- VPD etkisi fiziksel formülle (doymuş buhar basıncı) hesaplanır.
- **Değerlendirme:** Verdify'ın gerçek iklim kontrolcüsünün aynı saatlerde yaptığıyla öneriler karşılaştırılır (örneğin önerinin kaçında kontrolcü de aynı yönde hareket etmiş).

### 5. Alarm geçmişi ve onay — ✅ yapıldı (`alarm_events` tablosu, `/api/alarms`)
- Alarm açılış/kapanış ve öncelik değişimleri veritabanına yazılır; kullanıcı panelden "gördüm" diye onaylar.
- **Bitti sayılır:** geçmiş alarmlar listelenir; erken uyarı ölçütü bu kayıtlardan da hesaplanabilir.

### 6. Bağlantı kopmasına dayanıklılık — ✅ yapıldı (`ingest/bridge.py`, test: `python -m ingest.test_bridge`)
- Veritabanı erişilemezken bridge ölçümleri yerel dosyada biriktirir, bağlantı gelince sırayla gönderir. API, kayıt veritabanına yazılamazsa 503 döner (eskiden hatayı yutup "başarılı" diyordu); bozuk ölçüme 422 döner ve bridge onu kuyruğa almaz.
- **Bitti sayılır:** veritabanı bağlantısı kesilip geri açıldığında arada eksik saat kalmadığı testle gösterilmiş.

### 7. Bildirim (isteğe bağlı) — ✅ kod hazır (`app/notify.py`); Telegram bot anahtarı girilince açılır
- Alarm açılınca ve önceliği yükselince Telegram mesajı (kurulum: README).

## Aşama 3: Görüntü modelinin güvenilirliği

### 8. Güven kalibrasyonu ve açıklanabilirlik — ✅ yapıldı (`ml_vision/calibrate.py`, `vision.occlusion_grid`)
- Sonuç: model zaten kalibre (ECE 0,059, T = 1,01); karar haritası 4×4.
- Modelin "%90 eminim" dediği sonuçların gerçekten yaklaşık %90'ının doğru olup olmadığı ölçülür (güvenilirlik diyagramı, ECE). Gerekirse sıcaklık ölçeklemesiyle düzeltilir; "Emin değilim" eşiği (0,7) bu ölçüme göre gözden geçirilir.
- Kapatma (occlusion) haritası: fotoğrafın hangi bölgesinin karara etki ettiği arayüzde gösterilir. Bu yöntem ONNX modelle çalışır, ek kütüphane gerektirmez.

## Aşama 4: Sunum kalitesi

### 9. Demo modu — ✅ yapıldı (`simulate.py --demo`, arayüzde "Demo" düğmesi)
- Geçmişten seçilmiş gerçek bir yüksek risk olayı hızlandırılmış oynatılır: tahmin, alarm, öneri, yaprak teşhisi ve öncelik sırayla görünür. Böylece sunum günü canlı verinin sakin olması sorun olmaz.

### 10. Otomatik testler — ✅ yapıldı (`.github/workflows/tests.yml`)
- Mevcut testler (tahmin matematiği, publisher, alarm önceliği, lezyon) GitHub Actions ile her push'ta çalışır.

### 11. Belgeleme — ✅ güncel
- README'deki sonuç tabloları ve sınırlılıklar her aşamadan sonra güncellenir.

---

## Bilinen sınırlılıklar (bu planla değişmeyecekler)

- Tüm sonuçlar başka bir seranın (Hollanda, 2022) kaydına dayanır; Türkiye koşullarına ve marul kabinine genellenmesi doğrulanmamıştır.
- Canlı kamera yoktur; görüntü modeli yalnız yüklenen fotoğraflarla çalışır.
- Görüntü verisi az ve karışık kaynaklıdır (309 fotoğraf grubu); bakteriyel ve diğer mantar sınıfları zayıftır.
