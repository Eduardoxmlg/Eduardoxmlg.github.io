import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatCharsPerMin,
  formatQueueProgress,
  formatActiveTime,
  recapPromptPrefix,
  showRecapChrome
} from "../src/presentation.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("rounded chars/min display drops the decimal", () => {
  assert.equal(formatCharsPerMin(1524.3), "1,524");
  assert.equal(formatCharsPerMin(4305.3), "4,305");
  assert.equal(formatCharsPerMin(5540.9), "5,541");
  assert.equal(formatCharsPerMin(0), "0");
  assert.equal(formatCharsPerMin(undefined), "0");
});

test("[Review Missed] prefix is not shown, including after recap ends", () => {
  assert.equal(recapPromptPrefix("recap"), "");
  assert.equal(recapPromptPrefix("completed"), "");
  assert.equal(recapPromptPrefix("main"), "");
  assert.equal(showRecapChrome("recap"), true);
  assert.equal(showRecapChrome("completed"), false);
  assert.equal(showRecapChrome("main"), false);
});

test("queue progress drops SRS-isolated jargon and uses Review N / M only during recap", () => {
  const recap = formatQueueProgress({
    phase: "recap",
    recapCursor: 0,
    recapQueue: ["a", "b"],
    cursor: 19,
    mainQueue: new Array(20).fill("x")
  });
  assert.equal(recap, "Review 1 / 2");
  assert.equal(recap.includes("SRS-isolated"), false);

  const done = formatQueueProgress({
    phase: "completed",
    recapCursor: 1,
    recapQueue: ["a", "b"],
    cursor: 19,
    mainQueue: new Array(20).fill("x")
  });
  assert.equal(done, "Batch: 20 / 20");
  assert.equal(done.includes("Review Missed"), false);
});

test("active time is descriptive and has no 200h floor", () => {
  assert.equal(formatActiveTime(0), "0h 0m");
  assert.equal(formatActiveTime(1 / 3600), "0h <1m");
  assert.equal(formatActiveTime(1.5), "1h 30m");
  assert.equal(formatActiveTime(0).includes("200"), false);
});

test("updated Heungbu episodes match the curriculum source and stay schema-shaped", () => {
  const local = fs.readFileSync(path.join(ROOT, "data/s1-heungbu-ep1-3.json"));
  const sourcePath = "/workspace/curriculum-v1.1/s1-heungbu-ep1-3.json";
  if (fs.existsSync(sourcePath)) {
    const source = fs.readFileSync(sourcePath);
    assert.equal(Buffer.compare(local, source), 0);
  }
  const pack = JSON.parse(local.toString("utf8"));
  assert.equal(pack.items.length, 3);
  let mcqs = 0;
  for (const ep of pack.items) {
    assert.equal(ep.questions.length, 5);
    for (const q of ep.questions) {
      mcqs += 1;
      const ids = q.choices.map((c) => c.id);
      assert.equal(ids.includes(q.answerId), true);
      assert.equal(typeof q.explanationEn, "string");
      assert.ok(q.explanationEn.length > 0);
    }
  }
  assert.equal(mcqs, 15);
});

test("Kongjwi and words batch 2 packs are not imported into data/", () => {
  const names = fs.readdirSync(path.join(ROOT, "data"));
  assert.equal(names.includes("s1-words-batch2.json"), false);
  assert.equal(names.includes("s1-sentences-kongjwi-bridge.json"), false);
  assert.equal(names.includes("s1-kongjwi-ep1-3.json"), false);
});

test("learner-facing hour-floor copy is gone from the shell and presentation", () => {
  const files = ["index.html", "src/app.js", "src/presentation.js"];
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    assert.equal(text.includes("/ 200h"), false, file);
    assert.equal(text.includes("20 hours apart"), false, file);
    assert.equal(text.includes("200-hour"), false, file);
    assert.equal(text.includes("[Review Missed]"), false, file);
    assert.equal(text.includes("(SRS-isolated)"), false, file);
  }
});
