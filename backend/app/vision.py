"""Marul yaprağı fotoğrafı teşhisi: ONNX ConvNeXt modeli, yoksa renk (ExG) kuralı."""
import io
import json
import os

import numpy as np
from PIL import Image

from app.ml.lesion import lesion_ratio, plant_fraction

# Eşik altında "emin değilim": 5 katlı çapraz doğrulamada 0,7 ile fotoğrafların %76'sı yanıtlanır, yanıtlananların %89'u doğru
CONF_MIN = 0.7
PLANT_MIN = 0.12  # karenin en az %12'si bitki tonunda olmalı (yaprak fotoğraflarında tipik %30+)
# Az fotoğraflı iki sınıf (görmediği fotoğrafta F1 0,33 ve 0,59): sonuçta tür adı verilmez, yalnız "neme bağlı" denir
WEAK = ("other_fungal", "bacterial")
WEAK_LABEL = "Neme bağlı hastalık, türü belirsiz"
WEAK_ADVICE = "Hastalıklı yaprakları ayırın, havalandırmayı artırın, üstten sulamadan ve ıslak bitkiye dokunmaktan kaçının. Mantar mı bakteri mi olduğu fotoğraftan güvenilir ayrılamıyor; tür için uzmana danışın."
# sınıf -> (Türkçe ad, öneri); sıra lettuce_eval.json "classes" ile aynı olmak zorunda değil, ada göre bakılır
LETTUCE = {
    "healthy": ("Belirgin hastalık belirtisi yok", "Belirti görülmedi; bu, yaprağın kesin sağlıklı olduğu anlamına gelmez (solgunluk ve besin eksikliği tanınmaz). İzlemeye devam edin."),
    "downy_mildew": ("Mildiyö (Bremia lactucae)", "Nemi düşürün, havalandırmayı artırın, yaprakları ıslatmadan sulayın; hastalıklı yaprakları uzaklaştırın. Kesin tanı için uzmana danışın."),
    "other_fungal": ("Diğer mantar (külleme / Septoria)", WEAK_ADVICE),
    "bacterial": ("Bakteriyel yaprak lekesi", WEAK_ADVICE),
    "viral": ("Viral hastalık (marul mozaiği)", "Bitkiyi ayırın, yaprak biti ve diğer taşıyıcıları kontrol edin. Uzman doğrulaması gerekir."),
}
MOIST = ("downy_mildew", "other_fungal", "bacterial")  # neme bağlı hastalık sınıfları
# 7x7 (yama 56, adım 28) CPU'da ~9 sn; 4x4 ayrık karolar ~3 sn, istek süresi için bunu seçtik
OCC_PATCH, OCC_STRIDE = 56, 56
ML_DIR = os.path.join(os.path.dirname(__file__), "ml")


def softmax(logits, T):
    p = np.exp((logits - logits.max(-1, keepdims=True)) / T)
    return p / p.sum(-1, keepdims=True)


def occlusion_grid(sess, x, T, cls):
    """x: (3,224,224) işlenmiş girdi. Gri (0 = ortalama renk) yama kaydırılır; kapatılınca üst sınıf olasılığının
    düşüşü n×n ızgara olarak 0..1'e ölçeklenir. n² girdi tek ONNX çağrısında (dinamik batch)."""
    n = (224 - OCC_PATCH) // OCC_STRIDE + 1
    xs = np.repeat(x[None], n * n, axis=0)
    for k in range(n * n):
        i, j = divmod(k, n)
        xs[k, :, i * OCC_STRIDE:i * OCC_STRIDE + OCC_PATCH, j * OCC_STRIDE:j * OCC_STRIDE + OCC_PATCH] = 0
    base = softmax(sess.run(None, {"x": x[None]})[0][0], T)[cls]
    drop = np.clip(base - softmax(sess.run(None, {"x": xs})[0], T)[:, cls], 0, None).reshape(n, n)
    return (drop / drop.max() if drop.max() > 0 else drop).round(3).tolist()


