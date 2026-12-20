import test from "node:test";
import assert from "node:assert/strict";
import { chunkText, buildIndex, search, extractiveAnswer } from "../src/rag.js";

const SAMPLE =
  ("The Eiffel Tower was completed in 1889 and stands 330 metres tall in Paris. " +
   "It was designed by the engineering firm of Gustave Eiffel. " +
   "Python is a popular programming language created by Guido van Rossum. ").repeat(3) +
  " Bananas are rich in potassium and are grown in tropical climates.";

const indexOf = (text, source = "facts.txt") => buildIndex(chunkText(text, 40, 10).map(t => ({ source, text: t })));

test("chunking produces overlapping windows within the size limit", () => {
  const chunks = chunkText("word ".repeat(500), 100, 20);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(c => c.split(" ").length <= 100));
  assert.deepEqual(chunkText("   "), []);
});

test("retrieval ranks the relevant chunk first", () => {
  const hits = search(indexOf(SAMPLE), "Who created Python?");
  assert.ok(hits.length > 0);
  assert.match(hits[0].text, /Guido/);
  assert.equal(hits[0].source, "facts.txt");
  assert.ok(hits[0].score > 0 && hits[0].score <= 1);
});

test("extractive answer quotes the matching sentence with a citation", () => {
  const q = "How tall is the Eiffel Tower?";
  const answer = extractiveAnswer(q, search(indexOf(SAMPLE), q));
  assert.match(answer, /330 metres/);
  assert.match(answer, /\[\d\]/);
});

test("no match returns nothing", () => {
  assert.deepEqual(search(indexOf(SAMPLE), "zzzqqq xylophone"), []);
  assert.deepEqual(search(buildIndex([]), "anything"), []);
});

test("multiple documents keep their source names", () => {
  const index = buildIndex([
    ...chunkText("Cats are small carnivorous mammals that purr.", 40, 10).map(text => ({ source: "cats.txt", text })),
    ...chunkText("Rust is a systems language focused on memory safety.", 40, 10).map(text => ({ source: "rust.txt", text })),
  ]);
  assert.equal(search(index, "memory safety language")[0].source, "rust.txt");
  assert.equal(search(index, "purr mammals")[0].source, "cats.txt");
});
