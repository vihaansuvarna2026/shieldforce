/* Shield Force — on-device AI model for the message scanner.
   A linear classifier trained on labelled scam and genuine messages (English, Hinglish and
   Indian languages). It reads the whole message: words, word pairs, letter patterns (so
   spelling tricks and Indian scripts still match) and the shape of the message (links,
   phone numbers, UPI IDs, amounts, capitals, pressure), and returns the probability that
   the message is a scam, with the phrases that weighed most. Nothing leaves the phone.
   The weights live in js/scan-model.js (made by scripts/ml/train.py). */
(function (root) {
  "use strict";

  const BUCKETS = 1 << 20;

  // FNV-1a over UTF-16 code units, the same in the trainer (which calls this file through Node)
  function hash(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0) % BUCKETS;
  }

  const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|in|net|org|co|xyz|top|club|online|site|buzz|icu|link|info|live|vip|shop|cc|me|ly|gl)\b(?:\/[^\s<>"']*)?/gi;
  const UPI_RE = /\b[a-z0-9._-]{2,}@[a-z]{2,}\b/gi;
  const MOBILE_RE = /(?:\+?91[\s-]?)?\b[6-9][\dx]{4}[\s-]?[\dx]{5}\b/gi;
  const TOLLFREE_RE = /\b1800[\s-]?\d{3}[\s-]?\d{3,4}\b|\b1930\b|\b14\d{3}\b/g;
  const AMOUNT_RE = /(?:₹|\brs\.?|\binr)\s?[\d,]+(?:\.\d+)?|\b[\d,]+(?:\.\d+)?\s?(?:rs|rupees|lakh|lakhs|crore|cr|k)\b/gi;
  const LETTER = /[\p{L}\p{M}\p{N}]/u;

  function normalize(text) {
    let t = String(text || "").normalize("NFKC").replace(/[*_~`]/g, " ");
    const marks = [];
    const tag = (re, name, keep) => {
      t = t.replace(re, (m) => { marks.push([name, keep ? keep(m) : null]); return ` ${name} `; });
    };
    tag(URL_RE, "zurl", (m) => m.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0]);
    tag(UPI_RE, "zupi");
    tag(TOLLFREE_RE, "ztollfree");
    tag(MOBILE_RE, "zmobile");
    tag(AMOUNT_RE, "zamount");
    t = t.toLowerCase().replace(/\d+/g, "0");
    return { t, marks };
  }

  function words(t) {
    const out = []; let cur = "";
    for (const ch of t) {
      if (LETTER.test(ch)) cur += ch;
      else { if (cur) out.push(cur); cur = ""; if (/[!?₹@]/.test(ch)) out.push(ch); }
    }
    if (cur) out.push(cur);
    return out;
  }

  // features as { key: count }; keys are readable so the model can explain itself
  function features(text) {
    const raw = String(text || "");
    const { t, marks } = normalize(raw);
    const f = new Map();
    const add = (k, v = 1) => f.set(k, (f.get(k) || 0) + v);
    const ws = words(t).filter((w) => w !== "0");
    for (let i = 0; i < ws.length; i++) {
      add("w:" + ws[i]);
      if (i + 1 < ws.length) add("b:" + ws[i] + " " + ws[i + 1]);
      if (i + 2 < ws.length) add("t:" + ws[i] + " " + ws[i + 1] + " " + ws[i + 2]);
      const w = ws[i];
      if (w.length >= 3 && !w.startsWith("z")) {
        const p = " " + w + " ";
        for (let n = 3; n <= 5; n++) for (let j = 0; j + n <= p.length; j++) add("c:" + p.slice(j, j + n), 0.3);
      }
    }
    // the shape of the message
    for (const [name, host] of marks) {
      add("s:" + name);
      if (host) {
        const parts = host.split(".");
        add("s:tld." + parts[parts.length - 1]);
        if (/\.(gov|nic)\.in$/.test(host)) add("s:govdomain");
        for (const p of host.split(/[.-]/)) if (p.length > 2) add("d:" + p);
        if (host.split(/[.-]/).length > 3) add("s:longdomain");
      }
    }
    const letters = raw.replace(/[^A-Za-z]/g, "");
    const caps = letters.length > 20 ? raw.replace(/[^A-Z]/g, "").length / letters.length : 0;
    if (caps > 0.5) add("s:shouting"); else if (caps > 0.25) add("s:manycaps");
    const bang = (raw.match(/!/g) || []).length;
    if (bang >= 3) add("s:bang3"); else if (bang) add("s:bang");
    if (/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(raw)) add("s:emoji");
    const n = ws.length;
    add(n < 12 ? "s:short" : n < 40 ? "s:medium" : n < 90 ? "s:long" : "s:verylong");
    if (/[\u0900-\u0DFF\u0600-\u06FF\u0A00-\u0AFF]/.test(raw)) add("s:indicscript");
    add("s:bias");
    return f;
  }

  function vector(text) {
    const f = features(text); let norm = 0;
    for (const v of f.values()) norm += v * v;
    norm = Math.sqrt(norm) || 1;
    const out = [];
    for (const [k, v] of f) out.push([k, hash(k), v / norm]);
    return out;
  }

  function predict(text, model) {
    model = model || root.SF_SCAN_MODEL;
    if (!model) return null;
    const W = model.w;
    let z = model.b;
    const parts = [];
    for (const [k, h, v] of vector(text)) {
      const w = W[h];
      if (w) { z += w * v; parts.push([k, w * v]); }
    }
    const p = 1 / (1 + Math.exp(-z));
    // the readable words and phrases that pushed most towards "scam"
    const seen = new Set();
    const STOP = /^(to|the|a|an|and|or|of|on|in|at|for|is|are|be|you|your|my|me|i|we|our|it|this|that|with|from|by|as|hi|hello|dear|sir|madam|ji|hai|ka|ki|ke|ko|se|me|aap|apna|apne|please|pls|kindly|will|can|has|have|was|now|now|all|any|not|no|do|get|here|there)$/;
    const useful = (k) => { const ws = k.slice(2).split(" "); return ws.some((w) => w.length > 2 && !STOP.test(w)) && !STOP.test(ws[0]) && !STOP.test(ws[ws.length - 1]); };
    const why = parts.filter(([k, c]) => c > 0 && /^[wbt]:/.test(k) && !/\bz(url|upi|mobile|amount|tollfree)\b/.test(k) && useful(k))
      .sort((a, b) => b[1] - a[1]).map(([k]) => k.slice(2))
      .filter((p) => { if ([...seen].some((s) => s.includes(p) || p.includes(s))) return false; seen.add(p); return true; })
      .slice(0, 4);
    return { p, why };
  }

  root.SF_SCAN_AI = { features, vector, predict, hash, BUCKETS };
  if (typeof module !== "undefined" && module.exports) module.exports = root.SF_SCAN_AI;
})(typeof window !== "undefined" ? window : globalThis);
