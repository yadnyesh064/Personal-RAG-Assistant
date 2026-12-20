# Personal-RAG-Assistant<div align="center">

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
