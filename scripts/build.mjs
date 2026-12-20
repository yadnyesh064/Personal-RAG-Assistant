// Bundles src/ into dist/_worker.js (Cloudflare Pages advanced mode).
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATIC = { "/index.html": "src/index.html", "/app.js": "src/app.js", "/rag.js": "src/rag.js" };

const files = {};
for (const [route, path] of Object.entries(STATIC)) files[route] = readFileSync(join(root, path), "utf8");

const worker = readFileSync(join(root, "src/worker.js"), "utf8");
if (!worker.includes("/*__FILES__*/ {}")) throw new Error("FILES placeholder missing in src/worker.js");
const out = worker.replace("/*__FILES__*/ {}", () => JSON.stringify(files)); // replacer fn: no `$` pattern expansion

mkdirSync(join(root, "dist"), { recursive: true });
writeFileSync(join(root, "dist/_worker.js"), out);

// Same fingerprint the worker reports at /api/status, so a deployment can be checked against its source.
const fp = createHash("sha256")
  .update(Object.keys(files).sort().map(k => k + "\n" + files[k] + "\n").join(""))
  .digest("hex");
console.log(`Built dist/_worker.js (${(out.length / 1024).toFixed(1)} KB)`);
console.log(`fingerprint ${fp}`);
