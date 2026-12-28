import test from "node:test";
import assert from "node:assert/strict";
import {
  COLD_START_SEC_PER_CHAR,
  TWELVE_HOURS_MS,
  TWENTY_FOUR_HOURS_MS,
  fluencyThreshold,
  isFluentRead,
  predictRecall,
  isOverdue,
  evaluateBacklogGuard,
  applyIntervalFuzz,
  sm2Review,
  applyBridgeCompletion,
  scoreSlotPriority,
  buildUpfrontSession,
  currentSessionItemId,
  advanceActiveSession,
  applyResult
} from "../src/engine.js";
import { createPracticeController, createStoryReadingTimer } from "../src/state.js";

test("v1.2.1 cold-start secPerChar defaults and fast-reader fluency floor", () => {
  assert.equal(COLD_START_SEC_PER_CHAR.S0.fluent, 1.00);
  assert.equal(COLD_START_SEC_PER_CHAR.S1.fluent, 1.33);
  assert.equal(COLD_START_SEC_PER_CHAR.S2.fluent, 0.92);
  assert.equal(COLD_START_SEC_PER_CHAR.S3.fluent, 0.71);
  assert.equal(COLD_START_SEC_PER_CHAR.S4.fluent, 0.55);

  // n < 25 uses stageFluentDefault alone
  assert.equal(fluencyThreshold("S1", [0.4, 0.5, 0.6]), 1.33);

  // Very fast reader (rolling p40 = 0.50 < 1.33) still gets floor of 1.33 (no self-penalty!)
  const fastSamples = Array.from({ length: 30 }, () => 0.50);
  assert.equal(fluencyThreshold("S1", fastSamples), 1.33);
  assert.equal(isFluentRead(1.10, "S1", fastSamples), true);

  // Slower reader (rolling p40 = 2.00) is capped at 1.25 * 1.33
  const slowSamples = Array.from({ length: 30 }, () => 2.00);
  assert.equal(fluencyThreshold("S1", slowSamples), 1.25 * 1.33);
});

test("v1.2.1 <12h interval-compounding lock and non-due passive-exposure guard", () => {
  const t0 = 1700000000000;
  const word = {
    id: "물", ko: "물", exposures: 0, correct: 0, wrong: 0,
    reps: 0, consecutive: 0, ef: 2.5, interval: 0, dueAt: 0,
    lastReviewedAt: 0, distinctContextIds: [], status: "learning", fragile: false
  };

  // First review advances interval to 1d
  const r1 = sm2Review(word, 4, null, { nowMs: t0, contextId: "sent-1", skipFuzz: true });
  assert.equal(r1.intervalCompounded, true);
  assert.equal(word.interval, 1);
  assert.equal(word.reps, 1);

  // Re-encounter 4 hours later (<12h) logs contextId + exposure but does NOT compound interval
  const r2 = sm2Review(word, 5, null, { nowMs: t0 + 4 * 3600 * 1000, contextId: "sent-2", skipFuzz: true });
  assert.equal(r2.compoundingLocked, true);
  assert.equal(word.interval, 1);
  assert.equal(word.reps, 1);
  assert.deepEqual(word.distinctContextIds, ["sent-1", "sent-2"]);

  // Known, non-due lemma riding along in a grammar-targeted sentence (elapsed < 0.5 * interval)
  const knownWord = {
    id: "책", ko: "책", exposures: 5, correct: 5, wrong: 0,
    reps: 3, consecutive: 3, ef: 2.5, interval: 10,
    lastReviewedAt: t0, dueAt: t0 + 10 * 86400000,
    distinctContextIds: [], status: "mastered", fragile: false
  };
  const r3 = sm2Review(knownWord, 4, null, {
    nowMs: t0 + 2 * 86400000, // 2d < 5d (0.5 * 10d)
    contextId: "gram-1",
    isGrammarTargetedRideAlong: true,
    skipFuzz: true
  });
  assert.equal(r3.passiveExposureOnly, true);
  assert.equal(knownWord.interval, 10);
  assert.equal(knownWord.reps, 3);
});

