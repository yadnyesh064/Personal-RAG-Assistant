import { chunkText, buildIndex, search, extractiveAnswer } from "./rag.js";

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/";
const MAMMOTH = "https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js";

const SAMPLE = {
  name: "about-rag.txt",
  text: `Retrieval-Augmented Generation, or RAG, is a technique that gives a language model access to external knowledge at question time. Instead of relying only on what the model memorized during training, a RAG system first retrieves relevant passages from a document collection and then asks the model to answer using those passages.
A typical RAG pipeline has three stages. First, documents are split into chunks, often a few hundred words each with some overlap so that sentences are not cut off from their context. Second, the chunks are indexed so they can be searched quickly. Search can use keyword scoring such as TF-IDF or BM25, or dense vector embeddings that capture meaning. Third, the top matching chunks are placed in the prompt and the model writes an answer that cites them.
RAG reduces hallucination because the model is told to answer only from the supplied passages. It also keeps answers current without retraining, since updating the knowledge base is as simple as adding or removing documents. Private data stays under the owner's control because it is only retrieved when needed.
Chunk size matters. Chunks that are too small lose context, while chunks that are too large dilute the relevance score and waste prompt space. Overlap between neighbouring chunks helps preserve meaning across boundaries.
TF-IDF stands for term frequency and inverse document frequency. It scores a word higher when it appears often in a chunk but rarely across the whole collection, which makes distinctive words count the most. Cosine similarity then compares the query with each chunk.`,
};

// ---------- storage (IndexedDB, with in-memory fallback) ----------
let persist = true, docs = [], index = null;
const open = () => new Promise((res, rej) => {
  const r = indexedDB.open("rag-assistant", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("docs", { keyPath: "id" });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function db(mode, fn) {
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction("docs", mode), req = fn(t.objectStore("docs"));
    t.oncomplete = () => res(req.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
async function loadDocs() {
  try { docs = (await db("readonly", s => s.getAll())) || []; } catch { persist = false; }
}
async function saveDoc(doc) {
  docs.push(doc);
  if (persist) try { await db("readwrite", s => s.put(doc)); } catch { persist = false; }
}
async function removeDoc(id) {
  docs = docs.filter(d => d.id !== id);
  if (persist) try { await db("readwrite", s => s.delete(id)); } catch { persist = false; }
  refresh();
}
window.removeDoc = removeDoc;

function refresh() {
  index = buildIndex(docs.flatMap(d => d.chunks.map(text => ({ docId: d.id, source: d.name, text }))));
  $("docs").innerHTML = docs.length
    ? docs.map(d => `<div class="doc"><div>${esc(d.name)}<small>${d.chunks.length} chunks</small></div>
        <button title="Remove" aria-label="Remove ${esc(d.name)}" onclick="removeDoc('${esc(d.id)}')">✕</button></div>`).join("")
    : '<div class="note">No documents yet.</div>';
}

// ---------- parsing ----------
const loadScript = src => new Promise((res, rej) => {
  const s = document.createElement("script");
  s.src = src; s.onload = res; s.onerror = () => rej(new Error("Could not load parser library"));
  document.head.appendChild(s);
});

async function extractText(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  if (ext === "txt" || ext === "md") return file.text();
  if (ext === "pdf") {
    const pdfjs = await import(PDFJS + "pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.mjs";
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const content = await (await pdf.getPage(i)).getTextContent();
      pages.push(content.items.map(it => it.str).join(" "));
    }
    return pages.join("\n");
  }
  if (ext === "docx") {
    if (!window.mammoth) await loadScript(MAMMOTH);
    return (await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
  }
  throw new Error("unsupported file type (use PDF, DOCX, TXT or MD)");
}

async function addDocument(name, text) {
  const chunks = chunkText(text);
  if (!chunks.length) throw new Error("no readable text found");
  await saveDoc({ id: crypto.randomUUID(), name, chunks, added: Date.now() });
}

async function upload(files) {
  const errors = [];
  $("err").textContent = "Indexing…";
  for (const f of files) {
    try { await addDocument(f.name, await extractText(f)); }
    catch (e) { errors.push(`${f.name}: ${e.message || e}`); }
  }
  $("err").textContent = errors.join(" | ");
  refresh();
}

// ---------- UI wiring ----------
$("drop").onclick = () => $("file").click();
$("drop").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("file").click(); } };
$("file").onchange = e => { upload([...e.target.files]); e.target.value = ""; };
["dragover", "dragenter"].forEach(ev => $("drop").addEventListener(ev, e => { e.preventDefault(); $("drop").classList.add("over"); }));
["dragleave", "drop"].forEach(ev => $("drop").addEventListener(ev, e => { e.preventDefault(); $("drop").classList.remove("over"); }));
$("drop").addEventListener("drop", e => upload([...e.dataTransfer.files]));
$("sample").onclick = async () => { await addDocument(SAMPLE.name, SAMPLE.text); refresh(); $("q").value = "Why does chunk size matter in RAG?"; $("q").focus(); };

function addMsg(cls, html) {
  const d = document.createElement("div");
  d.className = "msg " + cls; d.innerHTML = html;
  $("chat").appendChild(d); $("chat").scrollTop = 1e9;
  return d;
}

const MODE_NOTE = {
  "workers-ai": "Answer written by Workers AI from your retrieved passages.",
  claude: "Answer written by Claude from your retrieved passages.",
  extractive: "Showing the best-matching sentences from your documents (AI answers are off or unavailable).",
  none: "",
};

async function generate(question, hits) {
  if (!$("ai").checked) return null;
  try {
    const r = await fetch("/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question, passages: hits.map(h => ({ source: h.source, text: h.text })) }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    return j.answer ? { answer: j.answer, mode: j.mode } : null;
  } catch { return null; }
}

$("form").onsubmit = async e => {
  e.preventDefault();
  const q = $("q").value.trim();
  if (!q) return;
  $("q").value = ""; $("send").disabled = true;
  addMsg("user", esc(q));
  const bubble = addMsg("bot", "Searching your documents…");
  const hits = search(index, q, 4);
  if (!hits.length) {
    bubble.textContent = docs.length
      ? "I couldn't find anything relevant in your uploaded documents."
      : "Add a document first, then I can answer questions about it.";
    $("mode").textContent = "";
  } else {
    bubble.textContent = "Writing an answer…";
    const gen = await generate(q, hits);
    const answer = gen ? gen.answer : extractiveAnswer(q, hits);
    const mode = gen ? gen.mode : "extractive";
    bubble.innerHTML = esc(answer) + '<div class="src">Sources' + hits.map((h, i) =>
      `<details><summary>[${i + 1}] ${esc(h.source)} · score ${h.score}</summary><p>${esc(h.text)}</p></details>`).join("") + "</div>";
    $("mode").textContent = MODE_NOTE[mode] || "";
    $("chat").scrollTop = 1e9;
  }
  $("send").disabled = false; $("q").focus();
};

await loadDocs();
refresh();
