"""Core RAG logic: ingest documents, retrieve relevant chunks, generate grounded answers."""
import json
import os
import re
import threading
import uuid
from pathlib import Path

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

SUPPORTED = {".txt", ".md", ".pdf", ".docx"}
MODEL = os.environ.get("CLAUDE_MODEL", "claude-sonnet-5-5")


# ---------- Loading ----------
def extract_text(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in {".txt", ".md"}:
        return path.read_text(encoding="utf-8", errors="ignore")
    if ext == ".pdf":
        from pypdf import PdfReader
        return "\n".join((p.extract_text() or "") for p in PdfReader(str(path)).pages)
    if ext == ".docx":
        import docx
        return "\n".join(p.text for p in docx.Document(str(path)).paragraphs)
    raise ValueError(f"Unsupported file type: {ext}")


# ---------- Chunking ----------
def chunk_text(text: str, size: int = 160, overlap: int = 40):
    """Split text into overlapping word windows."""
    words = text.split()
    if not words:
        return []
    step = max(size - overlap, 1)
    chunks = []
    for start in range(0, len(words), step):
        piece = words[start:start + size]
        if piece:
            chunks.append(" ".join(piece))
        if start + size >= len(words):
            break
    return chunks


def split_sentences(text: str):
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if len(s.strip()) > 20]


# ---------- Store ----------
class RAGStore:
    def __init__(self, data_dir="data"):
        self.dir = Path(data_dir)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.index_file = self.dir / "index.json"
        self.lock = threading.Lock()
        self.docs = {}    # doc_id -> {"name", "chunks"}
        self.chunks = []  # {"id", "doc_id", "source", "text"}
        self._vec = None
        self._matrix = None
        self._load()

    # persistence
    def _load(self):
        if self.index_file.exists():
            data = json.loads(self.index_file.read_text())
            self.docs, self.chunks = data["docs"], data["chunks"]
            self._rebuild()

    def _save(self):
        self.index_file.write_text(json.dumps({"docs": self.docs, "chunks": self.chunks}))

    def _rebuild(self):
        if not self.chunks:
            self._vec = self._matrix = None
            return
        self._vec = TfidfVectorizer(stop_words="english", ngram_range=(1, 2), sublinear_tf=True)
        self._matrix = self._vec.fit_transform([c["text"] for c in self.chunks])

    # documents
    def add_document(self, name: str, text: str) -> dict:
        pieces = chunk_text(text)
        if not pieces:
            raise ValueError("No readable text found in document.")
        doc_id = uuid.uuid4().hex[:8]
        with self.lock:
            self.docs[doc_id] = {"name": name, "chunks": len(pieces)}
            self.chunks += [
                {"id": f"{doc_id}-{i}", "doc_id": doc_id, "source": name, "text": t}
                for i, t in enumerate(pieces)
            ]
            self._rebuild()
            self._save()
        return {"id": doc_id, "name": name, "chunks": len(pieces)}

    def delete_document(self, doc_id: str) -> bool:
        with self.lock:
            if doc_id not in self.docs:
                return False
            del self.docs[doc_id]
            self.chunks = [c for c in self.chunks if c["doc_id"] != doc_id]
            self._rebuild()
            self._save()
            return True

    def list_documents(self):
        return [{"id": k, **v} for k, v in self.docs.items()]

    # retrieval
    def retrieve(self, query: str, k: int = 4, min_score: float = 0.05):
        if self._vec is None:
            return []
        sims = cosine_similarity(self._vec.transform([query]), self._matrix).ravel()
        ranked = sims.argsort()[::-1][:k]
        return [
            {**self.chunks[i], "score": round(float(sims[i]), 3)}
            for i in ranked if sims[i] >= min_score
        ]


# ---------- Generation ----------
def _claude_answer(question: str, hits: list):
    """Grounded generation with Claude. Returns None if no API key / SDK."""
    if not os.environ.get("ANTHROPIC_API_KEY"):
        return None
    try:
        import anthropic
    except ImportError:
        return None
    context = "\n\n".join(f"[{i+1}] (source: {h['source']})\n{h['text']}" for i, h in enumerate(hits))
    prompt = (
        "Answer the question using ONLY the numbered context passages below. "
        "Cite passages like [1], [2]. If the context does not contain the answer, "
        "say you couldn't find it in the uploaded documents.\n\n"
        f"Context:\n{context}\n\nQuestion: {question}"
    )
    msg = anthropic.Anthropic().messages.create(
        model=MODEL, max_tokens=700, messages=[{"role": "user", "content": prompt}]
    )
    return "".join(b.text for b in msg.content if getattr(b, "text", None))


def _extractive_answer(question: str, hits: list) -> str:
    """Offline fallback: pick the best-matching sentences from retrieved chunks."""
    q_terms = set(re.findall(r"\w+", question.lower()))
    scored = []
    for n, h in enumerate(hits, 1):
        for s in split_sentences(h["text"]):
            overlap = len(q_terms & set(re.findall(r"\w+", s.lower())))
            if overlap:
                scored.append((overlap, n, s))
    scored.sort(key=lambda x: -x[0])
    top = scored[:3] or [(0, 1, split_sentences(hits[0]["text"])[0] if split_sentences(hits[0]["text"]) else hits[0]["text"][:300])]
    return " ".join(f"{s} [{n}]" for _, n, s in top)


def answer(store: RAGStore, question: str, k: int = 4) -> dict:
    hits = store.retrieve(question, k=k)
    if not hits:
        return {
            "answer": "I couldn't find anything relevant in your uploaded documents.",
            "sources": [], "mode": "none",
        }
    text = None
    try:
        text = _claude_answer(question, hits)
    except Exception as e:  # network/key problems fall back gracefully
        print("Claude call failed, using extractive fallback:", e)
    mode = "claude" if text else "extractive"
    text = text or _extractive_answer(question, hits)
    return {
        "answer": text,
        "mode": mode,
        "sources": [
            {"n": i + 1, "source": h["source"], "score": h["score"], "text": h["text"]}
            for i, h in enumerate(hits)
        ],
    }