test("v1.2.1 3-tier bridge stability (1d/2d/5d) + ±15% fuzz", () => {
  const t0 = 1700000000000;
  const stats = {};
  const written = applyBridgeCompletion(stats, {
    "씨앗": [{ ok: true, hintsUsed: false, fluent: true, contextId: "b1" }, { ok: true, hintsUsed: false, fluent: true, contextId: "b2" }],
    "제비": [{ ok: true, hintsUsed: false, fluent: false, contextId: "b3" }, { ok: true, hintsUsed: false, fluent: false, contextId: "b4" }],
    "박#gourd": [{ ok: true, hintsUsed: true, fluent: false, contextId: "b5" }]
  }, t0, () => 0.5); // 0.5 -> fuzz factor 1.0

  assert.equal(written["씨앗"].baseInterval, 5);
  assert.equal(written["씨앗"].interval, 5);
  assert.equal(written["씨앗"].reps, 1);

  assert.equal(written["제비"].baseInterval, 2);
  assert.equal(written["제비"].interval, 2);
  assert.equal(written["제비"].reps, 1);

  assert.equal(written["박#gourd"].baseInterval, 1);
  assert.equal(written["박#gourd"].interval, 1);
  assert.equal(stats["박#gourd"].fragile, true);

  // Verify ±15% fuzz bounds on interval >= 2d
  assert.equal(applyIntervalFuzz(10, () => 0.0), 9); // 8.5 -> 9
  assert.equal(applyIntervalFuzz(10, () => 1.0), 12); // 11.5 -> 12
});

test("v1.2.1 overdue rule (predictedR < 0.85 || now - dueAt >= 24h) and backlog guard > 75", () => {
  const t0 = 1700000000000;
  // Just became due (2h past dueAt, interval 10d -> elapsed 10.08d, predictedR ~ 0.899 >= 0.85) -> NOT overdue!
  const dueToday = { exposures: 3, interval: 10, lastReviewedAt: t0 - 10 * 86400000, dueAt: t0 - 2 * 3600 * 1000 };
  assert.equal(isOverdue(dueToday, t0), false);

  // 25h past dueAt -> strictly overdue!
  const past24h = { exposures: 3, interval: 10, lastReviewedAt: t0 - 11 * 86400000, dueAt: t0 - (TWENTY_FOUR_HOURS_MS + 3600000) };
  assert.equal(isOverdue(past24h, t0), true);

  // 76 overdue items triggers backlog guard with allowOptInBridge: true
  const bigStats = {};
  for (let i = 0; i < 76; i++) {
    bigStats["단어" + i] = { ...past24h };
  }
  const bg = evaluateBacklogGuard(bigStats, t0);
  assert.equal(bg.triggered, true);
  assert.equal(bg.overdueCount, 76);
  assert.equal(bg.reviewRatio, 0.90);
  assert.equal(bg.allowOptInBridge, true);
});

test("v1.2.2 grammar-weighted slotPriority (1.15 * structureUrgency) + 0.15 scaffold bonus", () => {
  const t0 = 1700000000000;
  const wordStats = {
    "물": { exposures: 5, interval: 20, lastReviewedAt: t0 - 86400000, dueAt: t0 + 19 * 86400000, status: "mastered", fragile: false }
  };
  const structureStats = {
    "s1_part_eseo_action_place": { exposures: 2, correct: 1, wrong: 1, status: "fragile", fragile: true, last12Results: [true, false], distinctLemmas: ["물"] }
  };
  const item = {
    id: "s1-gram-1",
    type: "sentence",
    targetLemmaIds: ["물"],
    allLemmaIds: ["물"],
    structureIds: ["s1_part_eseo_action_place"]
  };
  const scored = scoreSlotPriority(item, wordStats, structureStats, t0);
  assert.equal(scored.structureUrgency, 1.0);
  assert.equal(scored.scaffoldBonus, 0.25);
  assert.ok(scored.priority >= 1.15 + 0.15);
  assert.equal(scored.isGrammarTargeted, true);
});

