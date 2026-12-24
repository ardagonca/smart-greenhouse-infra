"""6 saatlik VPD tahmini için CNN-LSTM (yalnız eğitim; canlı sistem ONNX çıktısını çalıştırır, torch yüklemez)."""
import torch
import torch.nn as nn

SEEDS = (0, 1, 2)


class Net(nn.Module):
    def __init__(self, f):
        super().__init__()
        self.conv = nn.Sequential(nn.Conv1d(f, 32, 3, padding=1), nn.ReLU())
        self.lstm = nn.LSTM(32, 32, batch_first=True)
        self.out = nn.Linear(32, 1)

    def forward(self, x):
        h = self.conv(x.transpose(1, 2)).transpose(1, 2)
        return self.out(self.lstm(h)[0][:, -1]).squeeze(-1)


class Ensemble(nn.Module):
    """3 tohumun ortalaması; normalizasyon modelin içinde: girdi ham (n, 24, 3), çıktı kPa."""

    def __init__(self, X, y):
        super().__init__()
        t = lambda v: torch.as_tensor(v, dtype=torch.float32)
        flat = X.reshape(-1, X.shape[2])
        self.register_buffer("mu", t(flat.mean(0)))
        self.register_buffer("sd", t(flat.std(0) + 1e-6))
        self.register_buffer("ym", t(y.mean()))
        self.register_buffer("ys", t(y.std() + 1e-6))
        self.nets = nn.ModuleList()

    def forward(self, x):
        x = (x - self.mu) / self.sd
        return torch.stack([n(x) for n in self.nets]).mean(0) * self.ys + self.ym

    def predict(self, X):
        with torch.no_grad():
            return self(torch.as_tensor(X, dtype=torch.float32)).numpy()


def fit(X, y):
    ens = Ensemble(X, y)
    xt = (torch.as_tensor(X, dtype=torch.float32) - ens.mu) / ens.sd
    yt = (torch.as_tensor(y, dtype=torch.float32) - ens.ym) / ens.ys
    for s in SEEDS:
        torch.manual_seed(s)
        m = Net(X.shape[2])
        opt = torch.optim.Adam(m.parameters(), 2e-3)
        for _ in range(25):
            perm = torch.randperm(len(xt))
            for b in range(0, len(xt), 128):
                ix = perm[b:b + 128]
                opt.zero_grad()
                nn.functional.mse_loss(m(xt[ix]), yt[ix]).backward()
                opt.step()
        ens.nets.append(m)
    return ens.eval()


def export(ens, path, window, features):
    torch.onnx.export(ens, torch.zeros(1, window, features), path, input_names=["x"], output_names=["vpd"],
                      dynamic_axes={"x": {0: "n"}, "vpd": {0: "n"}}, opset_version=17, dynamo=False)
