"""Train the scanner's on-device model and write js/scan-model.js.

  python3 scripts/ml/train.py            # data in scripts/ml/data/*.jsonl, test set test.jsonl
Logistic regression on the hashed features from js/scan-ai.js (via featurize.mjs), checked
with 5-fold cross-validation on the training data and on a held-out test set written
separately. Only the weights that matter are kept, so the file stays small."""
import glob, json, os, subprocess, sys, warnings
warnings.filterwarnings("ignore")
import numpy as np
from scipy.sparse import csr_matrix
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
BUCKETS = 1 << 20

def load(files):
    out = subprocess.check_output(["node", os.path.join(HERE, "featurize.mjs"), *files])
    rows = json.loads(out)
    data, ri, ci = [], [], []
    for i, r in enumerate(rows):
        for h, v, _k in r["x"]:
            ri.append(i); ci.append(h); data.append(v)
    X = csr_matrix((data, (ri, ci)), shape=(len(rows), BUCKETS))
    X.sum_duplicates()
    return X, np.array([r["y"] for r in rows]), rows

def fit(X, y, C):
    m = LogisticRegression(C=C, max_iter=4000, class_weight="balanced", solver="liblinear")
    m.fit(X, y)
    return m

def report(name, y, p, rows=None, thr=0.5):
    pred = p >= thr
    tp = int(((pred == 1) & (y == 1)).sum()); fn = int(((pred == 0) & (y == 1)).sum())
    fp = int(((pred == 1) & (y == 0)).sum()); tn = int(((pred == 0) & (y == 0)).sum())
    acc = (tp + tn) / len(y)
    print(f"{name}: accuracy {acc:.1%}  scams caught {tp}/{tp+fn} ({tp/max(1,tp+fn):.1%})  "
          f"genuine wrongly flagged {fp}/{fp+tn} ({fp/max(1,fp+tn):.1%})")
    return acc

train_files = sorted(glob.glob(os.path.join(HERE, "data", "*.jsonl")))
test_file = os.path.join(HERE, "data", "test", "test.jsonl")
X, y, rows = load(train_files)
print(f"training messages: {len(y)} ({int(y.sum())} scam, {int((1-y).sum())} genuine)")

best = None
for C in (2, 5, 10, 20, 40):
    p = np.zeros(len(y))
    for tr, va in StratifiedKFold(5, shuffle=True, random_state=7).split(X, y):
        p[va] = fit(X[tr], y[tr], C).predict_proba(X[va])[:, 1]
    acc = report(f"  5-fold C={C}", y, p)
    if not best or acc > best[0]: best = (acc, C)
C = best[1]
model = fit(X, y, C)
w = model.coef_[0]; b = float(model.intercept_[0])

# keep the weights that matter
idx = np.nonzero(np.abs(w) > float(os.environ.get("PRUNE", "0.06")))[0]
keep = {int(i): round(float(w[i]), 3) for i in idx}
print(f"chosen C={C}, weights kept {len(keep)}")

if os.path.exists(test_file):
    Xt, yt, rt = load([test_file])
    pt = model.predict_proba(Xt)[:, 1]
    # what the phone will compute, with the pruned weights
    wp = np.zeros(BUCKETS); 
    for k, v in keep.items(): wp[k] = v
    pz = 1 / (1 + np.exp(-(Xt @ wp + b)))
    report("held-out test (full weights)", yt, pt)
    report("held-out test (as shipped)", yt, pz)
    hard = np.array([r["hard"] for r in rt])
    if hard.any(): report("held-out test, hard ones only", yt[hard], pz[hard])
    with open(os.path.join(HERE, "test-predictions.json"), "w") as f:
        json.dump([{"p": round(float(q), 3), "y": int(a), "hard": r["hard"], "cat": r["cat"], "text": r["text"]} for q, a, r in zip(pz, yt, rt)], f, ensure_ascii=False, indent=0)

js = ("/* Shield Force — weights for the scanner's on-device AI model (js/scan-ai.js).\n"
      f"   Made by scripts/ml/train.py from {len(y)} labelled messages. Do not edit by hand. */\n"
      "window.SF_SCAN_MODEL = " + json.dumps({"b": round(b, 4), "n": len(y), "w": keep}, separators=(",", ":")) + ";\n")
open(os.path.join(ROOT, "js", "scan-model.js"), "w").write(js)
print(f"wrote js/scan-model.js ({len(js)//1024} KB)")