test("v1.2.2 Option B upfront session queue immutability & SRS-isolated Review Missed recap (max 2 tries)", () => {
  const items = Array.from({ length: 10 }, (_, i) => ({
    id: "item-" + i,
    type: "sentence",
    stage: "S1",
    isProbeOnly: false,
    ko: "문장" + i,
    en: "Sentence " + i,
    topic: "t" + (i % 4),
    targetLemmaIds: ["단어" + i],
    allLemmaIds: ["단어" + i],
    structureIds: ["s1_part_slug_" + (i % 5)]
  }));

  const sess = buildUpfrontSession({ mode: "drill", items, maxItems: 3, nowMs: 1700000000000 });
  assert.equal(sess.mainQueue.length, 3);
  const originalQueue = sess.mainQueue.slice();

  // Miss slot 0, pass slot 1, pass slot 2
  const id0 = currentSessionItemId(sess);
  const s0 = advanceActiveSession(sess, id0, false);
  assert.equal(s0.mutateSrs, true);
  assert.deepEqual(sess.mainQueue, originalQueue); // immutable!

  advanceActiveSession(sess, currentSessionItemId(sess), true);
  advanceActiveSession(sess, currentSessionItemId(sess), true);

  // Should transition to Review Missed recap with [id0]
  assert.equal(sess.phase, "recap");
  assert.deepEqual(sess.recapQueue, [id0]);

  // Miss in recap -> appends once more (try 1 -> try 2), SRS-isolated!
  const r1 = advanceActiveSession(sess, id0, false);
  assert.equal(r1.isRecap, true);
  assert.equal(r1.mutateSrs, false);
  assert.equal(sess.recapQueue.length, 2);

  // Verify applyResult with isRecap: true does NOT mutate word
  const words = [{ id: "단어0", ko: "단어0", exposures: 1, interval: 1, reps: 0 }];
  const res = applyResult(words, ["단어0"], true, { isRecap: true });
  assert.equal(res.skippedForRecap, true);
  assert.equal(words[0].exposures, 1);

  // Second miss in recap hits max 2 tries -> completes cleanly (no infinite loop!)
  const r2 = advanceActiveSession(sess, id0, false);
  assert.equal(r2.isRecap, true);
  assert.equal(sess.phase, "completed");
});

test("visibilitychange timer pause/resume and 60s story idle timeout", () => {
  let clock = 10000;
  const ctrl = createPracticeController({
    pickSentence: () => ({ id: "s1", type: "sentence", ko: "물", en: "water" }),
    now: () => clock
  });
  ctrl.advanceQuestion();
  clock += 4000; // 4s visible
  ctrl.pauseTimer();
  clock += 60000; // 60s hidden in background tab
  ctrl.resumeTimer();
  clock += 3000; // 3s visible
  assert.equal(ctrl.elapsedMs(), 7000);
  assert.equal(ctrl.elapsedSeconds(), 7);

  // Story readingMs timer: caps idle time at 60s
  let sClock = 50000;
  const stTimer = createStoryReadingTimer({ now: () => sClock, idleTimeoutMs: 60000 });
  stTimer.start();
  sClock += 120000; // 2 minutes with zero user activity -> capped at 60s
  const elapsed = stTimer.stop();
  assert.equal(elapsed, 60000);
});

