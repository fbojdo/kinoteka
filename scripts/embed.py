"""Rozumienie treści: opisy, gatunki i słowa kluczowe zamieniane na wektory znaczeń
(wielojęzyczny model paraphrase-multilingual-MiniLM-L12-v2 przez fastembed; awaryjnie LSA z TF-IDF).

Wynik dla każdego tytułu:
  ev – 8 głównych osi treści (do rodzin / ekspertów w aplikacji), liczby całkowite ≈ z-score × 100
  em – [knn, top, low]: ocena Twoich najbliższych treściowo tytułów (odchylenie od Twojej średniej),
       podobieństwo do Twoich 9–10 i do Twoich ocen ≤ 6. Dla ocenionych tytułów bez nich samych (leave-one-out).
Wektory są trzymane w pamięci podręcznej (emb/) po hashu tekstu, więc liczone są tylko nowe opisy.
"""
import hashlib, os, re, time

MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"


def _log(*a):
    print(time.strftime("%H:%M:%S"), "[Treść]", *a, flush=True)


def _embed_model(texts, cache_dir):
    from fastembed import TextEmbedding
    import numpy as np
    m = TextEmbedding(MODEL, cache_dir=os.path.join(cache_dir, "model"))
    return np.array(list(m.embed(texts, batch_size=64)), dtype="float32")


def _embed_lsa(texts, dim=96):
    import numpy as np
    from scipy import sparse
    from scipy.sparse.linalg import svds
    tok = [re.findall(r"[a-ząćęłńóśźż0-9]{3,}", t.lower()) for t in texts]
    df = {}
    for ws in tok:
        for w in set(ws):
            df[w] = df.get(w, 0) + 1
    vocab = {w: i for i, w in enumerate(w for w, c in df.items() if 3 <= c <= len(texts) * .3)}
    rows, cols, vals = [], [], []
    n = len(texts)
    for r, ws in enumerate(tok):
        cnt = {}
        for w in ws:
            if w in vocab:
                cnt[w] = cnt.get(w, 0) + 1
        for w, c in cnt.items():
            rows.append(r); cols.append(vocab[w]); vals.append((1 + np.log(c)) * np.log(n / df[w]))
    X = sparse.csr_matrix((vals, (rows, cols)), shape=(n, max(1, len(vocab))), dtype="float32")
    k = min(dim, min(X.shape) - 1)
    if k < 8:
        return np.random.default_rng(0).normal(size=(n, 16)).astype("float32")
    U, s, _ = svds(X, k=k)
    return (U * s).astype("float32")


def run(texts, my, root, log=_log):
    """texts: {key: tekst}; my: {key: ocena}. Zwraca {key: {"ev": [...], "em": [...]}}."""
    import numpy as np
    cdir = os.path.join(root, "emb")
    os.makedirs(cdir, exist_ok=True)
    keys = sorted(texts)
    hs = [hashlib.md5(texts[k].encode("utf-8")).hexdigest()[:16] for k in keys]
    kind = "lsa"
    try:
        cache = {}
        cp = os.path.join(cdir, "vec.npz")
        if os.path.exists(cp):
            z = np.load(cp)
            cache = dict(zip(z["h"].tolist(), z["v"]))
        need = [i for i, h in enumerate(hs) if h not in cache]
        log(f"wektory: w pamięci {len(cache)}, do policzenia {len(need)}")
        if need:
            V = _embed_model([texts[keys[i]] for i in need], cdir)
            for i, v in zip(need, V):
                cache[hs[i]] = v
            keep = set(hs)
            hh = [h for h in cache if h in keep]
            np.savez_compressed(cp, h=np.array(hh), v=np.stack([cache[h] for h in hh]))
        E = np.stack([cache[h] for h in hs]).astype("float32")
        kind = "model"
    except Exception as e:
        log("model językowy niedostępny – używam LSA:", type(e).__name__, str(e)[:150])
        E = _embed_lsa([texts[k] for k in keys])
    E -= E.mean(axis=0)
    E /= np.linalg.norm(E, axis=1, keepdims=True) + 1e-6
    # 8 głównych osi treści
    _, _, Vt = np.linalg.svd(E[np.random.default_rng(1).choice(len(E), min(len(E), 6000), replace=False)], full_matrices=False)
    P = E @ Vt[:8].T
    P = P / (P.std(axis=0) + 1e-6)
    idx = {k: i for i, k in enumerate(keys)}
    rk = [k for k in my if k in idx]
    out = {k: {"ev": [int(round(float(x) * 100)) for x in P[i]]} for k, i in idx.items()}
    if len(rk) < 30:
        log("za mało ocenionych z opisem:", len(rk))
        return out, kind
    ri = np.array([idx[k] for k in rk])
    r = np.array([my[k] for k in rk], dtype="float32")
    c = r - r.mean()
    top, low = r >= 9, r <= 6
    S = E @ E[ri].T                     # (wszystkie × ocenione)
    for j, i in enumerate(ri):
        S[i, j] = -1                    # leave-one-out
    K = 30
    part = np.argpartition(-S, K, axis=1)[:, :K]
    sv = np.take_along_axis(S, part, axis=1).clip(0)
    w = sv ** 2
    knn = (w * c[part]).sum(1) / (w.sum(1) + .05)
    def near(mask):
        if mask.sum() < 3:
            return np.zeros(len(E))
        Sm = S[:, mask]
        k = min(3, Sm.shape[1] - 1)
        return -np.sort(-Sm, axis=1)[:, :k].mean(1)
    nt, nl = near(top), near(low)
    for k, i in idx.items():
        out[k]["em"] = [round(float(knn[i]), 2), round(float(nt[i]), 3), round(float(nl[i]), 3)]
    log(f"gotowe ({kind}): tytułów {len(out)}, Twoich ocen z opisem {len(rk)}")
    return out, kind
