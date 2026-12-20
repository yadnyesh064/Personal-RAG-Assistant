import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const { default: worker } = await import("../dist/_worker.js");
const BASE = "https://example.test";
const post = (body, headers = {}) =>
  new Request(BASE + "/api/ask", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const valid = { question: "What is 2+2?", passages: [{ source: "math.txt", text: "Two plus two equals four." }] };
const aiEnv = (reply) => ({ AI: { run: async (model, input) => { aiEnv.last = { model, input }; return reply; } } });

test("serves the app and static modules with correct types", async () => {
  for (const [path, type] of [["/", "text/html"], ["/app.js", "text/javascript"], ["/rag.js", "text/javascript"]]) {
    const r = await worker.fetch(new Request(BASE + path), {});
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get("content-type"), new RegExp(type));
  }
  assert.match(await (await worker.fetch(new Request(BASE + "/"), {})).text(), /Personal/);
});

test("unknown paths 404 and prototype keys are not served", async () => {
  assert.equal((await worker.fetch(new Request(BASE + "/nope"), {})).status, 404);
  assert.equal((await worker.fetch(new Request(BASE + "/constructor"), {})).status, 404);
  assert.equal((await worker.fetch(new Request(BASE + "/", { method: "POST" }), {})).status, 405);
});

test("status reports bindings and a source fingerprint", async () => {
  const j = await (await worker.fetch(new Request(BASE + "/api/status"), aiEnv({}))).json();
  assert.equal(j.ai, true);
  assert.equal(j.claude, false);
  assert.match(j.fingerprint, /^[0-9a-f]{64}$/);
  const none = await (await worker.fetch(new Request(BASE + "/api/status"), {})).json();
  assert.equal(none.ai, false);
});

test("fingerprint matches the build script's calculation from src/", async () => {
  const files = { "/index.html": "src/index.html", "/app.js": "src/app.js", "/rag.js": "src/rag.js" };
  const text = Object.keys(files).sort().map(k => k + "\n" + readFileSync(files[k], "utf8") + "\n").join("");
  const expected = createHash("sha256").update(text).digest("hex");
  const j = await (await worker.fetch(new Request(BASE + "/api/status"), {})).json();
  assert.equal(j.fingerprint, expected);
});

test("ask uses Workers AI and returns the answer (OpenAI-style and legacy shapes)", async () => {
  let r = await worker.fetch(post(valid), aiEnv({ choices: [{ message: { content: "Four [1]" } }] }));
  assert.deepEqual(await r.json(), { answer: "Four [1]", mode: "workers-ai" });
  assert.equal(aiEnv.last.model, "@cf/google/gemma-4-26b-a4b-it");
  assert.match(aiEnv.last.input.messages[1].content, /\[1\] \(source: math\.txt\)/);
  assert.match(aiEnv.last.input.messages[0].content, /untrusted/);
  r = await worker.fetch(post(valid), aiEnv({ response: "Four" }));
  assert.equal((await r.json()).answer, "Four");
});

test("ask prefers Claude when ANTHROPIC_API_KEY is set", async () => {
  const realFetch = globalThis.fetch;
  let seen;
  globalThis.fetch = async (url, init) => { seen = { url, init }; return new Response(JSON.stringify({ content: [{ type: "text", text: "Four [1]" }] })); };
  try {
    const r = await worker.fetch(post(valid), { ANTHROPIC_API_KEY: "k", AI: { run: async () => { throw new Error("should not run"); } } });
    assert.deepEqual(await r.json(), { answer: "Four [1]", mode: "claude" });
    assert.equal(seen.url, "https://api.anthropic.com/v1/messages");
    assert.equal(seen.init.headers["x-api-key"], "k");
    assert.equal(JSON.parse(seen.init.body).model, "claude-sonnet-5-5");
  } finally { globalThis.fetch = realFetch; }
});

test("ask validates input and limits", async () => {
  assert.equal((await worker.fetch(post("not json"), aiEnv({}))).status, 400);
  assert.equal((await worker.fetch(post({ question: "", passages: valid.passages }), aiEnv({}))).status, 400);
  assert.equal((await worker.fetch(post({ question: "q", passages: [] }), aiEnv({}))).status, 400);
  assert.equal((await worker.fetch(post("x".repeat(40001)), aiEnv({}))).status, 413);
  assert.equal((await worker.fetch(new Request(BASE + "/api/ask"), aiEnv({}))).status, 405);
});

test("ask caps the number of passages and their length", async () => {
  const many = { question: "q", passages: Array.from({ length: 20 }, () => ({ source: "s", text: "y".repeat(1000) })) };
  assert.equal((await worker.fetch(post(many), aiEnv({ response: "ok" }))).status, 200);
  assert.equal((aiEnv.last.input.messages[1].content.match(/\(source: s\)/g) || []).length, 6);

  const long = { question: "q", passages: [{ source: "s", text: "z".repeat(10000) }] };
  assert.equal((await worker.fetch(post(long), aiEnv({ response: "ok" }))).status, 200);
  const prompt = aiEnv.last.input.messages[1].content;
  assert.equal((prompt.match(/z/g) || []).length, 2000);
});

test("ask rejects cross-origin browser requests", async () => {
  const r = await worker.fetch(post(valid, { origin: "https://evil.example" }), aiEnv({ response: "x" }));
  assert.equal(r.status, 403);
  const ok = await worker.fetch(post(valid, { origin: BASE }), aiEnv({ response: "x" }));
  assert.equal(ok.status, 200);
});

test("ask degrades cleanly when no AI is configured or the model fails", async () => {
  assert.equal((await worker.fetch(post(valid), {})).status, 503);
  const failing = { AI: { run: async () => { throw new Error("boom"); } } };
  assert.equal((await worker.fetch(post(valid), failing)).status, 502);
  assert.equal((await worker.fetch(post(valid), aiEnv({ choices: [{ message: { content: "" } }] }))).status, 502);
});