test("v1.2.2a State A/B slotPriority retune and overdue/fragile tier", () => {
  const k = 0.1053605156578263;
  const now = 1700000000000;
  function statForR(R, interval, status) {
    const stability = interval / k;
    const elapsedDays = -Math.log(R) * stability;
    return {
      exposures: 8, correct: 8, wrong: 0, reps: 4, consecutive: 4,
      ef: 2.5, interval,
      dueAt: now + (interval - elapsedDays) * 86400000,
      lastReviewedAt: now - elapsedDays * 86400000,
      status, fragile: false,
      distinctLemmas: ["a", "b", "c", "d", "e"],
      last12Results: Array(12).fill(true)
    };
  }

  const wordStats = {};
  for (let i = 0; i < 100; i++) wordStats["마스터" + i] = statForR(1 - 0.0346666667, 20, "mastered");

  const scaffolds = Array.from({ length: 8 }, (_, i) => ({
    id: "scaffold-" + i,
    type: "sentence",
    stage: "S1",
    isProbeOnly: false,
    ko: "스캐폴드" + i,
    topic: "scaffold-topic-" + i,
    targetLemmaIds: ["마스터" + i],
    allLemmaIds: ["마스터" + i],
    structureIds: ["s1_part_scaffold_" + i]
  }));
  const unseen = Array.from({ length: 8 }, (_, i) => ({
    id: "unseen-" + i,
    type: "sentence",
    stage: "S1",
    isProbeOnly: false,
    ko: "새문장" + i,
    topic: "unseen-topic-" + i,
    targetLemmaIds: ["새단어" + i],
    allLemmaIds: ["새단어" + i],
    structureIds: ["s1_part_unseen_" + i]
  }));

  const aScaffold = scoreSlotPriority(scaffolds[0], wordStats, {}, now);
  const aUnseen = scoreSlotPriority(unseen[0], wordStats, {}, now);
  console.log("State A scaffold priority", aScaffold.priority, "unseen priority", aUnseen.priority);
  assert.equal(aScaffold.priority, 1.2327);
  assert.equal(aUnseen.priority, 1.09);
  assert.ok(aScaffold.priority > aUnseen.priority);

  const stateA = buildUpfrontSession({
    mode: "drill",
    items: [...unseen, ...scaffolds],
    wordStats,
    structureStats: {},
    attemptLog: [],
    nowMs: now,
    maxItems: 8
  });
  assert.equal(stateA.mainQueue.length, 8);
  assert.ok(stateA.mainQueue.every((id) => id.startsWith("scaffold-")), "State A queue should be known-vocab grammar scaffolds: " + stateA.mainQueue.join(","));

  const structureStats = {};
  for (let i = 0; i < 8; i++) {
    structureStats["s1_part_scaffold_" + i] = statForR(0.95, 20, "mastered");
    structureStats["s1_part_unseen_" + i] = statForR(0.95, 20, "mastered");
  }
  const bUnseen = scoreSlotPriority(unseen[0], wordStats, structureStats, now);
  const bMastered = scoreSlotPriority(scaffolds[0], wordStats, structureStats, now);
  console.log("State B unseen priority", bUnseen.priority, "mastered priority", bMastered.priority);
  assert.equal(bUnseen.priority, 0.7575);
  assert.equal(bMastered.priority, 0.0627);
  assert.ok(bUnseen.priority > bMastered.priority);

  const stateB = buildUpfrontSession({
    mode: "drill",
    items: [...scaffolds, ...unseen],
    wordStats,
    structureStats,
    attemptLog: [],
    nowMs: now,
    maxItems: 8
  });
  assert.equal(stateB.mainQueue.length, 8);
  assert.ok(stateB.mainQueue.every((id) => id.startsWith("unseen-")), "State B queue should be unseen vocab: " + stateB.mainQueue.join(","));
  assert.notDeepEqual(stateA.mainQueue, stateB.mainQueue);

  const overdueWord = {
    exposures: 4, interval: 2, reps: 2, status: "cycling", fragile: false,
    lastReviewedAt: now - 6 * 86400000,
    dueAt: now - 4 * 86400000
  };
  const fragileWord = {
    exposures: 3, interval: 1, reps: 0, status: "fragile", fragile: true,
    lastReviewedAt: now - 86400000,
    dueAt: now
  };
  const tierStats = { ...wordStats, "밀린단어": overdueWord, "약한단어": fragileWord };
  const overdueItem = {
    id: "overdue-1", type: "sentence", stage: "S1", isProbeOnly: false,
    ko: "밀린문장", topic: "overdue",
    targetLemmaIds: ["밀린단어"], allLemmaIds: ["밀린단어"],
    structureIds: ["s1_part_overdue_one"]
  };
  const fragileItem = {
    id: "fragile-1", type: "sentence", stage: "S1", isProbeOnly: false,
    ko: "약한문장", topic: "fragile",
    targetLemmaIds: ["약한단어"], allLemmaIds: ["약한단어"],
    structureIds: ["s1_part_fragile_one"]
  };
  const overdueScore = scoreSlotPriority(overdueItem, tierStats, {}, now);
  const fragileScore = scoreSlotPriority(fragileItem, tierStats, {}, now);
  assert.equal(overdueScore.tier, 1);
  assert.equal(fragileScore.tier, 1);
  assert.equal(aScaffold.tier, 0);

  const tierQueue = buildUpfrontSession({
    mode: "drill",
    items: [...scaffolds, ...unseen, overdueItem, fragileItem],
    wordStats: tierStats,
    structureStats: {},
    attemptLog: [],
    nowMs: now,
    maxItems: 4
  });
  assert.ok(tierQueue.mainQueue.slice(0, 2).includes("overdue-1"));
  assert.ok(tierQueue.mainQueue.slice(0, 2).includes("fragile-1"));
});

