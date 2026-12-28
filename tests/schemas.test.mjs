import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { countHangulChars } from "../src/grading.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const LEMMA_ID_RE = /^[\uAC00-\uD7A3]+(#[a-z0-9_]+)?$/;
const TOKEN_LEMMA_ID_RE = /^(P:)?[\uAC00-\uD7A3]+(#[a-z0-9_]+)?$/;
const STRUCTURE_ID_RE = /^s[0-4]_(part|pred|conn|mod|aux|voice|quote|disc|phon)_[a-z0-9_]+$/;
const VALID_TYPES = new Set(["decoding", "sentence", "passage", "story"]);
const VALID_STAGES = new Set(["S0", "S1", "S2", "S3", "S4"]);

function validateWordEntry(w, seenIds) {
  assert.equal(typeof w.id, "string");
  assert.match(w.id, LEMMA_ID_RE, "Invalid lemma id: " + w.id);
  assert.equal(w.id, w.id.normalize("NFC"), "Lemma id must be NFC: " + w.id);
  assert.ok(!seenIds.has(w.id), "Duplicate lemma id: " + w.id);
  seenIds.add(w.id);

  assert.equal(typeof w.ko, "string");
  assert.equal(w.ko, w.ko.normalize("NFC"), "ko must be NFC: " + w.ko);
  assert.equal(typeof w.rom, "string");
  assert.equal(typeof w.en, "string");
  assert.equal(typeof w.pos, "string");
  assert.equal(typeof w.unit, "number");
}

function validateContentItem(item, seenIds, wordIdSet) {
  assert.equal(typeof item.id, "string");
  assert.ok(!seenIds.has(item.id), "Duplicate item id: " + item.id);
  seenIds.add(item.id);

  assert.ok(VALID_TYPES.has(item.type), "Invalid type: " + item.type);
  assert.ok(VALID_STAGES.has(item.stage), "Invalid stage: " + item.stage);
  assert.equal(typeof item.isProbeOnly, "boolean");
  assert.equal(typeof item.charCount, "number");

  if (item.ko) {
    assert.equal(item.ko, item.ko.normalize("NFC"), "item.ko must be NFC: " + item.id);
    assert.equal(item.charCount, countHangulChars(item.ko), "charCount mismatch on " + item.id);
  }

  assert.ok(Array.isArray(item.targetLemmaIds));
  assert.ok(Array.isArray(item.allLemmaIds));
  assert.ok(Array.isArray(item.structureIds));

  for (const id of [...item.targetLemmaIds, ...item.allLemmaIds]) {
    assert.match(id, LEMMA_ID_RE, "Invalid lemmaId " + id + " in " + item.id);
    if (wordIdSet) {
      assert.ok(wordIdSet.has(id), "Unknown lemmaId " + id + " in " + item.id);
    }
  }

  if (Array.isArray(item.properNounIds)) {
    for (const pid of item.properNounIds) {
      assert.match(pid, /^(P:)?[\uAC00-\uD7A3]+$/, "Invalid properNounId " + pid);
    }
  }

  for (const sid of item.structureIds) {
    assert.match(sid, STRUCTURE_ID_RE, "Invalid structureId " + sid + " in " + item.id);
  }

  if (Array.isArray(item.tokens)) {
    for (const tok of item.tokens) {
      assert.equal(typeof tok.surface, "string");
      assert.match(tok.lemmaId, TOKEN_LEMMA_ID_RE, "Invalid token lemmaId " + tok.lemmaId);
      if (tok.structureId) {
        assert.match(tok.structureId, STRUCTURE_ID_RE, "Invalid token structureId " + tok.structureId);
      }
    }
  }

  if (item.type === "story") {
    assert.ok(Array.isArray(item.sentences) && item.sentences.length > 0);
    assert.ok(Array.isArray(item.questions) && item.questions.length === 5, "Story must have 5 MCQs");
    for (const q of item.questions) {
      assert.equal(q.kind, "mcq");
      assert.ok(Array.isArray(q.choices) && q.choices.length === 4, "MCQ must have 4 choices");
      assert.ok(q.choices.some((c) => c.id === q.answerId), "answerId must match a choice");
      if (q.targetLemmaId) assert.match(q.targetLemmaId, LEMMA_ID_RE);
      if (q.structureId) assert.match(q.structureId, STRUCTURE_ID_RE);
    }
  }
}

test("data/words.json matches words schema (140 NFC unique lemmas)", () => {
  const words = JSON.parse(fs.readFileSync(path.join(ROOT, "data/words.json"), "utf8"));
  assert.equal(words.length, 140);
  const seen = new Set();
  for (const w of words) validateWordEntry(w, seen);
});

test("data/content.json matches ContentItem schema and all lemmaIds exist in data/words.json", () => {
  const words = JSON.parse(fs.readFileSync(path.join(ROOT, "data/words.json"), "utf8"));
  const wordIds = new Set(words.map((w) => w.id));
  const items = JSON.parse(fs.readFileSync(path.join(ROOT, "data/content.json"), "utf8"));
  assert.equal(items.length, 194);
  const seen = new Set();
  for (const item of items) validateContentItem(item, seen, wordIds);
});

test("data/stories.json has valid v1.1 container and stageTargets", () => {
  const payload = JSON.parse(fs.readFileSync(path.join(ROOT, "data/stories.json"), "utf8"));
  assert.equal(payload.version, 1);
  assert.deepEqual(payload.stageTargets, { S1: 800, S2: 1000, S3: 1700, S4: 2500 });
  assert.ok(Array.isArray(payload.stories));
});

test("Curriculum v1.1 sample fixture validates cleanly against locked schema contract", () => {
  const sample = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/curriculum-v1.1-sample.json"), "utf8"));
  const seenWords = new Set();
  for (const w of sample.sampleWords) validateWordEntry(w, seenWords);
  const seenItems = new Set();
  for (const item of sample.items) validateContentItem(item, seenItems, null);
});

test("Imported Pack: data/s1-words-batch1.json (240 lemmas) validates cleanly", () => {
  const pack = JSON.parse(fs.readFileSync(path.join(ROOT, "data/s1-words-batch1.json"), "utf8"));
  assert.equal(pack.words.length, 240);
  const seen = new Set();
  for (const w of pack.words) validateWordEntry(w, seen);
});

test("Imported Pack: data/s0-decoding.json (150 items: 120 core + 30 probes) validates cleanly", () => {
  const pack = JSON.parse(fs.readFileSync(path.join(ROOT, "data/s0-decoding.json"), "utf8"));
  assert.equal(pack.items.length, 150);
  assert.equal(pack.items.filter((i) => i.isProbeOnly).length, 30);
  const seen = new Set();
  for (const item of pack.items) validateContentItem(item, seen, null);
});

test("Imported Pack: data/s1-sentences-heungbu-bridge.json (243 items: 213 core + 30 probes) validates cleanly", () => {
  const wordsPack = JSON.parse(fs.readFileSync(path.join(ROOT, "data/s1-words-batch1.json"), "utf8"));
  const wordIds = new Set(wordsPack.words.map((w) => w.id));
  const pack = JSON.parse(fs.readFileSync(path.join(ROOT, "data/s1-sentences-heungbu-bridge.json"), "utf8"));
  assert.equal(pack.items.length, 243);
  assert.equal(pack.items.filter((i) => i.isProbeOnly).length, 30);
  const seen = new Set();
  for (const item of pack.items) validateContentItem(item, seen, wordIds);
});

test("Imported Pack: data/s1-heungbu-ep1-3.json (3 serialized episodes, 15 MCQs) validates cleanly", () => {
  const wordsPack = JSON.parse(fs.readFileSync(path.join(ROOT, "data/s1-words-batch1.json"), "utf8"));
  const wordIds = new Set(wordsPack.words.map((w) => w.id));
  const pack = JSON.parse(fs.readFileSync(path.join(ROOT, "data/s1-heungbu-ep1-3.json"), "utf8"));
  assert.equal(pack.arcId, "s1-arc-heungbu");
  assert.equal(pack.items.length, 3);
  const seen = new Set();
  let mcqTotal = 0;
  for (const ep of pack.items) {
    validateContentItem(ep, seen, wordIds);
    assert.equal(ep.arcId, "s1-arc-heungbu");
    assert.equal(ep.totalChapters, 3);
    mcqTotal += ep.questions.length;
  }
  assert.equal(mcqTotal, 15);
});
