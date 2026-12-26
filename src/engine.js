/**
 * Korean Reading Program Engine (Locked Process Engineering v1.2.1 + v1.2.2).
 * - Option B Upfront Pre-Generated Session Queues (immutable mainQueue 1..N + SRS-isolated Review Missed recap)
 * - No fast-skip + Grammar-Weighted Queue Scoring (1.15 * structureUrgency + 0.15 scaffold bonus)
 * - Cold-start secPerChar defaults + fast-reader fluency floor
 * - <12h interval-compounding lock, 3-tier bridge stability (1d/2d/5d) + ±15% fuzz
 * - Non-due lemma passive-exposure guard
 * - Overdue strictly predictedR < 0.85 || now - dueAt >= 24h; backlog guard > 75 (opt-in bridge allowed)
 */

export const WORD_TARGET = 800;
export const HOUR_TARGET = 200;
export const COOLDOWN = 10;
export const BRIDGE_COOLDOWN = 3;
export const DEFAULT_DRILL_QUEUE_SIZE = 20;
export const MAX_BRIDGE_QUEUE_SIZE = 24;
export const MAX_RECAP_TRIES_PER_ITEM = 2;
export const TWELVE_HOURS_MS = 12 * 3600 * 1000;
export const TWENTY_FOUR_HOURS_MS = 24 * 3600 * 1000;
export const BACKLOG_OVERDUE_THRESHOLD = 75;
export const BACKLOG_MIN_REVIEWED = 20;

export const COLD_START_SEC_PER_CHAR = Object.freeze({
  S0: Object.freeze({ fluent: 1.00, fastTrack: 0.85 }),
  S1: Object.freeze({ fluent: 1.33, fastTrack: 1.15 }),
  S2: Object.freeze({ fluent: 0.92, fastTrack: 0.80 }),
  S3: Object.freeze({ fluent: 0.71, fastTrack: 0.60 }),
  S4: Object.freeze({ fluent: 0.55, fastTrack: 0.47 })
});

export const MILESTONES = [
  { id: 1, hours: [0, 20], words: 80, category: "Basics", focus: "Greetings, pronouns, people, core nouns" },
  { id: 2, hours: [20, 40], words: 160, category: "Daily Verbs", focus: "Go, come, eat, drink, see, do, like, sleep" },
  { id: 3, hours: [40, 60], words: 240, category: "Time & Numbers", focus: "Today, tomorrow, days, seasons, counters" },
  { id: 4, hours: [60, 80], words: 320, category: "Food & Cafe", focus: "Meals, drinks, flavors, ordering" },
  { id: 5, hours: [80, 100], words: 400, category: "Places & Travel", focus: "Home, school, city, subway, bus, directions" },
  { id: 6, hours: [100, 120], words: 480, category: "Adjectives", focus: "Big, small, good, bad, fast, slow, feelings" },
  { id: 7, hours: [120, 140], words: 560, category: "Actions & Study", focus: "Read, write, study, work, meet, make, wait" },
  { id: 8, hours: [140, 160], words: 640, category: "Connectors", focus: "And, but, so, together, very, more, always" },
  { id: 9, hours: [160, 180], words: 720, category: "Weather & Home", focus: "Weather, clothes, rooms, hobbies" },
  { id: 10, hours: [180, 200], words: 800, category: "Stories & News", focus: "Short stories, news-style lines, Korean history" }
];

export const SOURCES = {
  ai: "AI practice",
  news: "News-style",
  social: "Social-style",
  story: "Short story",
  history: "History",
  curriculum: "Curriculum"
};

export function hasBatchim(word) {
  const chars = Array.from(String(word || "").normalize("NFC"));
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    const code = chars[i].codePointAt(0);
    if (code >= 0xAC00 && code <= 0xD7A3) return (code - 0xAC00) % 28 !== 0;
  }
  return false;
}

export function blankWord(def) {
  const ko = String(def.ko || "").normalize("NFC");
  return {
    id: String(def.id || ko).normalize("NFC"),
    ko,
    rom: def.rom || "",
    en: def.en || "",
    enVariants: Array.isArray(def.enVariants) ? def.enVariants.slice() : [],
    pos: def.pos || "noun",
    unit: def.unit || 1,
    pol: def.pol ? def.pol.normalize("NFC") : "",
    past: def.past ? def.past.normalize("NFC") : "",
    alt: Array.isArray(def.alt) ? def.alt.map((a) => a.normalize("NFC")) : [],
    count: Boolean(def.count),
    exposures: 0,
    consecutive: 0,
    correct: 0,
    wrong: 0,
    status: "learning",
    ef: 2.5,
    reps: 0,
    interval: 0,
    dueDay: 0,
    dueAt: 0,
    lastDay: 0,
    lastReviewedAt: 0,
    distinctContextIds: [],
    fragile: false
  };
}

export function freshWords(wordDefs) {
  const byId = new Map();
  for (const def of wordDefs || []) {
    const w = blankWord(def);
    if (!byId.has(w.id)) byId.set(w.id, w);
  }
  return [...byId.values()];
}

export function applyWordStats(words, wordStats) {
  const stats = wordStats || {};
  for (const w of words) {
    const s = stats[w.id] || stats[w.ko];
    if (!s) continue;
    w.exposures = s.exposures || 0;
    w.correct = s.correct || 0;
    w.wrong = s.wrong || 0;
    w.reps = s.reps || 0;
    w.consecutive = s.consecutive ?? s.reps ?? 0;
    w.ef = typeof s.ef === "number" ? s.ef : 2.5;
    w.interval = s.interval || 0;
    w.dueAt = s.dueAt || 0;
    w.status = s.status || "learning";
    w.lastDay = s.lastDay || (w.dueAt && w.interval ? Math.round(w.dueAt / 86400000) - w.interval : 0);
    w.dueDay = s.dueDay || (w.lastDay + (w.interval || 0));
    w.lastReviewedAt = s.lastReviewedAt || 0;
    w.distinctContextIds = Array.isArray(s.distinctContextIds) ? s.distinctContextIds.slice() : [];
    w.fragile = Boolean(s.fragile);
  }
}