def green_ratio(img):
    arr = np.asarray(img.resize((400, 400)), dtype=np.float32)
    return float(np.mean(arr[:, :, 1] / (arr.sum(axis=2) + 1e-6)))


def color_rule(img):
    """Eski renk tabanlı (ExG) kural; model yoksa yedek olarak kullanılır."""
    arr = np.asarray(img.resize((400, 400)), dtype=np.float32)
    total = arr.sum(axis=2) + 1e-6
    g, r = float(np.mean(arr[:, :, 1] / total)), float(np.mean(arr[:, :, 0] / total))
    if r > 0.38 and g < 0.34:
        diagnosis, severity, color = "Early Blight / Brown Spot (Erken Yanıklık / Leke)", "High Risk", "#ef4444"
        recommendation = "Nem seviyesini %65 altına düşürün, havalandırma fanlarını çalıştırın ve fungisit kontrolü yapın."
    elif g > 0.33 and r > 0.34:
        diagnosis, severity, color = "Nitrogen / Iron Chlorosis (Kloroz - Yaprak Sararması)", "Medium Risk", "#f59e0b"
        recommendation = "Kök bölgesi gübre çözeltisinin EC ve pH değerlerini kontrol edin. Şelatlar takviye edilebilir."
    else:
        diagnosis, severity, color = "Healthy Vegetative Leaf (Sağlıklı Doku)", "Optimal", "#10b981"
        recommendation = "Bitki fotosentez aktivitesi yüksek ve doku yapısı homojen. Mevcut iklim rejimini koruyun."
    return {"status": "success", "diagnosis": diagnosis, "severity": severity, "color": color,
            "chlorophyll_index": round(g * 100, 1), "recommendation": recommendation,
            "source": "color-rule", "note": "Model dosyası bulunamadı, renk kuralı kullanıldı"}


class LeafDiagnoser:
    """ONNX oturumunu ilk teşhiste bir kez yükler; dosya/kütüphane yoksa renk kuralına düşer."""

    def __init__(self, model_dir=ML_DIR):
        self.dir = model_dir
        self.sess = None

    def _load(self):
        if self.sess is None:
            import onnxruntime as ort
            with open(os.path.join(self.dir, "lettuce_eval.json"), encoding="utf-8") as f:
                ev = json.load(f)
            self.classes, self.f1, self.crop = ev["classes"], ev["macro_f1"], ev["crop_ratio"]
            # çapraz doğrulama: model t dediğinde gerçek sınıf sayıları (karışıklık matrisinin sütunu; satır = gerçek)
            self.said = {t: {c: ev["confusion"][i][j] for i, c in enumerate(self.classes)} for j, t in enumerate(self.classes)}
            try:
                with open(os.path.join(self.dir, "lettuce_calibration.json"), encoding="utf-8") as f:
                    self.T = float(json.load(f)["T"])  # sıcaklık ölçekleme
            except FileNotFoundError:
                self.T = 1.0  # dosya yoksa değişiklik yok
            self.sess = ort.InferenceSession(os.path.join(self.dir, "lettuce_model.onnx"), providers=["CPUExecutionProvider"])

    def diagnose(self, image_bytes: bytes):
        try:
            img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
            try:
                self._load()
            except (ImportError, FileNotFoundError):
                return color_rule(img)
            w, h = img.size
            mx, my = round(w * (1 - self.crop) / 2), round(h * (1 - self.crop) / 2)
            img = img.crop((mx, my, w - mx, h - my))  # eğitimdeki merkez kırpmayla aynı
            # Kapı: model her kareyi 5 marul sınıfından birine zorlar (ekran görüntüsüne bile "mildiyö" der).
            # Karede yeterli bitki tonu yoksa teşhis yapılmaz; kayıt da tutulmaz (source yok), nem alarmını etkilemez.
            pf = plant_fraction(img)
            if pf < PLANT_MIN:
                return {"status": "not_leaf", "plant_fraction": round(pf, 3),
                        "message": "Bu fotoğrafta yaprak bulunamadı. Marul yaprağını yakından, kareyi dolduracak şekilde çekip tekrar deneyin."}
            return self._classify(img)
        except Exception as e:
            return {"status": "error", "message": str(e)}

    def _classify(self, img):
        x = np.asarray(img.resize((224, 224)), dtype=np.float32) / 255.0
        x = ((x - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]).astype(np.float32).transpose(2, 0, 1)
        p = softmax(self.sess.run(None, {"x": x[None]})[0][0], self.T)
        idx = np.argsort(p)[::-1][:3]
        top3 = [{"class": self.classes[i], "label": LETTUCE[self.classes[i]][0], "prob": round(float(p[i]), 4)} for i in idx]
        conf = float(p[idx[0]])
        confident = conf >= CONF_MIN
        top = top3[0]["class"]
        label = WEAK_LABEL if top in WEAK else top3[0]["label"]
        if not confident:
            diagnosis, severity, color = f"Emin değilim — en olası: {label}", "Uncertain", "#f59e0b"
            recommendation = "Sonuç güvenilir değil. Görüntü marul yaprağı olmayabilir ya da belirti modelin tanımadığı türdendir. Daha net, tek yapraklı ve düz arka planlı bir fotoğraf yükleyin."
        else:
            diagnosis, recommendation = label, LETTUCE[top][1]
            severity, color = ("Optimal", "#10b981") if top == "healthy" else ("High Risk", "#ef4444")
        return {
            "status": "success", "diagnosis": diagnosis, "severity": severity, "color": color, "recommendation": recommendation,
            "chlorophyll_index": round(green_ratio(img) * 100, 1),
            "top3": top3,
            "probs": {c: round(float(p[i]), 4) for i, c in enumerate(self.classes)},  # 5 sınıfın tamamı
            "confidence": round(conf, 4), "confident": confident, "macro_f1": self.f1, "said": self.said[top],
            "lesion_ratio": lesion_ratio(img), "source": "onnx",
            "moist_prob": round(float(sum(p[self.classes.index(c)] for c in MOIST)), 4),
            "occlusion": {"grid": occlusion_grid(self.sess, x, self.T, int(idx[0])), "crop": self.crop},
        }