test("v1.2.2a recap freezes correct/total, logs isRecap, leaves SRS untouched, still credits hours", async () => {
  const { applyPracticeScore, creditPracticeHours, applyResult } = await import("../src/engine.js");
  const state = { correct: 4, total: 6, hours: 1, attemptLog: [], wordStats: {} };
  const words = [{ id: "물", ko: "물", exposures: 2, correct: 2, wrong: 0, reps: 1, interval: 1, ef: 2.5, status: "learning" }];
  const before = structuredClone(words[0]);

  const frozen = applyPracticeScore(state, { ok: true, isRecap: true });
  assert.equal(frozen.scoreFrozen, true);
  assert.equal(state.correct, 4);
  assert.equal(state.total, 6);

  const srs = applyResult(words, ["물"], true, { isRecap: true, nowMs: 1700000000000 });
  assert.equal(srs.skippedForRecap, true);
  assert.deepEqual(words[0], before);

  state.attemptLog.push({ itemId: "recap-1", ok: true, isRecap: true });
  assert.equal(state.attemptLog[0].isRecap, true);

  const hoursBefore = state.hours;
  state.hours = creditPracticeHours(state.hours, 120000); // 2 minutes
  assert.ok(state.hours > hoursBefore);
  assert.equal(state.hours, Math.round((1 + 120000 / 3600000) * 10000) / 10000);

  const capped = creditPracticeHours(0, 10 * 60 * 1000); // 10 min capped at 3 min
  assert.equal(capped, Math.round((0.05) * 10000) / 10000);

  const main = applyPracticeScore(state, { ok: true, isRecap: false });
  assert.equal(main.scoreFrozen, false);
  assert.equal(state.correct, 5);
  assert.equal(state.total, 7);
});

test("practice timer caps idle at 60s and pauses while hidden", () => {
  let clock = 0;
  const ctrl = createPracticeController({
    pickSentence: () => ({ id: "s1", type: "sentence", ko: "물", en: "water" }),
    now: () => clock
  });
  ctrl.advanceQuestion();
  clock += 90000; // idle beyond 60s
  assert.equal(ctrl.elapsedMs(), 60000);
  ctrl.recordActivity();
  clock += 5000;
  assert.equal(ctrl.elapsedMs(), 65000);
  ctrl.pauseTimer();
  clock += 120000;
  ctrl.resumeTimer();
  clock += 2000;
  ctrl.recordActivity();
  assert.equal(ctrl.elapsedMs(), 67000);
});