export function extractWordStats(words) {
  const out = {};
  for (const w of words) {
    if (!w.exposures && !w.fragile) continue;
    out[w.id] = {
      exposures: w.exposures,
      consecutive: w.consecutive,
      correct: w.correct,
      wrong: w.wrong,
      status: w.status,
      ef: w.ef,
      reps: w.reps,
      interval: w.interval,
      dueAt: w.dueAt,
      lastDay: w.lastDay,
      dueDay: w.dueDay,
      lastReviewedAt: w.lastReviewedAt || 0,
      distinctContextIds: Array.isArray(w.distinctContextIds) ? w.distinctContextIds.slice(-30) : [],
      fragile: Boolean(w.fragile)
    };
  }
  return out;
}

export function itemLemmas(item) {
  if (Array.isArray(item.allLemmaIds) && item.allLemmaIds.length) return item.allLemmaIds;
  if (Array.isArray(item.lemmaIds) && item.lemmaIds.length) return item.lemmaIds;
  if (Array.isArray(item.lemmas) && item.lemmas.length) return item.lemmas;
  return [];
}

export function itemTargetLemmas(item) {
  if (Array.isArray(item.targetLemmaIds) && item.targetLemmaIds.length) return item.targetLemmaIds;
  return itemLemmas(item);
}

// --- v1.2.1 Reading Latency & Fluency ---

export function computeReadingMs(doneReadingTs, itemShownTs) {
  return Math.max(0, (Number(doneReadingTs) || 0) - (Number(itemShownTs) || 0) - 500);
}