leaf_diagnoser = LeafDiagnoser()


if __name__ == "__main__":
    fake = type("S", (), {"run": lambda self, _, f: [f["x"].mean((1, 2, 3))[:, None] * 5 * np.eye(2)[0]]})()
    g = np.array(occlusion_grid(fake, np.ones((3, 224, 224), np.float32), 1.0, 0))
    assert g.shape == (4, 4) and g.max() == 1 and g.min() >= 0  # sahte oturum: yama alanı kadar toplam düşer
    assert abs(softmax(np.array([1.0, 2.0, 3.0]), 2.0).sum() - 1) < 1e-9
    assert color_rule(Image.new("RGB", (50, 50), (40, 160, 40)))["severity"] == "Optimal"
    buf = io.BytesIO()
    Image.new("RGB", (300, 300), (30, 30, 30)).save(buf, "PNG")
    assert leaf_diagnoser.diagnose(buf.getvalue())["status"] in ("not_leaf", "success")  # model yoksa renk kuralı
    if leaf_diagnoser.sess:
        real = leaf_diagnoser.sess
        for i, c in enumerate(leaf_diagnoser.classes):  # sahte oturum hep c sınıfını seçer: zayıf sınıfta tür adı verilmez
            leaf_diagnoser.sess = type("S", (), {"run": lambda self, _, f: [np.tile(9.0 * np.eye(5)[i], (len(f["x"]), 1))]})()
            assert leaf_diagnoser._classify(Image.new("RGB", (50, 50), (40, 160, 40)))["diagnosis"] == (WEAK_LABEL if c in WEAK else LETTUCE[c][0])
        leaf_diagnoser.sess = real
        with open(os.path.join(ML_DIR, "lettuce_eval.json"), encoding="utf-8") as f:
            pc = json.load(f)["per_class"]
        for c, row in leaf_diagnoser.said.items():  # sütun doğru okunduysa isabet, dosyadaki precision ile aynı çıkar
            assert abs(row[c] / sum(row.values()) - pc[c]["precision"]) < 0.001
    print("OK")
