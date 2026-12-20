import io
import os
import tempfile

os.environ.pop("ANTHROPIC_API_KEY", None)  # test offline mode
os.environ["RAG_DATA_DIR"] = tempfile.mkdtemp()

import rag_engine as rag
from app import app

SAMPLE = (
    "The Eiffel Tower was completed in 1889 and stands 330 metres tall in Paris. "
    "It was designed by the engineering firm of Gustave Eiffel. "
    "Python is a popular programming language created by Guido van Rossum. "
) * 3 + " Bananas are rich in potassium and are grown in tropical climates."


def test_chunking():
    chunks = rag.chunk_text("word " * 500, size=100, overlap=20)
    assert len(chunks) > 1 and all(len(c.split()) <= 100 for c in chunks)


def test_retrieve_and_answer():
    store = rag.RAGStore(tempfile.mkdtemp())
    store.add_document("facts.txt", SAMPLE)
    hits = store.retrieve("Who created Python?")
    assert hits and "Guido" in hits[0]["text"]
    out = rag.answer(store, "How tall is the Eiffel Tower?")
    assert out["sources"] and "330" in out["answer"]


def test_no_match():
    store = rag.RAGStore(tempfile.mkdtemp())
    store.add_document("facts.txt", SAMPLE)
    assert rag.answer(store, "zzzqqq xylophone")["mode"] == "none"


def test_persistence_and_delete():
    d = tempfile.mkdtemp()
    s1 = rag.RAGStore(d)
    doc = s1.add_document("a.txt", SAMPLE)
    assert len(rag.RAGStore(d).list_documents()) == 1
    assert s1.delete_document(doc["id"]) and not s1.list_documents()


def test_http_flow():
    c = app.test_client()
    r = c.post("/api/upload", data={"files": (io.BytesIO(SAMPLE.encode()), "facts.txt")},
               content_type="multipart/form-data")
    assert r.status_code == 200 and r.json["added"]
    r = c.post("/api/ask", json={"question": "What is bananas rich in?"})
    assert "potassium" in r.json["answer"]
    assert c.post("/api/upload", data={"files": (io.BytesIO(b"x"), "a.exe")},
                  content_type="multipart/form-data").status_code == 400


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn(); print("PASS", name)
