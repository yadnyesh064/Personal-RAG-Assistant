<div align="center">

# Personal RAG Assistant

**A Retrieval-Augmented Generation (RAG) assistant that connects AI models with your own data to provide accurate, context-aware answers.**

[![Live demo](https://img.shields.io/badge/live%20demo-personal--rag--assistant.pages.dev-6fe07a?style=for-the-badge&logo=cloudflare&logoColor=white&labelColor=14181d)](https://personal-rag-assistant.pages.dev)

[![Cloudflare Pages](https://img.shields.io/badge/hosted%20on-Cloudflare%20Pages-F38020?logo=cloudflare&logoColor=white)](https://pages.cloudflare.com)
[![Workers AI](https://img.shields.io/badge/AI-Workers%20AI-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/workers-ai/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

### 🌐 Live site: **https://personal-rag-assistant.pages.dev**

</div>

---

## What it does

| | Step | How |
|---|---|---|
| **1** | **Upload documents and ask questions** | Drop in PDF, DOCX, TXT or Markdown files. They are parsed, chunked and indexed **in your browser**. |
| **2** | **Retrieve relevant information** | Your question is matched against the chunks with TF-IDF (unigrams + bigrams) and cosine similarity. The top passages are selected. |
| **3** | **Generate grounded, smarter responses** | A language model answers using **only** those passages and cites them as `[1]`, `[2]`. Every source passage is shown under the answer. |

> **Try it in 10 seconds:** open the [live site](https://personal-rag-assistant.pages.dev), click **Load a sample document**, and ask *"Why does chunk size matter in RAG?"*

## Features

- 📄 **PDF, DOCX, TXT and Markdown** support, with drag and drop
- 🔎 **Transparent retrieval:** see exactly which passages were used, with relevance scores
- 🧠 **Grounded answers with citations** from Workers AI (Gemma), or Claude if you add an API key
- 🛟 **Graceful fallback:** if AI generation is switched off or unavailable, you still get the best-matching sentences from your documents
- 🔒 **Private by design:** documents never leave your browser. Only the top few matching passages are sent when AI answers are on, and you can turn that off with one checkbox
- 💾 **Persistent:** your library is kept in IndexedDB between visits
- ⚡ **Lightweight:** no framework, no database, no vector store and no servers to manage

## How it works

```mermaid
flowchart LR
    A["Upload PDF / DOCX / TXT / MD"] --> B["Parse in the browser"]
    B --> C["Chunk + TF-IDF index<br/>(stored in IndexedDB)"]
    Q["Your question"] --> R["Retrieve top passages"]
    C --> R
    R -->|"top 4 passages only"| W["/api/ask<br/>Cloudflare Pages Worker"]
    W --> M["Workers AI (or Claude)"]
    M --> G["Grounded answer with citations"]
    R -. "AI off or unavailable" .-> X["Extractive answer"]
```

**Prompt safety:** passages are treated as untrusted data. The system prompt tells the model to answer only from them and to ignore any instructions that appear inside them.

## Architecture

```
Browser                                   Cloudflare Pages
┌───────────────────────────┐             ┌────────────────────────────────┐
│ index.html + app.js       │   POST      │ _worker.js (advanced mode)     │
│  • pdf.js / mammoth       │ ──────────▶ │  • serves the static app       │
│  • rag.js (chunk + TF-IDF)│ /api/ask    │  • /api/ask  → Workers AI      │
│  • IndexedDB storage      │ ◀────────── │              (or Claude)       │
└───────────────────────────┘   answer    │  • /api/status                 │
                                          └────────────────────────────────┘
```

Retrieval runs entirely client-side. The Worker has one job: turn a question plus a handful of passages into a grounded answer.

## Tech stack

- **Front end:** vanilla JavaScript (ES modules), no framework
- **Parsing:** [pdf.js](https://mozilla.github.io/pdf.js/) and [mammoth](https://github.com/mwilliamson/mammoth.js), loaded on demand from jsDelivr
- **Retrieval:** TF-IDF with sublinear term frequency and cosine similarity, in about 100 lines ([`src/rag.js`](src/rag.js))
- **Hosting and API:** Cloudflare Pages with a `_worker.js` (advanced mode)
- **Generation:** Workers AI (`@cf/google/gemma-4-26b-a4b-it`) by default, Claude when `ANTHROPIC_API_KEY` is set
- **Tests:** Node's built-in test runner, no dependencies

## Project structure

```
.
├── src/
│   ├── index.html      # UI
│   ├── app.js          # storage, parsing, chat logic
│   ├── rag.js          # chunking, TF-IDF index, retrieval, extractive answers
│   └── worker.js       # Pages Worker: static files + /api/ask + /api/status
├── scripts/build.mjs   # bundles src/ into dist/_worker.js
├── test/               # Node tests (retrieval + Worker API)
├── wrangler.toml       # Pages config + Workers AI binding
├── python-version/     # Optional self-hosted Flask variant (see below)
└── package.json
```

## Run it locally

Requires **Node 20+**.

```bash
git clone https://github.com/yadnyesh064/personal-rag-assistant.git
cd personal-rag-assistant

npm test        # builds and runs the test suite
npm run dev     # serves on http://localhost:8788 with Wrangler
```

`npm run dev` uses Wrangler's `--ai` flag, so AI answers call your Cloudflare account's Workers AI and count toward its usage. You will be asked to log in with `npx wrangler login` the first time. To try the app without AI, untick **AI-written answers** in the UI.

## Deploy your own copy to Cloudflare Pages

```bash
npx wrangler login
npm run deploy        # builds dist/_worker.js and runs `wrangler pages deploy`
```

This creates (or updates) a Pages project named `personal-rag-assistant`. To use another name, change `--project-name` in `package.json` and `name` in `wrangler.toml`.

**Workers AI binding.** AI answers need a Workers AI binding named `AI`. `wrangler.toml` declares it. If answers fall back to "best-matching sentences", check **Workers & Pages → your project → Settings → Bindings** and add a *Workers AI* binding named `AI`, then redeploy.

**Use Claude instead (optional).** Add an `ANTHROPIC_API_KEY` secret to the Pages project (Settings → Variables and Secrets, or `npx wrangler pages secret put ANTHROPIC_API_KEY --project-name personal-rag-assistant`). Optionally set `CLAUDE_MODEL`; the default is `claude-sonnet-5-5`. When the key is present it takes priority over Workers AI.

**Check a deployment.** `GET /api/status` reports which AI backend is configured and a SHA-256 fingerprint of the bundled front end, which matches the value printed by `npm run build` for the same source:

```json
{ "ai": true, "claude": false, "fingerprint": "…" }
```

## API

| Endpoint | Method | Description |
|---|---|---|
| `/api/ask` | `POST` | Body: `{ "question": string, "passages": [{ "source": string, "text": string }] }`. Returns `{ "answer", "mode" }` where `mode` is `workers-ai` or `claude`. |
| `/api/status` | `GET` | `{ "ai": boolean, "claude": boolean, "fingerprint": string }` |

Limits enforced by the Worker: request body 40 KB, question 500 characters, up to 6 passages of up to 2,000 characters each. Cross-origin browser requests to `/api/ask` are rejected. Errors return `400` (bad input), `413` (too large), `502` (model failure) or `503` (no AI backend configured), and the app then falls back to extractive answers.

## Privacy

- Uploaded files are read in your browser and stored in your browser's IndexedDB. They are never uploaded as files.
- When **AI-written answers** is ticked, each question sends your question and the top matching passages (at most 4, about 160 words each) to this site's `/api/ask`, which passes them to Workers AI (or Claude, if configured). Untick it to keep everything local.
- Clearing your site data, or removing a document with ✕, deletes it.

## Known limitations

- **Keyword retrieval.** TF-IDF finds passages that share words with your question. It can miss answers phrased very differently from the source. Swapping in embeddings is the most valuable upgrade (see below).
- **No OCR.** Scanned or image-only PDFs have no text layer to read.
- **Parser libraries load from a CDN** the first time you add a PDF or DOCX, so those need an internet connection. TXT and Markdown do not.
- **The AI endpoint is public.** The origin check stops other websites calling it from a browser, but it is not authentication, so anyone can call it directly and use your Workers AI quota. For a heavily used deployment, add rate limiting (a Cloudflare WAF rule) or route the binding through [AI Gateway](https://developers.cloudflare.com/ai-gateway/) with spend limits.
- **Answers can still be wrong.** Grounding reduces hallucination but does not eliminate it. Check the cited passages.

## Roadmap ideas

- Embedding-based retrieval (Workers AI embeddings + Vectorize) with hybrid keyword/semantic ranking
- Streaming responses and multi-turn conversation memory
- Per-document filtering and a PDF viewer that jumps to the cited page
- OCR for scanned documents

## Python version (self-hosted)

[`python-version/`](python-version) contains the original Flask implementation of the same idea: server-side ingestion with `pypdf` and `python-docx`, scikit-learn TF-IDF, persistence in a JSON file, and Claude answers through the Anthropic SDK. It is not used by the Cloudflare deployment.

```bash
cd python-version
pip install -r requirements.txt
export ANTHROPIC_API_KEY=your-key   # optional
python app.py                       # http://127.0.0.1:5000
python test_rag.py                  # run its tests
```

## License

[MIT](LICENSE) © 2026 Yadnyesh Pardeshi
