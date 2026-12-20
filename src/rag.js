// Core RAG logic. Runs in the browser and in Node tests: chunking, TF-IDF retrieval, extractive answers.

const STOP = new Set(
  ("a an the and or but if then of to in on at by for with from as is are was were be been being it its this that " +
   "these those i you he she we they them his her our your their my me do does did have has had not no so than too " +
   "very can could should would will just about into over under again also which who whom what when where why how " +
   "there here").split(" ")
);

export function tokenize(text) {
  return (String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(t => t.length > 1 && !STOP.has(t));
}

// Unigrams + bigrams (bigrams built from stop-word-filtered tokens).
function termsOf(text) {
  const t = tokenize(text), out = t.slice();
  for (let i = 0; i < t.length - 1; i++) out.push(t[i] + " " + t[i + 1]);
  return out;
}

/** Split text into overlapping word windows. */
export function chunkText(text, size = 160, overlap = 40) {
  const words = String(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const step = Math.max(size - overlap, 1), chunks = [];
  for (let start = 0; start < words.length; start += step) {
    chunks.push(words.slice(start, start + size).join(" "));
    if (start + size >= words.length) break;
  }
  return chunks;
}

export function splitSentences(text) {
  return text.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(s => s.length > 20);
}

/** Build a TF-IDF index. chunks: [{source, text, ...}] */
export function buildIndex(chunks) {
  const N = chunks.length, df = new Map(), tfs = [];
  for (const c of chunks) {
    const tf = new Map();
    for (const t of termsOf(c.text)) tf.set(t, (tf.get(t) || 0) + 1);
    tfs.push(tf);
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  }
  const idf = new Map();
  for (const [t, d] of df) idf.set(t, Math.log((1 + N) / (1 + d)) + 1);
  const vecs = tfs.map(tf => {
    const v = new Map();
    let n = 0;
    for (const [t, c] of tf) { const w = (1 + Math.log(c)) * idf.get(t); v.set(t, w); n += w * w; }
    n = Math.sqrt(n) || 1;
    for (const [t, w] of v) v.set(t, w / n);
    return v;
  });
  return { chunks, idf, vecs };
}

/** Return the top-k chunks by cosine similarity, with a score. */
export function search(index, query, k = 4, minScore = 0.05) {
  if (!index || !index.chunks.length) return [];
  const tf = new Map();
  for (const t of termsOf(query)) if (index.idf.has(t)) tf.set(t, (tf.get(t) || 0) + 1);
  if (!tf.size) return [];
  const q = new Map();
  let n = 0;
  for (const [t, c] of tf) { const w = (1 + Math.log(c)) * index.idf.get(t); q.set(t, w); n += w * w; }
  n = Math.sqrt(n) || 1;
  return index.vecs
    .map((v, i) => { let s = 0; for (const [t, w] of q) { const x = v.get(t); if (x) s += (x * w) / n; } return [i, s]; })
    .filter(([, s]) => s >= minScore)
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map(([i, s]) => ({ ...index.chunks[i], score: Math.round(s * 1000) / 1000 }));
}

/** Offline fallback: best-matching sentences from the retrieved chunks, cited as [n]. */
export function extractiveAnswer(question, hits) {
  const qTerms = new Set(tokenize(question));
  const scored = [];
  hits.forEach((h, i) => {
    for (const s of splitSentences(h.text)) {
      const overlap = tokenize(s).filter(t => qTerms.has(t)).length;
      if (overlap) scored.push([overlap, i + 1, s]);
    }
  });
  scored.sort((a, b) => b[0] - a[0]);
  const top = scored.slice(0, 3);
  if (!top.length) return `${hits[0].text.slice(0, 300)}… [1]`;
  return top.map(([, n, s]) => `${s} [${n}]`).join(" ");
}