export function percentile(values, p) {
  if (!values || !values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export function fluencyThreshold(stage, rollingSamples = []) {
  const defaults = COLD_START_SEC_PER_CHAR[stage] || COLD_START_SEC_PER_CHAR.S1;
  const stageFluentDefault = defaults.fluent;
  if (!Array.isArray(rollingSamples) || rollingSamples.length < 25) {
    return stageFluentDefault;
  }
  const rollingP40 = percentile(rollingSamples, 0.40);
  // v1.2.1 Fast-reader fluency floor: prevents rejecting fast readers whose personal p40 beats the stage gate
  return Math.min(1.25 * stageFluentDefault, Math.max(stageFluentDefault, rollingP40));
}

export function isFluentRead(secPerChar, stage, rollingSamples = []) {
  if (!Number.isFinite(secPerChar) || secPerChar <= 0) return false;
  return secPerChar <= fluencyThreshold(stage, rollingSamples);
}

// --- v1.2.1 Recall Prediction, Overdue & Backlog Guard ---

export function predictRecall(skill, nowMs = Date.now()) {
  if (!skill || !skill.exposures) return 0;
  const spanDays = Math.max(1, skill.interval || 1);
  let elapsedDays = 0;
  if (skill.lastReviewedAt) {
    elapsedDays = Math.max(0, (nowMs - skill.lastReviewedAt) / 86400000);
  } else if (skill.dueAt) {
    const lastTs = skill.dueAt - spanDays * 86400000;
    elapsedDays = Math.max(0, (nowMs - lastTs) / 86400000);
  }
  // At elapsed == spanDays, R == 0.90 (-ln(0.90) = 0.1053605156578263)
  const stability = spanDays / 0.1053605156578263;
  return Math.max(0, Math.min(1, Math.exp(-elapsedDays / stability)));
}

export function isOverdue(skill, nowMs = Date.now()) {
  if (!skill || !skill.exposures) return false;
  const predictedR = predictRecall(skill, nowMs);
  if (predictedR < 0.85) return true;
  if (skill.dueAt && (nowMs - skill.dueAt) >= TWENTY_FOUR_HOURS_MS) return true;
  return false;
}

export function evaluateBacklogGuard(wordStats, nowMs = Date.now()) {
  const reviewed = Object.values(wordStats || {}).filter((s) => s && s.exposures > 0);
  const activeReviewedCount = reviewed.length;
  let overdueCount = 0;
  let sumR = 0;
  for (const s of reviewed) {
    if (isOverdue(s, nowMs)) overdueCount += 1;
    sumR += predictRecall(s, nowMs);
  }
  const activeStageMeanR = activeReviewedCount > 0 ? sumR / activeReviewedCount : 1;
  const triggered = activeReviewedCount >= BACKLOG_MIN_REVIEWED &&
    (overdueCount > BACKLOG_OVERDUE_THRESHOLD || activeStageMeanR < 0.85);
  return {
    triggered,
    overdueCount,
    activeReviewedCount,
    activeStageMeanR: Math.round(activeStageMeanR * 1000) / 1000,
    reviewRatio: triggered ? 0.90 : null,
    allowOptInBridge: true
  };
}

// --- v1.2.1 Fuzz, <12h Compounding Lock, Bridge Stability, Passive-Exposure Guard ---

export function applyIntervalFuzz(intervalDays, rng = Math.random) {
  if (intervalDays < 2) return Math.max(1, Math.round(intervalDays));
  const factor = 0.85 + rng() * 0.30; // ±15%
  return Math.max(1, Math.round(intervalDays * factor));
}

export function easeAfter(ef, q) {
  let next = ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  if (next < 1.3) next = 1.3;
  return Math.round(next * 100) / 100;
}

export function gradeAnswer(isCorrect, seconds) {
  if (!isCorrect) return 2;
  if (seconds <= 8) return 5;
  if (seconds <= 20) return 4;
  return 3;
}

export function sm2Review(word, q, day, opts = {}) {
  const nowMs = typeof opts.nowMs === "number" ? opts.nowMs : Date.now();
  const contextId = opts.contextId || null;
  const rng = opts.rng || Math.random;
  const isGrammarTargetedRideAlong = Boolean(opts.isGrammarTargetedRideAlong);

  // Track distinct context IDs even when interval compounding is locked
  if (contextId) {
    word.distinctContextIds = word.distinctContextIds || [];
    if (!word.distinctContextIds.includes(contextId)) {
      word.distinctContextIds.push(contextId);
    }
  }

  // v1.2.2 Non-due lemma passive-exposure guard:
  // Known, non-due lemma riding along in a grammar-targeted sentence (elapsed < 0.5 * interval)
  if (q >= 3 && isGrammarTargetedRideAlong && word.exposures > 0 && word.interval > 0 && word.lastReviewedAt) {
    const elapsedDays = (nowMs - word.lastReviewedAt) / 86400000;
    if (elapsedDays < 0.5 * word.interval) {
      word.exposures += 1;
      word.correct += 1;
      return { passiveExposureOnly: true, intervalCompounded: false };
    }
  }

  // v1.2.1 <12h interval-compounding lock on interval-advancing reviews
  if (q >= 3 && word.exposures > 0 && word.lastReviewedAt && (nowMs - word.lastReviewedAt) < TWELVE_HOURS_MS) {
    word.exposures += 1;
    word.correct += 1;
    return { compoundingLocked: true, intervalCompounded: false };
  }

  let elapsed = null;
  const span = word.interval || 0;
  if (typeof day === "number" && word.exposures) {
    elapsed = day - (typeof word.lastDay === "number" ? word.lastDay : day);
  } else if (word.dueAt && span) {
    elapsed = (nowMs - (word.dueAt - span * 86400000)) / 86400000;
  }
  const late = elapsed != null && span > 0 && elapsed > span * 2;
  const veryLate = elapsed != null && span > 0 && elapsed > span * 4;
  if (late && q > 3) q = 3;
  word.exposures += 1;
  if (q >= 3) {
    word.correct += 1;
    let nextInterval;
    if (veryLate && word.reps >= 2) {
      nextInterval = Math.max(1, word.interval);
    } else if (word.reps <= 0) nextInterval = 1;
    else if (word.reps === 1) nextInterval = 6;
    else nextInterval = Math.max(1, Math.round(word.interval * word.ef));

    word.interval = opts.skipFuzz ? nextInterval : applyIntervalFuzz(nextInterval, rng);
    word.reps += 1;
    word.ef = easeAfter(word.ef, q);
    if (word.fragile && word.reps >= 2) word.fragile = false;
  } else {
    word.wrong += 1;
    word.reps = 0;
    word.interval = 1;
    word.fragile = true;
  }
  word.consecutive = word.reps;
  if (word.reps >= 3 && word.interval >= 15) word.status = "mastered";
  else if (word.reps >= 2) word.status = "cycling";
  else word.status = "learning";
  word.lastReviewedAt = nowMs;
  if (typeof day === "number") {
    word.lastDay = day;
    word.dueDay = day + word.interval;
    word.dueAt = day * 86400000 + word.interval * 86400000;
  } else {
    word.lastDay = Math.floor(nowMs / 86400000);
    word.dueAt = nowMs + word.interval * 86400000;
  }
  return { intervalCompounded: true };
}

export function applyBridgeCompletion(wordStats, bridgePasses, nowMs = Date.now(), rng = Math.random) {
  // v1.2.1 Single SkillState write on bridge completion (reps = 1):
  // 5d (fluent unhinted), 2d (clean unhinted), 1d (any miss or hint), + ±15% fuzz on >= 2d
  const written = {};
  for (const [lemmaId, passes] of Object.entries(bridgePasses || {})) {
    const list = Array.isArray(passes) ? passes : [];
    if (!list.length) continue;
    const anyMissOrHint = list.some((p) => !p.ok || p.hintsUsed);
    const allFluentUnhinted = !anyMissOrHint && list.every((p) => p.fluent);
    const baseInterval = anyMissOrHint ? 1 : (allFluentUnhinted ? 5 : 2);
    const interval = applyIntervalFuzz(baseInterval, rng);
    const existing = wordStats[lemmaId] || {
      exposures: 0, consecutive: 0, correct: 0, wrong: 0, status: "learning",
      ef: 2.5, reps: 0, interval: 0, dueAt: 0, lastDay: 0, dueDay: 0,
      lastReviewedAt: 0, distinctContextIds: [], fragile: false
    };
    existing.exposures += list.length;
    existing.correct += list.filter((p) => p.ok).length;
    existing.wrong += list.filter((p) => !p.ok).length;
    existing.reps = anyMissOrHint ? 0 : 1;
    existing.consecutive = existing.reps;
    existing.interval = interval;
    existing.status = "learning";
    existing.fragile = anyMissOrHint;
    existing.lastReviewedAt = nowMs;
    existing.lastDay = Math.floor(nowMs / 86400000);
    existing.dueDay = existing.lastDay + interval;
    existing.dueAt = nowMs + interval * 86400000;
    for (const p of list) {
      if (p.contextId && !existing.distinctContextIds.includes(p.contextId)) {
        existing.distinctContextIds.push(p.contextId);
      }
    }
    wordStats[lemmaId] = existing;
    written[lemmaId] = { baseInterval, interval, reps: existing.reps };
  }
  return written;
}

export function applyStructureResult(structureStats, structureIds, lemmaIds, isCorrect, nowMs = Date.now()) {
  for (const sid of structureIds || []) {
    const s = structureStats[sid] || {
      exposures: 0, correct: 0, wrong: 0, status: "learning",
      interval: 0, dueAt: 0, lastReviewedAt: 0, last12Results: [], distinctLemmas: [],
      fragile: false, lastSeenAt: 0
    };
    s.exposures += 1;
    if (isCorrect) s.correct += 1;
    else {
      s.wrong += 1;
      s.fragile = true;
      s.status = "fragile";
    }
    s.last12Results = [...(s.last12Results || []), Boolean(isCorrect)].slice(-12);
    for (const lid of lemmaIds || []) {
      if (!s.distinctLemmas.includes(lid)) s.distinctLemmas.push(lid);
    }
    const acc = s.last12Results.length
      ? s.last12Results.filter(Boolean).length / s.last12Results.length
      : 0;
    if (isCorrect && s.last12Results.length >= 4 && acc >= 0.85 && s.distinctLemmas.length >= 4) {
      s.fragile = false;
      s.status = "mastered";
    } else if (isCorrect && s.status !== "fragile") {
      s.status = "learning";
    }
    s.lastReviewedAt = nowMs;
    s.lastSeenAt = nowMs;
    s.interval = isCorrect ? Math.max(1, (s.interval || 1) * 2) : 1;
    s.dueAt = nowMs + s.interval * 86400000;
    structureStats[sid] = s;
  }
}

export function applyResult(words, lemmas, isCorrect, ctx = {}) {
  if (ctx.isRecap) {
    // v1.2.2 SRS Isolation: Recap passes NEVER compound SRS intervals or mutate mastery counters
    return { skippedForRecap: true };
  }
  const quality = typeof ctx.quality === "number" ? ctx.quality : (isCorrect ? 4 : 2);
  const day = typeof ctx.day === "number" ? ctx.day : null;
  const targetSet = new Set(ctx.targetLemmaIds || lemmas || []);
  for (const id of lemmas || []) {
    const w = words.find((x) => x.id === id || x.ko === id);
    if (!w) continue;
    if (typeof w.ef !== "number") w.ef = 2.5;
    sm2Review(w, quality, day, {
      nowMs: ctx.nowMs,
      contextId: ctx.contextId,
      rng: ctx.rng,
      skipFuzz: ctx.skipFuzz,
      isGrammarTargetedRideAlong: Boolean(ctx.isGrammarTargeted) && !targetSet.has(id)
    });
  }
  return { skippedForRecap: false };
}

// --- v1.2.2 Grammar-Weighted Scoring & Option B Upfront Queue Builder ---

export function computeLemmaUrgency(lemmaIds, wordStats, nowMs = Date.now()) {
  const ids = lemmaIds && lemmaIds.length ? lemmaIds : [];
  if (!ids.length) return 0;
  let maxUrgency = 0;
  for (const id of ids) {
    const s = wordStats?.[id];
    let u = 0;
    if (!s || !s.exposures) {
      u = 0.75; // new lemma
    } else if (s.fragile) {
      u = 1.00;
    } else {
      const r = predictRecall(s, nowMs);
      if (isOverdue(s, nowMs)) u = Math.min(1.0, 0.85 + (0.85 - Math.min(0.85, r)));
      else if (s.dueAt && s.dueAt <= nowMs) u = 0.70;
      else if (s.status === "learning") u = 0.55;
      else u = Math.max(0, 1 - r);
    }
    if (u > maxUrgency) maxUrgency = u;
  }
  return maxUrgency;
}

export function computeStructureUrgency(structureIds, structureStats, nowMs = Date.now()) {
  const ids = structureIds && structureIds.length ? structureIds : [];
  if (!ids.length) return 0;
  let maxUrgency = 0;
  for (const sid of ids) {
    const s = structureStats?.[sid];
    let u = 0;
    if (!s || !s.exposures || s.status === "new") {
      u = 0.85;
    } else if (s.fragile || s.status === "fragile") {
      u = 1.00;
    } else {
      const acc = s.last12Results && s.last12Results.length
        ? s.last12Results.filter(Boolean).length / s.last12Results.length
        : 0;
      const distinctCount = s.distinctLemmas ? s.distinctLemmas.length : 0;
      if (acc < 0.85 || distinctCount < 4 || isOverdue(s, nowMs)) {
        u = 0.85;
      } else if (s.status === "learning") {
        u = 0.60;
      } else {
        u = Math.max(0, 1 - predictRecall(s, nowMs));
      }
    }
    if (u > maxUrgency) maxUrgency = u;
  }
  return maxUrgency;
}

function skillIsFragileOrOverdue(skill, nowMs) {
  if (!skill) return false;
  if (skill.fragile || skill.status === "fragile") return true;
  if (!skill.exposures) return false;
  return isOverdue(skill, nowMs);
}

export function isPriorityTier1(item, wordStats, structureStats, nowMs = Date.now()) {
  const lemmas = itemTargetLemmas(item);
  for (const id of lemmas) {
    if (skillIsFragileOrOverdue(wordStats?.[id], nowMs)) return true;
  }
  for (const sid of item.structureIds || []) {
    if (skillIsFragileOrOverdue(structureStats?.[sid], nowMs)) return true;
  }
  return false;
}

export function scoreSlotPriority(item, wordStats, structureStats, nowMs = Date.now()) {
  const targetLemmas = itemTargetLemmas(item);
  const lemmaUrgency = computeLemmaUrgency(targetLemmas, wordStats, nowMs);
  const structureUrgency = computeStructureUrgency(item.structureIds || [], structureStats, nowMs);
  const weightedGrammar = 1.15 * structureUrgency;

  // v1.2.2a retuned formula:
  // base = max(L, 1.15 * S) + 0.15 * min(L, S)
  // scaffoldBonus = (S > 0.70 && allTargetsPredictedR >= 0.85) ? 0.25 : 0
  // slotPriority = base + scaffoldBonus
  const base = Math.max(lemmaUrgency, weightedGrammar) + 0.15 * Math.min(lemmaUrgency, structureUrgency);

  const allTargetsKnown = targetLemmas.length > 0 && targetLemmas.every((id) => {
    const s = wordStats?.[id];
    return s && s.exposures > 0 && predictRecall(s, nowMs) >= 0.85;
  });
  const scaffoldBonus = (structureUrgency > 0.70 && allTargetsKnown) ? 0.25 : 0;
  const priority = base + scaffoldBonus;
  const tier = isPriorityTier1(item, wordStats, structureStats, nowMs) ? 1 : 0;

  return {
    priority: Math.round(priority * 10000) / 10000,
    base: Math.round(base * 10000) / 10000,
    lemmaUrgency,
    structureUrgency,
    scaffoldBonus,
    tier,
    isGrammarTargeted: structureUrgency > 0.70 && weightedGrammar > lemmaUrgency
  };
}

export const ITEM_HOURS_CAP_MS = 180000; // 3 minutes

export function creditPracticeHours(hours, elapsedMs) {
  const ms = Math.min(Math.max(Number(elapsedMs) || 0, 0), ITEM_HOURS_CAP_MS);
  return Math.round(((Number(hours) || 0) + ms / 3600000) * 10000) / 10000;
}

export function applyPracticeScore(state, { ok, isRecap }) {
  if (isRecap) return { scoreFrozen: true, correct: state.correct, total: state.total };
  state.total = (state.total || 0) + 1;
  if (ok) state.correct = (state.correct || 0) + 1;
  return { scoreFrozen: false, correct: state.correct, total: state.total };
}

function checkHardConstraints(candidate, historyWindow, mode) {
  const cooldown = mode === "bridge" ? BRIDGE_COOLDOWN : COOLDOWN;
  const recentLemmas = new Set();
  for (const h of historyWindow.slice(-cooldown)) {
    for (const lid of h.lemmaIds || []) recentLemmas.add(lid);
  }
  const candLemmas = itemLemmas(candidate);
  const lemmaOverlap = candLemmas.filter((id) => recentLemmas.has(id)).length;

  const recent12Ids = historyWindow.slice(-12).map((h) => h.itemId);
  const recent12Kos = historyWindow.slice(-12).map((h) => h.ko);
  const sentenceRepeat = recent12Ids.includes(candidate.id) || (candidate.ko && recent12Kos.includes(candidate.ko));

  const prevTopic = historyWindow.length ? historyWindow[historyWindow.length - 1].topic : "";
  const topicBackToBack = Boolean(candidate.topic && candidate.topic === prevTopic);
  const topicInWindow10 = candidate.topic
    ? historyWindow.slice(-10).filter((h) => h.topic === candidate.topic).length
    : 0;

  const candStructs = candidate.structureIds || [];
  const structGapViolation = candStructs.some((sid) =>
    historyWindow.slice(-3).some((h) => (h.structureIds || []).includes(sid))
  );
  const structWindow8Violation = candStructs.some((sid) =>
    historyWindow.slice(-8).filter((h) => (h.structureIds || []).includes(sid)).length >= 2
  );

  const hardValid =
    lemmaOverlap === 0 &&
    !sentenceRepeat &&
    !topicBackToBack &&
    topicInWindow10 < 3 &&
    !structGapViolation &&
    !structWindow8Violation;

  const softPenalty =
    lemmaOverlap * 2.5 +
    (sentenceRepeat ? 10 : 0) +
    (topicBackToBack ? 1.5 : 0) +
    (topicInWindow10 >= 3 ? 1.0 : 0) +
    (structGapViolation ? 1.2 : 0) +
    (structWindow8Violation ? 0.8 : 0);

  return { hardValid, softPenalty };
}

export function buildUpfrontSession({
  mode = "drill",
  items = [],
  wordStats = {},
  structureStats = {},
  attemptLog = [],
  bridgeLemmaIds = [],
  nowMs = Date.now(),
  maxItems
}) {
  const targetSize = mode === "bridge"
    ? Math.min(MAX_BRIDGE_QUEUE_SIZE, maxItems || MAX_BRIDGE_QUEUE_SIZE)
    : (maxItems || DEFAULT_DRILL_QUEUE_SIZE);

  // Filter out probe-only items for regular drill/bridge unless mode === "probe"
  const eligible = items.filter((it) => {
    if (mode === "probe") return Boolean(it.isProbeOnly);
    return !it.isProbeOnly && (it.type === "sentence" || it.type === "decoding");
  });

  // Seed anti-clustering window from last 12 completed AttemptLog entries
  const historyWindow = (attemptLog || []).slice(-12).map((a) => ({
    itemId: a.itemId,
    ko: a.ko || "",
    topic: a.topic || "",
    structureIds: a.structureIds || [],
    lemmaIds: a.lemmaIds || []
  }));

  const mainQueue = [];
  const usedIds = new Set();

  if (mode === "bridge" && bridgeLemmaIds.length) {
    // Pre-generate 2 spaced slots (gap >= 3) per bridgeLemmaId up to targetSize
    const pass1 = [];
    const pass2 = [];
    for (const lid of bridgeLemmaIds) {
      const matching = eligible.filter((it) => itemTargetLemmas(it).includes(lid) || itemLemmas(it).includes(lid));
      if (matching[0]) pass1.push(matching[0]);
      if (matching[1]) pass2.push(matching[1]);
      else if (matching[0]) pass2.push(matching[0]);
    }
    const combined = [...pass1, ...pass2].slice(0, targetSize);
    for (const it of combined) mainQueue.push(it.id);
  } else {
    const scored = eligible.map((it) => ({
      item: it,
      score: scoreSlotPriority(it, wordStats, structureStats, nowMs)
    }));

    const limit = Math.min(targetSize, eligible.length);
    for (let slot = 0; slot < limit; slot++) {
      const available = scored.filter((s) => !usedIds.has(s.item.id));
      if (!available.length) break;

      const evaluated = available.map((s) => {
        const c = checkHardConstraints(s.item, historyWindow, mode);
        return { ...s, ...c };
      });

      const hardPool = evaluated.filter((e) => e.hardValid);
      const pool = hardPool.length ? hardPool : evaluated;
      pool.sort((a, b) => {
        if ((b.score.tier || 0) !== (a.score.tier || 0)) return (b.score.tier || 0) - (a.score.tier || 0);
        return (b.score.priority - b.softPenalty) - (a.score.priority - a.softPenalty);
      });

      const chosen = pool[0].item;
      mainQueue.push(chosen.id);
      usedIds.add(chosen.id);
      historyWindow.push({
        itemId: chosen.id,
        ko: chosen.ko || "",
        topic: chosen.topic || "",
        structureIds: chosen.structureIds || [],
        lemmaIds: itemLemmas(chosen)
      });
    }
  }

  return {
    sessionId: "sess-" + nowMs + "-" + Math.random().toString(36).slice(2, 7),
    mode,
    mainQueue,
    cursor: 0,
    missedItemIds: [],
    phase: mainQueue.length ? "main" : "completed",
    recapQueue: [],
    recapCursor: 0,
    recapAttempts: {},
    bridgeLemmaIds: bridgeLemmaIds.slice(),
    bridgePasses: {},
    createdAt: nowMs
  };
}

export function currentSessionItemId(session) {
  if (!session || session.phase === "completed") return null;
  if (session.phase === "main") return session.mainQueue[session.cursor] || null;
  if (session.phase === "recap") return session.recapQueue[session.recapCursor] || null;
  return null;
}

export function advanceActiveSession(session, itemId, isCorrect) {
  if (!session || session.phase === "completed") {
    return { isRecap: false, mutateSrs: false, session };
  }

  if (session.phase === "main") {
    if (!isCorrect && !session.missedItemIds.includes(itemId)) {
      session.missedItemIds.push(itemId);
    }
    session.cursor += 1;
    if (session.cursor >= session.mainQueue.length) {
      if (session.missedItemIds.length > 0) {
        session.phase = "recap";
        session.recapQueue = session.missedItemIds.slice();
        session.recapCursor = 0;
      } else {
        session.phase = "completed";
      }
    }
    return { isRecap: false, mutateSrs: true, session };
  }

  if (session.phase === "recap") {
    session.recapAttempts[itemId] = (session.recapAttempts[itemId] || 0) + 1;
    if (!isCorrect && session.recapAttempts[itemId] < MAX_RECAP_TRIES_PER_ITEM) {
      session.recapQueue.push(itemId);
    }
    session.recapCursor += 1;
    if (session.recapCursor >= session.recapQueue.length) {
      session.phase = "completed";
    }
    // SRS Isolation: Recap attempts NEVER mutate SRS SkillState
    return { isRecap: true, mutateSrs: false, session };
  }

  return { isRecap: false, mutateSrs: false, session };
}

// --- Legacy / Helper Functions (Preserved for Roadmap, Tutor, Journey) ---

export function assortmentPenalty(sentence, recentTopics, recentStructures) {
  const topics = recentTopics || [];
  const structures = recentStructures || [];
  const prevTopic = topics.length ? topics[topics.length - 1] : "";
  const prevStruct = structures.length ? structures[structures.length - 1] : "";
  let penalty = 0;
  if (sentence.structure && sentence.structure === prevStruct) penalty += 220;
  else if (sentence.structure && structures.slice(-2).includes(sentence.structure)) penalty += 70;
  if (sentence.topic === "food" && prevTopic === "food") penalty += 220;
  else if (sentence.topic === "food" && topics.slice(-3).includes("food")) penalty += 85;
  if (sentence.topic === "job" && prevTopic === "job") penalty += 220;
  else if (sentence.topic === "job" && topics.slice(-3).includes("job")) penalty += 85;
  if (sentence.topic && sentence.topic === prevTopic) penalty += 60;
  return penalty;
}

export function milestoneForHour(hours) {
  const h = Math.max(0, hours);
  const found = MILESTONES.find((m) => h >= m.hours[0] && h < m.hours[1]);
  return found || MILESTONES[MILESTONES.length - 1];
}

export function unlockedUnit(hours) {
  if (hours >= HOUR_TARGET) return 10;
  return milestoneForHour(hours).id;
}

export function dueWords(hours) {
  return Math.max(0, Math.min(WORD_TARGET, Math.round((hours / HOUR_TARGET) * WORD_TARGET)));
}

export function availableSentences(sentences, hours, source) {
  const unit = unlockedUnit(Math.max(hours, 0));
  return (sentences || []).filter((s) => {
    const sUnit = s.unit || 1;
    return s.type === "sentence" && !s.isProbeOnly && sUnit <= unit && (!source || source === "all" || s.source === source);
  });
}

export function pickNextSentence(sentences, words, state) {
  const candidates = availableSentences(sentences, state.hours || 0, "all").map((s) => ({ ...s }));
  if (!candidates.length) return null;
  const banned = {};
  (state.recent || []).forEach((set) => {
    (set || []).forEach((id) => { banned[id] = 1; });
  });
  const now = Date.now();
  for (const s of candidates) {
    const lemmas = itemLemmas(s);
    const overlap = lemmas.filter((id) => banned[id]).length;
    const exps = lemmas.map((id) => {
      const w = words.find((x) => x.id === id || x.ko === id);
      return w ? w.exposures : 0;
    });
    const minExp = exps.length ? Math.min(...exps) : 0;
    const idx = (state.kos || []).lastIndexOf(s.ko);
    const repeatPenalty = idx === -1 ? 0 : (idx + 8) * 15;
    let dueBoost = 0;
    for (const id of lemmas) {
      const w = words.find((x) => x.id === id || x.ko === id);
      if (!w || !w.exposures) dueBoost += 6;
      else if (w.fragile || (w.dueAt && w.dueAt <= now)) dueBoost += 18;
    }
    s._score = overlap * 250 + assortmentPenalty(s, state.topics, state.structures) + repeatPenalty + minExp - dueBoost;
  }
  candidates.sort((a, b) => a._score - b._score);
  return candidates[0];
}

export function findWords(sentence, words) {
  const forms = [];
  const text = String(sentence || "").normalize("NFC");
  for (const w of words) {
    const list = [w.ko, ...(w.alt || []), w.pol, w.past].filter(Boolean);
    for (const form of list) {
      let i = 0;
      while ((i = text.indexOf(form, i)) !== -1) {
        forms.push({ start: i, end: i + form.length, word: w, len: form.length });
        i += form.length;
      }
    }
  }
  forms.sort((a, b) => b.len - a.len || a.start - b.start);
  const used = [];
  const picked = [];
  for (const f of forms) {
    if (used.some((u) => !(f.end <= u.start || f.start >= u.end))) continue;
    used.push(f);
    if (!picked.some((p) => p.id === f.word.id)) picked.push(f.word);
  }
  return picked;
}

export function definitionsFor(sentence, words, item = null) {
  if (item && Array.isArray(item.tokens) && item.tokens.length) {
    return item.tokens.map((t) => t.surface + " = " + t.gloss).join(" · ");
  }
  return findWords(sentence, words).map((w) => w.ko + " = " + w.en).join(" · ");
}

export function grammarNotes(sentence) {
  const notes = [];
  if (sentence.includes("에서")) notes.push("에서 marks the place where an action happens.");
  else if (sentence.includes("에")) notes.push("에 marks a time or a destination.");
  if (/[을를]/.test(sentence)) notes.push("을/를 marks the object. 을 follows a batchim, 를 follows a vowel.");
  if (/[은는]/.test(sentence)) notes.push("은/는 marks the topic. 은 follows a batchim, 는 follows a vowel.");
  if (sentence.includes("습니다") || sentence.includes("입니다")) notes.push("습니다/입니다 is the formal polite ending.");
  if (sentence.includes("어요") || sentence.includes("아요") || sentence.includes("해요")) notes.push("아요/어요/해요 is the everyday polite ending.");
  if (sentence.includes("주세요")) notes.push("주세요 is a polite request: please give me.");
  if (sentence.includes("지만") || sentence.includes("하지만")) notes.push("하지만 / 지만 contrasts two ideas: but.");
  if (sentence.includes("그래서")) notes.push("그래서 connects a reason to a result: so.");
  return notes;
}

export function research(query, ctx) {
  const q = String(query || "").trim();
  const lower = q.toLowerCase();
  const words = (ctx && ctx.words) || [];
  const sentences = (ctx && ctx.sentences) || [];
  const sentence = ctx && ctx.currentSentence;
  const hours = (ctx && ctx.hours) || 0;
  const report = ctx && ctx.report;
  const lines = [];

  if (!q) return "Ask about the sentence on screen, a Korean word, a milestone, or where a sentence came from.";

  if (/where|source|news|social|stor(y|ies)|history|article|quote/.test(lower)) {
    lines.push("Every sentence in this library was written for study. Nothing is copied from a news article, a social post, or a published story.");
    if (sentence) lines.push("This sentence is tagged " + (SOURCES[sentence.source] || sentence.source) + ". " + (sentence.note || ""));
    return lines.join("\n");
  }

  if (/200|end state|finish|eight hundred|800|full run|simulation/.test(lower)) {
    if (!report) return "Open the Journey tab and run the simulation. It walks 200 hours on this library and shows the sentences at each milestone.";
    const end = report.snapshots[report.snapshots.length - 1];
    lines.push("Simulated finish: " + report.prompts + " sentences over 200 hours. Modeled accuracy " + report.accuracy + "%.");
    lines.push("Roadmap pace at hour 200: " + end.due + " / " + WORD_TARGET + " words due.");
    return lines.join("\n");
  }

  if (/milestone|how far|what unit|category|progress/.test(lower)) {
    const m = milestoneForHour(hours);
    lines.push("Logged hours: " + hours + " / " + HOUR_TARGET + ".");
    lines.push("Current category: " + m.id + ". " + m.category + " (" + m.hours[0] + "–" + m.hours[1] + " h, word pace " + m.words + " / 800).");
    return lines.join("\n");
  }

  if (/explain|break down|this sentence|current/.test(lower) && sentence) {
    lines.push(sentence.ko);
    lines.push(sentence.en);
    if (sentence.grammarNotes && sentence.grammarNotes.length) {
      sentence.grammarNotes.forEach((n) => lines.push(n));
    } else {
      grammarNotes(sentence.ko).forEach((n) => lines.push(n));
    }
    return lines.join("\n");
  }

  const hits = words.filter((w) =>
    q.includes(w.ko) || lower.includes(w.en.toLowerCase()) || lower.includes(w.rom.toLowerCase())
  );
  if (hits.length) {
    hits.slice(0, 6).forEach((w) => {
      lines.push(w.ko + " · " + w.rom + " · " + w.en + " · " + w.pos);
    });
    return lines.join("\n");
  }

  return "I can look up words in this library, explain the sentence on screen, describe milestones, or show the 200-hour simulation.";
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wordCounts(words) {
  return {
    learning: words.filter((w) => w.status === "learning").length,
    cycling: words.filter((w) => w.status === "cycling").length,
    mastered: words.filter((w) => w.status === "mastered").length,
    seen: words.filter((w) => w.exposures > 0).length,
    total: words.length
  };
}

export function simulate(wordDefs, contentItems) {
  const rng = mulberry32(20261222);
  const words = freshWords(wordDefs);
  const sentences = (contentItems || []).filter((c) => c.type === "sentence" && !c.isProbeOnly);
  const recentSets = [];
  const recentSources = [];
  const marks = { 0: 1, 1: 1, 20: 1, 50: 1, 100: 1, 150: 1, 200: 1 };
  const snapshots = [];
  let prompts = 0;
  let correctN = 0;
  let relaxations = 0;
  let structureRuns = 0;
  let topicRuns = 0;
  let foodRuns = 0;
  let jobRuns = 0;
  const hourLog = [];
  const recentTopics = [];
  const recentStructures = [];

  function snapshot(hour) {
    const m = milestoneForHour(hour === 0 ? 0 : Math.min(199.9, hour - 0.01));
    const atEnd = hour >= 200 ? MILESTONES[9] : m;
    snapshots.push({
      hour,
      category: hour >= 200 ? "Mixed reading" : atEnd.category,
      milestone: hour >= 200 ? 10 : atEnd.id,
      due: dueWords(hour),
      counts: wordCounts(words),
      samples: hourLog.slice(-12).map((s) => ({
        ko: s.ko, en: s.en, source: s.source, unit: s.unit || 1,
        lemmas: itemLemmas(s).slice(), topic: s.topic, structure: s.structure
      })),
      relaxations
    });
  }

  snapshot(0);

  for (let hour = 1; hour <= HOUR_TARGET; hour += 1) {
    const unit = unlockedUnit(hour - 0.01);
    const candidates = sentences.filter((s) => (s.unit || 1) <= unit);
    if (!candidates.length) continue;
    for (let n = 0; n < 12; n += 1) {
      const banned = {};
      recentSets.forEach((set) => set.forEach((id) => { banned[id] = 1; }));
      candidates.forEach((s) => {
        const lemmas = itemLemmas(s);
        const overlap = lemmas.filter((id) => banned[id]).length;
        const exps = lemmas.map((id) => {
          const w = words.find((x) => x.id === id || x.ko === id);
          return w ? w.exposures : 0;
        });
        const minExp = exps.length ? Math.min(...exps) : 0;
        const sourceHits = recentSources.slice(-4).filter((src) => src === s.source).length;
        let seenAt = -1;
        for (let i = hourLog.length - 1; i >= 0; i -= 1) {
          if (hourLog[i].ko === s.ko) { seenAt = i; break; }
        }
        const repeatPenalty = seenAt === -1 ? 0 : (seenAt + 8) * 15;
        let dueBoost = 0;
        lemmas.forEach((id) => {
          const w = words.find((x) => x.id === id || x.ko === id);
          if (!w || !w.exposures) dueBoost += 6;
          else if (w.dueDay <= hour) dueBoost += 18;
        });
        s._overlap = overlap;
        s._score = overlap * 250 + assortmentPenalty(s, recentTopics, recentStructures) + repeatPenalty + minExp + sourceHits * 4 - dueBoost;
      });
      const pool = candidates.slice().sort((a, b) => a._score - b._score);
      const bestOverlap = pool[0]._overlap;
      const top = pool.filter((s) => s._score <= pool[0]._score + 8).slice(0, 4);
      const chosen = top[Math.floor(rng() * top.length)];
      if (bestOverlap > 0) relaxations += 1;

      const prev = hourLog[hourLog.length - 1];
      if (prev) {
        if (prev.structure === chosen.structure) structureRuns += 1;
        if (prev.topic === chosen.topic) topicRuns += 1;
        if (prev.topic === "food" && chosen.topic === "food") foodRuns += 1;
        if (prev.topic === "job" && chosen.topic === "job") jobRuns += 1;
      }

      const isCorrect = rng() < 0.86;
      const lemmas = itemLemmas(chosen);
      applyResult(words, lemmas, isCorrect, { quality: isCorrect ? 4 : 2, day: hour, skipFuzz: true, nowMs: hour * 86400000 });
      prompts += 1;
      if (isCorrect) correctN += 1;
      recentSets.push(lemmas.slice());
      while (recentSets.length > COOLDOWN) recentSets.shift();
      recentSources.push(chosen.source);
      while (recentSources.length > 8) recentSources.shift();
      recentTopics.push(chosen.topic);
      recentStructures.push(chosen.structure);
      while (recentTopics.length > 6) recentTopics.shift();
      while (recentStructures.length > 6) recentStructures.shift();
      hourLog.push(chosen);
    }
    if (marks[hour]) snapshot(hour);
  }

  return {
    prompts,
    accuracy: prompts ? Math.round((correctN / prompts) * 100) : 0,
    relaxations,
    structureRuns,
    topicRuns,
    foodRuns,
    jobRuns,
    libraryWords: words.length,
    librarySentences: sentences.length,
    snapshots
  };
}
