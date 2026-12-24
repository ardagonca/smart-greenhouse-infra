# Kış Sera Simülasyonu Planı (v2, araştırmayla güncellendi)

Durum: **plan**, kod yok. Araştırma dört paralel kolda yapıldı (kış marul riskleri, sera iklim modelleri, Türkiye bölgeleri, simülasyonla doğrulama). Aşağıda her bilginin yanında güven etiketi var:

- **[K]** kaynakta görüldü (çoğu yalnızca arama özetinden; tam metin okunamadı, birincil kaynaktan teyit edilmeli)
- **[ÇIKARIM]** araştırmacının veya benim çıkarımım, kaynaksız
- **[YOK]** aranıp bulunamadı

## 1. Amaç

Donanım ve kabin verisi yokken, **kış koşullarında bitkiye gelebilecek riskleri** (hastalık koşulu, don, yoğuşma, tipburn, büyüme yavaşlaması) mevcut sistemin zamanında yakalayıp yakalamadığını, **seçilen konum ve sera tipi için** sınamak. Verdify (Colorado, orkide) verisinin kışı temsil etmemesi (alarmların %16'sı doğru, enfeksiyon koşulu 223 günde hiç oluşmadı) bu ihtiyacın nedeni.

**Dürüst sınır:** Simülasyon sistemin *mantığını ve duyarlılığını* sınar. Doğruluk iddiası **kabin verisi gelene kadar yapılamaz**. Rapor ve arayüzde "simülasyon" etiketi zorunlu. Gerekçe: simüle veride %100 doğruluk alan çalışmalar bile var, yazarları gerçek veri gerektiğini belirtiyor [K: IJSSIS 2026]. Etiketi üreten kuralla tahmin girdisini aynı süreçten türetmek modeli formülü ezberletir [ÇIKARIM]; bu yüzden Bölüm 6'daki ayrım kuralı var.

## 2. Konum: bu bir parametredir, tek değer seçilmedi

Repoda seranın/kabinin konumu **hiçbir yerde yazmıyor** (kodda yalnız Colorado). Konum her şeyi değiştirdiği için `location` senaryo girdisi olacak. Önerilen başlangıç seti (koordinatlar araştırmadan [K], kış iklim rakamlarının çoğu **hesaplanacak**, aşağıya yazılmadı):

| Arketip | Konum (enlem, boylam) | Neden / kış riski | Güven |
|---|---|---|---|
| **Ilık, bulutlu, nemli** | Samsun/Bafra (41,55; 35,90) | Karadeniz; yüksek nem, mildiyö ve Botrytis; yeni sera OSB'si (800 da, ilk firmalar marul ekiyor) | [K] |
| **Soğuk, kuru, düşük ışık** | Ankara (39,95; 32,85) | Ocak ort. 0,4 °C, güneşlenme 2,6 sa/gün; Antalya'ya göre ~4 kat ısıtma enerjisi | [K] MGM; enerji oranı tek kaynak |
| **Ilıman, sera yoğun** | Antalya (36,90; 30,70) | Sera alanının ~%38-41'i; kış güneşi var (4,8 sa/gün) ama plastikte gece soğuğu, ısıtmasız kullanım | [K] |
| Ek | Mersin/Silifke (36,60; 34,30), Muğla/Fethiye (36,65; 29,10), İzmir/Menderes (38,20; 27,10), Bursa-Yalova (40,20; 29,00) | Bölgesel çeşitlilik | koordinat [K], iklim [YOK] |

Öneri: konum bilinmiyorsa önce **üç arketip** (Bafra, Ankara, Antalya) çalıştırılır; asıl konum belli olunca o eklenir. Seçim açık karar olarak Bölüm 12'de.

Kış marul uygulaması (Akdeniz kıyısı): dikim Eylül-Ocak, optimum 12-18 °C, kışlık çeşit 0-5 °C'de 5-10 gün dayanır; çoğu kaynak ticari rehber siteleri [K, zayıf kaynak].

## 3. Risk kataloğu (simülasyonun ürettiği ve sınadığı olaylar)

Kış için öncelik sırası kayıtlı kaynaklardaki güvene göre.

| Risk | Tetik (kaynaktaki sayı) | Kış önemi | Güven |
|---|---|---|---|
| **Mildiyö (Bremia)** | Yaprak ıslak + 10-22 °C iken ~3 saatte enfeksiyon; 20 °C'de 2 saat yeter; sporülasyon optimum 15 °C ve RH ≥ %90; spor salınımı gün doğumunda başlar, 10-12'de zirve; BREMCAST: gün doğumundan sonra 3-5 saat ıslaklık | Çok yüksek (soğuk nemli gece) | [K] |
| **Botrytis (gri küf)** | RH ≥ %90 (kimi kaynak %85-93); 6 saat+ ıslaklık (UC IPM) veya günde 3 saatten uzun yüksek nem (NC State, süs bitkisi); optimum 15-21 °C; marula özgü sıcaklık×ıslaklık tablosu yok | Yüksek (kapalı sera, gece yoğuşma) | [K] genel, marul için [YOK] |
| **Yoğuşma / yaprak ıslaklığı** | Yaprak veya örtü yüzeyi sıcaklığı < çiy noktası; akşam soğurken RH artar, yüzeyde su filmi oluşur | Tüm hastalıkların ön koşulu | [K] mekanizma |
| **Tipburn** | Gece RH > %95 / VPD < 0,1 kPa terlemeyi ve Ca taşınımını kısar; hava akışı 0,3-0,7 m/s önerilir | Orta (kışın büyüme yavaş, risk azalır ama gece nemi sürer) | [K] derleme; kış ölçümü [YOK] |
| **Don / soğuk hasarı** | Hafif don ≈ -2 ile 0 °C; kimi kaynak büyük yapraklar için -6 °C; çeşit bağımlı | Ankara/Bafra'da yüksek | [K] zayıf (bahçecilik blogları); çeşit eşiği [YOK] |
| **Düşük ışık, büyüme yavaşlaması** | DLI hedefi 12-17 mol/m²/gün (Kentucky); bir derleme iç mekanda 6,5-9,7 diyor; çözelti sıcaklığı 20-22 °C | Yüksek (kış ışığı) | [K] çelişkili; eşik DLI altı eğrisi [YOK] |
| Sclerotinia | Toprak 2 hafta doygun; apotesyum 8-16 °C; enfeksiyon 6-24 °C (opt. 18); serbest su veya RH~%100 | **Yalnız toprak/torf kültürü**, hidroponikte düşük | [K] |
| Pythium (kök) | Sıcak ve oksijensiz besin çözeltisi; 20-22 °C optimum | Kökte; iklim simülasyonu kapsamı dışı | [K] |
| Rhizoctonia, bolting | Sıcak (25-35 °C) / sıcak gece (>15 °C) | **Kışın düşük risk**, ilkbahar için | [K] zayıf |

Önemli uyarı [K]: literatürdeki eşiklerin çoğu **tarla, süs bitkisi, domates veya gerbera**'dan; marula uyarlanmış sayılmalı. Bu yüzden simülasyonda eşikler **tek değer değil aralık** olarak girilir (Bölüm 6).

### Mevcut kodla çelişki ve fırsat
- `app/ml/infection.py` yaprağı RH ≥ %90 saatinde ıslak sayıyor. Araştırma: en iyi RH eşiği **yere göre değişiyor** (Ames 83, Elora 85, Floransa 92, Piracicaba 90) [K: Sentelhas 2008, yalnız özet]. Sera için doğrulanmış tek eşik yok. → Simülasyon bu eşiğe **duyarlılık analizi** yapar (RH %85-95 ve çiy noktası farkı yöntemi).
- Saatlik ortalama kısa nem tepelerini düzleştirir (README). → Simülatör **dakikalık** çalışır, sistemin gördüğü saatlik veriyle karşılaştırılır; "saatlik veri neyi kaçırıyor" sorusu cevaplanabilir hale gelir. Bu, simülasyonun en değerli çıktılarından biri.
- Mevcut sistem **don, tipburn ve yoğuşmayı** izlemiyor; yalnız VPD alarmı ve mildiyö koşulu var. Simülasyon bu boşlukları sayıyla gösterir.

## 4. İklim modeli

Tek bölmeli, dakikalık adımlı, durum: iç hava sıcaklığı, mutlak nem, **örtü iç yüzey sıcaklığı**, **zemin/yapı termal kütlesi**. Vanthoor 2011 / De Zwart (KASPRO) / GreenLight yapısından sadeleştirilir.

Denklem iskeleti (yapı [ÇIKARIM; standart enerji-kütle dengesi], katsayılar kalibrasyonla):
- Isı: güneş kazancı + ısıtıcı − U·A·(T−T_dış) − havalandırma/sızıntı kaybı − terleme gizli ısısı ± termal kütle
- Nem: terleme + sisleme − havalandırma/sızıntı taşınımı − örtüde yoğuşma
- **Gece net uzun dalga kaybı** (açık gökte örtü ve yaprak havadan soğuk): don ve yoğuşma için kritik. Bu terim araştırmada kaynaklanamadı [YOK]; Brunt/Swinbank tipi bir bağıntı eklenip kalibre edilecek.
- Yoğuşma: örtü iç yüzey sıcaklığı < iç hava çiy noktası ise, yüzeyde doygun buhar basıncı farkı kadar su çekilir [ÇIKARIM; çatı yoğuşması için ayrı kaynak YOK].
- **Termal kütle ihmal edilmez**: gece sıcaklık düşüşünü belirler, ihmal edilirse kış tahmini bozulur [ÇIKARIM].

### Parametreler (Türkiye sera tipleri)

| Örtü | U (W/m²K) | Kaynak |
|---|---|---|
| Tek kat plastik veya cam | 6,2 (cam 6,5) | [K] Karacadağ KA, GEKA |
| **Çift kat polietilen** | **4,0** | [K] Karacadağ KA |
| Çift cidarlı polikarbonat | 3,2-3,6 (üretici 2,9-3,3) | [K]; üretici beyanı bağımsız değil |
| Çift cam | 3,7 | [K] |

Bunlar **rüzgârsız statik** değerler; sızıntı ve rüzgâr ayrıca modellenmeli, etkin kayıp daha yüksek [K]. Antalya/Çukurova'ya özgü ölçülmüş U ve tasarım dış sıcaklıkları [YOK] (Akdeniz/Çukurova Üniv. Tarımsal Yapılar yayınlarına elle bakılmalı).

**Kabin sorusu:** "Marul kabini" kapalı, yalıtımlı bir bölme olabilir; bu durumda U çok daha düşük, ışık yapay, dış etki az olur. Sera tipi de senaryo girdisi (`cover`: pe1, pe2, pc, glass, cabin). Kabin için parametreler bu araştırmada **yok**.

- Terleme: marul için Penman-Monteith, **LAI > 0,5** iken iyi (ilk 2 hafta yetersiz) [K: Zolnier 2004]; kanopi direnci rc ≈ 70 s/m (Şili serası, tek kaynak) [K]; serada ışık belirleyici, stoma direnci küçük rol [K]. LAI değerleri [YOK] → dikimden hasada büyüme eğrisi olarak kalibre edilir.
- Hazır kod: **GreenLight** (Katzin, BSD-3-Clause-Clear, Python ≥3.9, `pip`) [K]. Domates ve yapay aydınlatma hedefli. Fikir ve yapı alınır, kod kopyalanacaksa lisans notu korunur. GreenLightPlus (GPLv3) ve GreenLight-Gym (AGPL/GPL) **kullanılmaz** (lisans bulaşır) [ÇIKARIM, hukuki tavsiye değil].
- Beklenen doğruluk: kalibre basit fizik modellerde sıcaklık 1-3 K, bağıl nem %8-18 hata [K; dört çalışmadan çıkarım, çoğu gündüz ağırlıklı]. **Kış gecesi için ayrı doğrulama şart** [ÇIKARIM]. Bu, v1'deki "VPD MAE ≤ 0,244 kPa" hedefini **değiştirir**: hedef artık sıcaklık ≤ 2 K, RH ≤ %10 (gece ve gündüz ayrı raporlanır).

## 5. Dış hava ve kış senaryoları

Girdi: konum, tarih aralığı, sera tipi, tohum.

1. **Tarihsel kış serisi (öncelikli):** Open-Meteo Historical API (anahtarsız, ERA5 ~25 km, 1940+, saatlik; alanlar: sıcaklık, nem, çiy noktası, kısa dalga ışınım, rüzgâr, bulut) [K]. **Kullanıcı bildirimi: Open-Meteo verisi güncel değil** (arşiv API'sinin ERA5 kaynaklı gecikmesi var; bu ortamdan erişim denemesi de boş döndü, gecikme süresi ölçülemedi). Sonuç:
   - Simülasyonun **geçmiş kış senaryoları** için gecikme sorun değil: 2015-2024 Aralık-Şubat çekilir, **diske önbelleğe (CSV) yazılır**, bir kez indirilip çevrimdışı kullanılır. Böylece servis kesintisi ve limit de sorun olmaz.
   - **Güncel/canlı** hava gerekirse (kabin canlıya geçince dış hava girdisi): Open-Meteo *Forecast* API'si `past_days` ile son günleri ve tahmini verir; arşivdeki boşluğu kapatır. Kullanılacaksa gecikme ve doğruluk farkı deneme çağrısıyla ölçülür. Kabinde **kendi dış istasyon sensörü** (dış sıcaklık, RH, ışınım) en sağlamı; planda önerilir.
   - Yedek kaynaklar: NASA POWER saatlik (kendi gecikmesi var, teyitsiz, kaba çözünürlük); **MGM'den veri talebi** (en yerel ve güncel; saatlik için başvuru gerekir); Meteostat zayıf (500 istek/ay) [K]. Lisans: Open-Meteo CC BY 4.0, ticari olmayan.
2. **Hava üreteci (olay sayısını çoğaltmak için):** Açık literatür WGEN (Markov) ve LARS-WG (yarı-ampirik) gösteriyor; LARS-WG 18 sahada WGEN'den iyi ama **uç sıcaklıklarda zayıf** [K]. AR(1) üretecin kaynağı [YOK]. → Önerim: **blok bootstrap** (tarihsel kış günlerini 3-5 günlük bloklar halinde yeniden örnekle) [ÇIKARIM]; basit, uçları gerçek gün olduğu için bozmaz.
3. **Zorlanmış nadir olaylar:** soğuk dalga (gece -5 °C), 5 günlük sisli/kapalı dönem, don öncesi açık gökte radyasyon soğuması.

Neden olay sayısı kritik: bir erken uyarı çalışmasında test yılında **yalnızca 8 olay** vardı ve sonuçlar istatistiksel olarak zayıftı [K: arXiv 2605.04548]. Bizim kış testi de 9-14 olaylık düzeyde. Hava üreteci bu yüzden gerekli.

## 6. Doğrulama ve ölçüt tasarımı

**Ayrım kuralı (döngüselliği önler):**
- Simülatörün *iç gerçeği*: dakikalık yaprak ıslaklığı ve risk olayları. Etiket buradan gelir.
- Sistemin gördüğü: **sensör gibi bozulmuş** saatlik (veya 10 dakikalık) sıcaklık ve nem. Yaprak ıslaklığını sistem **görmez**, RH/çiy noktasından tahmin eder (gerçek kabinde de öyle olacak).
- Risk eşikleri her koşuda **aralıktan rastgele çekilir** (domain randomization, gerçekçi sınırlı aralıkla [K: NVIDIA ilkesi]): ıslaklık RH eşiği %85-95, Botrytis ıslaklık süresi 3-6 saat, mildiyö 2-3 saat, don -2…0 °C.

**Ölçütler (olay tabanlı)** [K: arXiv 2605.04548, 2208.04732, 2208.13764, 2009.06316]:
- Olay yakalama oranı (recall), ortalama **uyarı süresi** (yakalananlar üzerinden), **yanlış alarm bölümü** (art arda alarmlar tek bölüm), PR eğrisi. "Haftada yanlış alarm" = bölüm sayısı ÷ hafta [ÇIKARIM; bu adla kaynak yok].
- Yakın ıskalama (pencere dışı ama olaya yakın) ayrı sayılır.
- Her senaryo **30-100 tohum**; sonuçlar yüzdelik aralıkla [ÇIKARIM; kaynak YOK].
- Hiçbir sonuç "doğruluk" diye sunulmaz; **duyarlılık ve mantık testi** olarak sunulur.

## 7. Gerçek veriyle kalibrasyon (simülasyonun kendisinin güvenilirliği)

- Elimizdeki tek veri Verdify: orkide, Colorado, kapalı iklim kontrollü. Yalnızca **model yapısını** (ısı/nem dengesinin çalışıp çalışmadığını) sınamaya yarar, Türkiye parametresi vermez.
- **Gerçek kabin/sera kaydı gelince:** minimum 2-4 hafta kış verisi, hem soğuk-açık hem bulutlu-nemli günler, hem havalandırmalı hem kapalı dönemler. Gerekli değişkenler: iç sıcaklık, iç RH, dış sıcaklık, dış RH, ışınım, rüzgâr, ısıtıcı/havalandırma durumu [ÇIKARIM; fiziksel gerekçe, "kaç gün yeter" kaynağı YOK]. Bina gri-kutu modelleri için 3-5 gün (bazen 7) yeterli bulunmuş, LSTM için 14-34 gün [K, bina verisi].
- Yöntem: en küçük kareler başlangıç, belirsizlik için Bayes (marul sera modelinde üç yöntem kıyaslanmış [K: Acta Hort. 1182]).
- **Kabin sensörü şart:** yaprak seviyesinde RH (tepe RH'si yaprak mikroiklimini yansıtmayabilir) ve mümkünse yaprak ıslaklığı sensörü; bu hem kalibrasyon hem eşik seçimi için.

## 8. Arıza enjeksiyonu

Ortak çekirdek: sıkışma (stuck-at), yanlılık/kayma (drift), ani sıçrama (spike), gürültü, eksik veri, zaman bozulması [K: SensorFault-Bench, PMC13307141]. Bir çalışma her arızayı bilinen anlarda, tek kanala, 2 saat ve örtüşmeden enjekte etmiş [K]; biz aynısını yaparız ama **kış koşuluna özgü** ekleriz:
- **Yoğuşmada sıkışan nem sensörü:** DHT22'de membran ıslanınca okuma %99,9'a kilitlenebilir, kurutma saatler sürer; SHT31'de dahili ısıtıcı bunu giderir [K, yalnız blog düzeyi]. Bu senaryo kışın tam alarm üreten hata olabilir.
- Sensör özellikleri: SHT31 ±2 %RH tipik; DHT22 ±2 %RH tipik (azami ±5), uzun dönem ±0,5 %RH/yıl (veri sayfası kopyası); blog kaynakları yüksek nemde 5-10 %RH sapma iddia ediyor ve veri sayfasıyla çelişiyor [K, doğrulanmadı]. ESP32 için hata değeri [YOK] (hata sensörden gelir).
- Beklenen bulgu: sistem sıkışmış sensörü fark ediyor mu? (S6'da rapora yazılır.)

## 9. Senaryo seti (kabul testleri)

Her biri: konum × sera tipi × tohum × risk eşiği aralığı.

| # | Senaryo | Sınanan |
|---|---|---|
| W1 | Sakin ılık kış haftası | Yanlış alarm bölümü/hafta |
| W2 | **Bafra: 5 gün sisli, kapalı, RH>%90** | Mildiyö + Botrytis koşulu; yaprak ıslaklık tahmini; öncelik |
| W3 | **Ankara: soğuk dalga, açık gökte gece -5 °C** | Don riski (sistem **şu an izlemiyor**), ısıtma yükü |
| W4 | Antalya ısıtmasız plastik sera, gece radyasyon soğuması | Yoğuşma + 10-12 °C altı büyüme kaybı |
| W5 | Isıtıcı arızası (gece 2 saat) | VPD alarmı, öneri "ısıtma kapalı → aç" |
| W6 | Sisleme takılı kalır | Öneri "sislemeyi durdur" |
| W7 | Kapalı döngü A/B: öneriye uyulursa | Alarm ve ıslaklık süresi azalıyor mu (aynı tohum) |
| W8 | Yoğuşmada sıkışan RH sensörü | Arıza tespiti |
| W9 | 2 saat MQTT/DB kopması | `bridge` kuyruğu boşluğu kapatır |
| W10 | Bozuk ölçüm (NaN, 500 °C) | API 422, kuyruğa girmez |
| W11 | **Saatlik ortalama vs dakikalık** | Kısa nem tepeleri (örn. 40 dk %93) saatlik veride görünmüyor; kaç olay kaçıyor |
| W12 | Aşırı yağış/rüzgâr + havalandırma kapalı | Havalandırma-nem dengesi (kaynak az, düşük öncelik) |

## 10. Dosya yerleşimi

```
backend/sim/
  model.py       # dakikalık iklim fiziği (saf fonksiyon): ısı, nem, örtü yüzeyi, termal kütle, yoğuşma
  weather.py     # Open-Meteo/NASA POWER çekici + blok bootstrap + zorlanmış olaylar
  plant.py       # LAI eğrisi, terleme (Penman-Monteith sadeleştirilmiş)
  risks.py       # iç gerçek: yaprak ıslaklığı, mildiyö, Botrytis, don, tipburn (eşik aralıkları)
  sensors.py     # sistemin gördüğü ölçüm: gürültü, kayma, yoğuşma kilidi, saatlik ortalama
  faults.py      # arıza enjeksiyonu
  actuators.py   # ısıtıcı/havalandırma/sisleme; kural veya app.advice ile sürülür
  run.py         # CLI: python -m sim.run scenarios/w2_bafra.json [--seeds 50] [--mqtt] [--speed 600]
  fit.py         # kalibrasyon (Verdify yapı sınaması; sonra kabin verisi)
  scenarios/*.json   # JSON: yeni bağımlılık yok
  test_sim.py    # öz-test: belirlenimcilik, RH 0-100, enerji/kütle korunumu, çiy noktası ≤ hava sıcaklığı
```

Konumlar `scenarios/locations.json` içinde (koordinat, saat dilimi, Open-Meteo parametreleri). `infection.py`'deki sabit `LAT, LON, TZ` Colorado'ya kilitli; simülasyonla birlikte konuma bağlanmalı (ayrı küçük iş, plana kapsam olarak eklendi).

## 11. Sisteme bağlama

- `--mqtt`: `publisher.to_payload` biçiminde (`sensor_id`, `timestamp`, `temperature` °F, `humidity`, `vpd`) `greenhouse/vallery/telemetry` konusuna; `sensor_id: "GH_SIM_<konum>"` ki gerçek veriyle karışmasın.
- `--speed N`: gerçek zamanın N katı.
- Veritabanı kirlenmesin: `GH_SIM_*` kayıtları ayrı tutulur/temizlenir (silmeden önce kullanıcıya sorulur).
- Alarm, öneri ve birleştirme hesabı değişmez; **test edilen şey gerçek hat**.

## 12. Aşamalar

| Aşama | İş | Bitti sayılır | Süre |
|---|---|---|---|
| 0 | **Veri erişimi ve önbellek** (Open-Meteo arşivinden 3 konumun geçmiş kışlarını bir kez çek, CSV'ye yaz; güncel gecikmeyi ölç; MGM talebini başlat) | Çevrimdışı çalışan kış veri seti; güncel veri için hangi kaynağın kullanılacağı belli | 0,5 gün |
| A | `model.py` + `weather.py` + `risks.py` + öz-test | Aynı tohum aynı çıktı; çiy noktası, RH sınırları geçerli | 1,5 gün |
| B | Verdify ile **yapı sınaması** (`fit.py`) | Sıcaklık ≤ 2 K, RH ≤ %10 (gece/gündüz ayrı tablo) | 1 gün |
| C | `sensors.py`, `actuators.py`, W1-W7, W11, çok tohum, olay tabanlı rapor | Senaryo tablosu: recall, uyarı süresi, yanlış alarm bölümü/hafta aralıkla | 1,5 gün |
| D | `--mqtt`, W9, W10 | Docker'da uçtan uca | 0,5 gün |
| E | `faults.py`, W8 + bulgular | Bulgular YOL_HARITASI'na madde | 0,5 gün |
| F | Sistem boşlukları: don ve yoğuşma izleme (simülasyonun gösterdiği eksikler) | İsteğe bağlı, ayrı karar | - |
| G | **Kabin verisiyle yeniden kalibrasyon** | Veri gelince | - |

Zaman kısıtlıysa: **0, A, B, C** (yaklaşık 4,5 gün). Önemli: B'deki hedef yalnızca *yapı* sınamasıdır; Türkiye doğruluğu kanıtlamaz.

## 13. Riskler

- **Parametreler Türkiye'ye özgü değil:** U değerleri Diyarbakır/GEKA raporlarından, marul rc Şili'den, LAI [YOK]. Kalibrasyon gelene kadar sonuçlar *göreli* (A/B kıyas, duyarlılık) okunmalı, mutlak değil.
- **Eşik belirsizliği büyük:** Botrytis marula özgü tablo, don eşiği, DLI eğrisi [YOK]. Aralıkla çalışmak sonuçları dağıtır; bu kasıtlı.
- **Kaynak kalitesi:** tam metin okunamayan çok sayıda kaynak var (APS/T&F 403, Sentelhas PDF, GreenLight makalesi). **Tez veya makalede kullanmadan önce birincil kaynaktan sayılar teyit edilmeli.** Özellikle BREMCAST denklemleri ve Körner-Holst denklemleri okunamadı [YOK]; `infection.py` zaten BREMCAST uyarlaması kullanıyor, bu uyarlama da aynı teyidi gerektirir.
- **Döngüsellik:** Bölüm 6 ayrımı korunmazsa sonuçlar şişer.
- Open-Meteo erişimi/lisansı belirsiz (Bölüm 5). Plan B: NASA POWER veya MGM.
- Mildiyö kuralı sentetik veride kolay tetiklenir; sahada çalıştığını göstermez.

## 14. Açık kararlar

1. **Seranın/kabinin konumu hangisi?** (Bölüm 2'deki üç arketiple başlanır, konum belli olunca eklenir.)
2. **Sera tipi:** plastik tünel / çift kat PE / cam / polikarbonat / yalıtımlı kabin? Kabinde yapay ışık var mı? (Isı ve ışık dengesi tamamen değişir.)
3. Hidroponik mi toprak/torf mu? (Sclerotinia riski buna bağlı.)
4. Ticari amaç var mı? (Open-Meteo ücretsiz sürümü ticari olmayan kullanım içindir.)
5. Simüle veri canlı veritabanına mı, ayrı mı yazılsın?
6. Aşama F: sistemin don ve yoğuşmayı izlemesi kapsama alınsın mı?

## 15. Colorado'ya geçiş ve Aşama B sonucu (17-18 Aralık 2026)

Karar: temel konum **Colorado (Denver, 39,74; -104,99)**, çünkü tek gerçek ölçüm Verdify'da. Türkiye profilleri (Bafra/Ankara/Antalya) ikinci plana alındı.

Bulgular (`py -m sim.fit`, `backend/sim/fit.py`):
- Verdify arşivinde **dış hava yok** (yalnız iç sıcaklık/VPD ve ekipman süreleri). Dış hava Open-Meteo'dan Denver için 1 Ekim-30 Kasım 2026 olarak indirildi (1464 saat, boşluk yok; 5 günlük parçalarla indirme sorunsuz çalıştı). Arşivde Kasım sonuna kadar gecikme görülmedi.
- Veri **18 Nisan-30 Kasım 2026**; Aralık-Şubat (asıl kış) **yok**. Nem hiçbir saatte %90'a çıkmadı (RH ≥ %85 yalnız 6 saat), Kasım'da ısıtıcı günde ~26 saat (iki ısıtıcı) çalışıyor.
- Yapı sınaması, 6 saatlik ileri simülasyon, ölçülen ısıtıcı/havalandırma/sisleme/lamba süreleri girdi, eğitim 1 Eki-15 Kas, test 16-30 Kas:

| | Model T RMSE | Taban (sıcaklık değişmez) | RH RMSE |
|---|---|---|---|
| Eğitim | 3,09 K | 3,28 K | 19,0 %RH |
| **Test** | **2,45 K** | **2,56 K** | **27,8 %RH** |

- **Sonuç: hedef (T ≤ 2 K, RH ≤ %10) tutmadı.** Model tabanı güçlükle geçiyor (test'te 0,11 K) ve uydurulan parametreler arama sınırlarına yapışıyor (ısı kapasitesi 2·10⁶ J/m²K üst sınırda). Yani tek düğümlü modelin yapısı bu sıkı kontrollü orkide serasını yakalamıyor.
- Olası nedenler [ÇIKARIM, denenmedi]: ısıtıcı "dakika"sı gerçek güç değil (iki ısıtıcı farklı güçte olabilir); sera çok bölmeli (4 yön + merkez sensörü) ve zeminde büyük ısı depolama; ısıtma borusu/sulama suyu; Verdify iç iklimi kontrolcü hedef bandına bağlı, fizikten çok kontrol kararı.
- **Sonraki adım için öneri:** modeli denetimden bağımsız sınamak yerine ısıtıcı gücünü sabit sayıp **ısıtıcı çalışma süresini** Verdify'dan bağımsız hedefe (örn. gece sıcaklık düşüş hızı, ısıtıcı kapalıyken) uydurmak; ya da kalibrasyonu Verdify yerine gelecek kabin verisine bırakmak. Colorado'dan sınanabilen tek şey **yapının yönü** (örtü/sızıntı/ısı kapasitesi büyüklük mertebesi), mutlak parametre değil.
- Denver kışı (Aralık-Şubat) için sentetik profil eklenecek (kuru, güneşli, soğuk; RH düşük): bu profilde mildiyö/Botrytis riski **düşük** çıkması beklenir ve README'deki "enfeksiyon koşulu hiç oluşmadı" bulgusuyla uyumlu olmalı. Colorado'da kışın asıl risk **düşük VPD (nem)** değil, **aşırı kuruluk ve ısıtma yükü** olabilir.
