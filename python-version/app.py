"""Flask API + web UI for the Personal RAG Assistant."""
import os
import tempfile
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory
from werkzeug.utils import secure_filename

import rag_engine as rag

BASE = Path(__file__).parent
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 25 * 1024 * 1024  # 25 MB
store = rag.RAGStore(os.environ.get("RAG_DATA_DIR", BASE / "data"))


@app.get("/")
def index():
    return send_from_directory(BASE, "index.html")


@app.get("/api/documents")
def documents():
    return jsonify(store.list_documents())


@app.post("/api/upload")
def upload():
    results, errors = [], []
    for f in request.files.getlist("files"):
        name = secure_filename(f.filename or "")
        if Path(name).suffix.lower() not in rag.SUPPORTED:
            errors.append(f"{f.filename}: unsupported type (use PDF, DOCX, TXT or MD)")
            continue
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / name
            f.save(path)
            try:
                results.append(store.add_document(name, rag.extract_text(path)))
            except Exception as e:
                errors.append(f"{name}: {e}")
    return jsonify({"added": results, "errors": errors}), (200 if results or not errors else 400)


@app.delete("/api/documents/<doc_id>")
def delete(doc_id):
    return (jsonify({"ok": True}) if store.delete_document(doc_id)
            else (jsonify({"error": "not found"}), 404))


@app.post("/api/ask")
def ask():
    body = request.get_json(silent=True) or {}
    question = (body.get("question") or "").strip()
    if not question:
        return jsonify({"error": "Question is required."}), 400
    return jsonify(rag.answer(store, question, k=int(body.get("k", 4))))


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", 5000)), debug=False)
