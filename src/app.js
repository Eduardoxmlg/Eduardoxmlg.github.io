/**
 * Main browser entrypoint for Korean Reading Program (v1.2.2 local prototype).
 * - Loads validated Curriculum Pack (S0 decoding, S1 words batch1, S1 Heungbu bridge, S1 Heungbu Ep. 1-3) + legacy library
 * - Option B Upfront Pre-Generated Session Queues persisted in krp_state_v6 (immutable mainQueue + SRS-isolated Review Missed recap)
 * - visibilitychange background timer pause for active cards & story readingMs (with 60s idle timeout)
 */

import {
  COOLDOWN,
  MILESTONES,
  SOURCES,
  freshWords,
  applyWordStats,
  extractWordStats,
  itemLemmas,
  itemTargetLemmas,
  gradeAnswer,
  applyResult,
  applyStructureResult,
  milestoneForHour,
  definitionsFor,
  research,
  simulate,
  buildUpfrontSession,
  currentSessionItemId,
  advanceActiveSession,
  evaluateBacklogGuard,
  scoreSlotPriority,
  applyPracticeScore,
  creditPracticeHours
} from "./engine.js";
import { gradeKoToEn, gradeEnToKo, gradeStoryMcq } from "./grading.js";
import {
  HANGUL_KEY,
  HANGUL_SHIFT,
  applyHangulEdit,
  attachAnswerInputHandlers
} from "./input.js";
import { StorageAdapter, createEmptyState, recordStoryAttempt } from "./storage.js";
import { createPracticeController, createStoryReadingTimer } from "./state.js";

const storage = new StorageAdapter();
let wordDefs = [];
let contentItems = [];
let itemsById = new Map();
let stories = [];
let words = [];
let appState = createEmptyState();
let journeyReport = null;

// Active story reader state
let activeStory = null;
let activeStoryPhase = "idle"; // idle | reading | mcq | result
let activeStoryHintsUsed = false;
let activeStoryReadingMs = 0;
const storyTimer = createStoryReadingTimer();

const practice = createPracticeController({
  pickSentence: () => ensureSessionAndGetCurrentItem()
});

function formatHours(h) {
  const totalSec = Math.max(0, Math.round(Number(h) * 3600));
  const hr = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  if (hr === 0 && min === 0 && totalSec > 0) return "0h <1m / 200h";
  return hr + "h " + min + "m / 200h";
}

function sourceName(id) {
  return SOURCES[id] || id;
}

function ensureSessionAndGetCurrentItem() {
  if (!appState.activeSession || appState.activeSession.phase === "completed") {
    appState.activeSession = buildUpfrontSession({
      mode: "drill",
      items: contentItems,
      wordStats: appState.wordStats,
      structureStats: appState.structureStats,
      attemptLog: appState.attemptLog,
      nowMs: Date.now()
    });
  }
  const itemId = currentSessionItemId(appState.activeSession);
  if (!itemId || !itemsById.has(itemId)) {
    // Rebuild cleanly if persisted item IDs are no longer in library
    appState.activeSession = buildUpfrontSession({
      mode: "drill",
      items: contentItems,
      wordStats: appState.wordStats,
      structureStats: appState.structureStats,
      attemptLog: appState.attemptLog,
      nowMs: Date.now()
    });
  }
  const nextId = currentSessionItemId(appState.activeSession);
  return nextId ? itemsById.get(nextId) || null : null;
}

function updateBanners() {
  const banner = document.getElementById("storage-banner");
  if (banner) {
    banner.classList.toggle("hide", storage.storageStatus !== "memory-fallback");
  }
  const backlogEl = document.getElementById("backlog-banner");
  if (backlogEl) {
    const bg = evaluateBacklogGuard(appState.wordStats, Date.now());
    if (bg.triggered) {
      backlogEl.textContent = "Review backlog active (" + bg.overdueCount + " overdue, mean recall " + Math.round(bg.activeStageMeanR * 100) + "%). Drill queue prioritizes 90% review (opt-in story bridges remain available).";
      backlogEl.classList.remove("hide");
    } else {
      backlogEl.classList.add("hide");
    }
  }
}

function updateQueueProgress() {
  const el = document.getElementById("queue-progress");
  const sess = appState.activeSession;
  if (!el || !sess) return;
  if (sess.phase === "recap") {
    el.textContent = "Review Missed: " + Math.min(sess.recapCursor + 1, sess.recapQueue.length) + " / " + sess.recapQueue.length + " (SRS-isolated)";
  } else {
    el.textContent = "Batch: " + Math.min(sess.cursor + 1, sess.mainQueue.length) + " / " + sess.mainQueue.length;
  }
}

function updateStats() {
  const seen = words.filter((w) => w.exposures > 0).length;
  const moved = words.filter((w) => w.status === "mastered" || w.status === "cycling").length;
  const m = milestoneForHour(appState.hours >= 200 ? 199.9 : appState.hours);
  document.getElementById("hours").textContent = formatHours(appState.hours);
  document.getElementById("words").textContent = seen + " / 800";
  document.getElementById("mastered").textContent = String(moved);
  document.getElementById("unit-label").textContent = appState.hours >= 200 ? "Mixed reading" : m.category;
  document.getElementById("score").textContent = "Score: " + appState.correct + " / " + appState.total;
  updateQueueProgress();
}

async function saveState(credit) {
  if (credit) {
    appState.hours = creditPracticeHours(appState.hours, practice.elapsedMs());
  }
  practice.sessionStart = Date.now();
  appState.savedAt = Date.now();
  appState.wordStats = extractWordStats(words);
  appState.preferences = {
    hintsOn: practice.hintsVisible,
    enableEnToKo: practice.enableEnToKo
  };
  await storage.save(appState);
  updateBanners();
  updateStats();
}

function lightHangulKey(en, ko) {
  const pad = document.getElementById("hangul-pad");
  const readout = document.getElementById("key-readout");
  if (!pad) return;
  pad.querySelectorAll(".key").forEach((key) => key.classList.remove("lit"));
  if (pad.dataset.shift === "1") {
    const shiftKey = pad.querySelector('[data-en="shift"]');
    if (shiftKey) shiftKey.classList.add("lit");
  }
  const match = pad.querySelector('[data-en="' + en + '"]');
  if (match) match.classList.add("lit");
  if (readout) {
    readout.innerHTML = "";
    if (ko && ko !== "space") {
      const enEl = document.createElement("span");
      enEl.textContent = en + " selected ";
      const koEl = document.createElement("b");
      koEl.lang = "ko";
      koEl.textContent = ko;
      readout.append(enEl, koEl);
    } else if (ko === "space") {
      readout.textContent = "space";
    }
  }
}

function padShift(on) {
  const pad = document.getElementById("hangul-pad");
  if (!pad) return;
  pad.dataset.shift = on ? "1" : "0";
  const shiftKey = pad.querySelector('[data-en="shift"]');
  if (shiftKey) shiftKey.classList.toggle("lit", Boolean(on));
  pad.querySelectorAll(".key").forEach((key) => {
    const en = key.dataset.en;
    if (!HANGUL_SHIFT[en]) return;
    const latin = on ? HANGUL_SHIFT[en] : en;
    key.querySelector(".ko").textContent = HANGUL_KEY[latin];
    key.querySelector(".en").textContent = latin;
  });
}

function hangulKey(en, ko, input) {
  const key = document.createElement("button");
  key.type = "button";
  key.className = "key";
  key.dataset.en = en;
  const enEl = document.createElement("span");
  enEl.className = "en";
  enEl.textContent = en === "shift" ? "shift" : en === "space" ? "space" : en === "back" ? "delete" : en;
  const koEl = document.createElement("span");
  koEl.className = "ko";
  koEl.lang = "ko";
  koEl.textContent = ko;
  key.append(enEl, koEl);
  key.addEventListener("mousedown", (event) => event.preventDefault());
  key.onclick = () => {
    if (!practice.activeCard || practice.activeCard.answered) return;
    if (en === "shift") {
      const pad = document.getElementById("hangul-pad");
      padShift(!pad || pad.dataset.shift !== "1");
      input.focus();
      return;
    }
    const pad = document.getElementById("hangul-pad");
    const latin = en === "space"
      ? " "
      : en === "back"
        ? "Backspace"
        : (pad && pad.dataset.shift === "1" && HANGUL_SHIFT[en] ? HANGUL_SHIFT[en] : en);
    const edit = applyHangulEdit(input.value, input.selectionStart, input.selectionEnd, latin);
    input.value = edit.value;
    if (typeof input.setSelectionRange === "function") {
      input.setSelectionRange(edit.caret, edit.caret);
    }
    practice.updateDraft(edit.value, edit.caret, edit.caret);
    lightHangulKey(en, en === "space" ? "space" : HANGUL_KEY[latin] || ko);
    input.focus();
  };
  return key;
}

function buildHangulPad(input) {
  const pad = document.createElement("div");
  pad.className = "keypad";
  pad.id = "hangul-pad";
  for (const row of ["qwertyuiop", "asdfghjkl", "zxcvbnm"]) {
    const line = document.createElement("div");
    line.className = "keyrow";
    for (const en of row) {
      line.appendChild(hangulKey(en, HANGUL_KEY[en], input));
    }
    pad.appendChild(line);
  }
  const tools = document.createElement("div");
  tools.className = "keyrow";
  const shift = hangulKey("shift", "쌍", input);
  shift.classList.add("wide");
  const space = hangulKey("space", "␣", input);
  space.classList.add("wide");
  const back = hangulKey("back", "⌫", input);
  back.classList.add("wide");
  tools.append(shift, space, back);
  pad.appendChild(tools);
  const readout = document.createElement("div");
  readout.id = "key-readout";
  readout.className = "key-readout";
  readout.textContent = "Press a key. The English letter selects the Hangul on that key.";
  pad.appendChild(readout);
  return pad;
}

function renderActiveQuestion() {
  const box = document.getElementById("question-area");
  const card = practice.activeCard;
  updateQueueProgress();
  if (!card) {
    box.textContent = "No sentence is unlocked yet. Keep practicing to open the next category.";
    return;
  }

  box.innerHTML = "";
  const isDecoding = card.item.type === "decoding" && Array.isArray(card.item.questions) && card.item.questions.length > 0;
  const toKorean = !isDecoding && card.dir === "en-ko";
  const defs = definitionsFor(card.item.ko, words, card.item);

  const prompt = document.createElement("p");
  if (isDecoding) {
    prompt.textContent = card.item.questions[0].promptEn || "How is this pronounced naturally?";
  } else {
    prompt.textContent = (card.isRecap ? "[Review Missed] " : "") + (toKorean ? "Translate into Korean." : "Translate into English.");
  }

  const line = document.createElement("div");
  line.className = "korean";
  if (!toKorean) line.lang = "ko";
  line.textContent = toKorean ? card.item.en : card.item.ko;

  box.append(prompt, line);

  const hints = document.createElement("div");
  hints.id = "active-hints";
  hints.className = "hints" + (practice.hintsVisible && defs ? "" : " hide");
  hints.lang = "ko";
  hints.textContent = defs;
  box.appendChild(hints);

  if (isDecoding) {
    const q = card.item.questions[0];
    const choicesBox = document.createElement("div");
    const fb = document.createElement("div");
    fb.id = "feedback";
    for (const ch of q.choices || []) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "secondary";
      btn.lang = ch.ko ? "ko" : "en";
      btn.textContent = ch.ko || ch.en || ch.id;
      btn.disabled = card.answered;
      btn.onclick = () => submitDecodingChoice(ch.id, q);
      choicesBox.appendChild(btn);
    }
    box.append(choicesBox, fb);
    if (card.answered && card.result) renderFeedback(fb, card);
    return;
  }

  const input = document.createElement("input");
  input.id = "answer";
  input.type = "text";
  if (toKorean) input.lang = "ko";
  input.placeholder = toKorean ? "Type with Korean IME or English keys" : "Type the English";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.value = card.draftInput || "";
  input.disabled = card.answered;

  attachAnswerInputHandlers(input, {
    toKorean,
    isAnswering: () => Boolean(practice.activeCard && practice.activeCard.answered),
    onSubmit: checkAnswer,
    onDraftChange: (val, start, end) => practice.updateDraft(val, start, end),
    onShiftChange: (on) => padShift(on),
    onKeyLight: (en, ko) => lightHangulKey(en, ko)
  });

  const button = document.createElement("button");
  button.className = "primary";
  button.id = "check-btn";
  button.textContent = "Check answer";
  button.onclick = checkAnswer;
  if (card.answered) button.style.display = "none";

  const fb = document.createElement("div");
  fb.id = "feedback";

  box.appendChild(input);
  if (toKorean) box.appendChild(buildHangulPad(input));
  box.append(button, fb);

  if (card.answered && card.result) {
    renderFeedback(fb, card);
  } else if (
    document.getElementById("practice").style.display !== "none" &&
    document.getElementById("boot").classList.contains("hide")
  ) {
    input.focus();
  }
}

function finalizeCardAttempt(card, grade) {
  const seconds = practice.elapsedSeconds();
  const elapsedMs = practice.elapsedMs();
  practice.markAnswered(grade);

  const step = advanceActiveSession(appState.activeSession, card.item.id, grade.ok);
  const nowMs = Date.now();
  const lemmas = itemLemmas(card.item);
  const targetLemmas = itemTargetLemmas(card.item);

  applyPracticeScore(appState, { ok: grade.ok, isRecap: step.isRecap });

  if (step.mutateSrs) {
    const slotInfo = scoreSlotPriority(card.item, appState.wordStats, appState.structureStats, nowMs);
    applyResult(words, lemmas, grade.ok, {
      quality: gradeAnswer(grade.ok, seconds),
      nowMs,
      contextId: card.item.id,
      targetLemmaIds: targetLemmas,
      isGrammarTargeted: slotInfo.isGrammarTargeted,
      isRecap: false
    });
    applyStructureResult(appState.structureStats, card.item.structureIds || [], lemmas, grade.ok, nowMs);
  }

  const charCount = card.item.charCount || 1;
  appState.attemptLog.push({
    itemId: card.item.id,
    ko: card.item.ko || "",
    stage: card.item.stage || "S1",
    topic: card.item.topic || "",
    structureIds: card.item.structureIds || [],
    lemmaIds: lemmas,
    ok: grade.ok,
    hintsUsed: Boolean(card.hintsUsed),
    isRecap: step.isRecap,
    readingMs: elapsedMs,
    secPerChar: Math.round(((elapsedMs / 1000) / charCount) * 100) / 100,
    timestamp: nowMs
  });
  if (appState.attemptLog.length > 100) appState.attemptLog.shift();

  appState.recent.push(lemmas.slice());
  while (appState.recent.length > COOLDOWN) appState.recent.shift();
  appState.kos.push(card.item.ko);
  while (appState.kos.length > 12) appState.kos.shift();
  if (card.item.topic) appState.topics.push(card.item.topic);
  if (card.item.structure) appState.structures.push(card.item.structure);
  while (appState.topics.length > 6) appState.topics.shift();
  while (appState.structures.length > 6) appState.structures.shift();

  saveState(true);
}

function submitDecodingChoice(choiceId, q) {
  const card = practice.activeCard;
  if (!card || card.answered) return;
  const ok = String(choiceId) === String(q.answerId);
  const grade = { ok, matchedVariant: q.answerId, reason: ok ? "mcq_match" : "mcq_mismatch", hintsUsed: card.hintsUsed };
  finalizeCardAttempt(card, grade);
  renderActiveQuestion();
}

function renderFeedback(fb, card) {
  const isDecoding = card.item.type === "decoding";
  const toKorean = !isDecoding && card.dir === "en-ko";
  const ok = card.result.ok;
  fb.className = "feedback " + (ok ? "correct" : "wrong");
  fb.innerHTML = "";
  const prefix = document.createElement("span");
  prefix.textContent = ok ? "That matches. " : "Not yet. ";
  const reading = document.createElement("span");
  if (toKorean || isDecoding) reading.lang = "ko";
  reading.textContent = isDecoding
    ? ("[" + (card.item.phoneticOverride || card.item.ko) + "] — " + card.item.en)
    : (toKorean ? card.item.ko : card.item.en);
  fb.append(prefix, reading);

  const next = document.createElement("button");
  next.className = "primary";
  next.textContent = appState.activeSession?.phase === "recap" ? "Next review item" : "Next sentence";
  next.onclick = () => {
    const nextItem = ensureSessionAndGetCurrentItem();
    practice.loadCard(nextItem, { isRecap: appState.activeSession?.phase === "recap" });
    renderActiveQuestion();
  };
  fb.after(next);
  next.focus();
}

function checkAnswer() {
  const card = practice.activeCard;
  if (!card || card.answered) return;
  const input = document.getElementById("answer");
  const fb = document.getElementById("feedback");
  if (!input || !fb) return;

  const typed = input.value.trim();
  if (!typed) {
    fb.className = "feedback wrong";
    fb.textContent = "Type a translation first.";
    return;
  }

  const toKorean = card.dir === "en-ko";
  const grade = toKorean
    ? gradeEnToKo(typed, card.item, { hintsUsed: card.hintsUsed })
    : gradeKoToEn(typed, card.item, { hintsUsed: card.hintsUsed });

  finalizeCardAttempt(card, grade);
  input.disabled = true;
  const btn = document.getElementById("check-btn");
  if (btn) btn.style.display = "none";
  renderFeedback(fb, card);
}

function toggleHintsInPlace(checked) {
  practice.setHintsVisible(checked);
  const hintsEl = document.getElementById("active-hints");
  if (hintsEl) {
    const hasText = Boolean(hintsEl.textContent && hintsEl.textContent.trim());
    hintsEl.classList.toggle("hide", !(checked && hasText));
  }
  saveState(false);
}

// --- Graded Stories Tab (Pure readingMs + 5 MCQs) ---

function renderStoryList() {
  const listEl = document.getElementById("story-list");
  if (!listEl) return;
  listEl.innerHTML = "";
  if (!stories.length) {
    listEl.textContent = "No graded stories loaded yet.";
    return;
  }
  for (const st of stories) {
    const row = document.createElement("div");
    row.className = "sample";
    const title = document.createElement("strong");
    title.lang = "ko";
    title.textContent = st.titleKo || st.id;
    const enTitle = document.createElement("span");
    enTitle.className = "muted";
    enTitle.textContent = " — " + (st.titleEn || "") + " (" + (st.charCount || 0) + " Hangul chars · " + (st.questions?.length || 0) + " MCQs)";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "secondary";
    btn.textContent = "Read Episode " + (st.chapterIndex || "");
    btn.onclick = () => openStory(st);
    row.append(title, enTitle, btn);
    listEl.appendChild(row);
  }
}

function openStory(st) {
  activeStory = st;
  activeStoryPhase = "reading";
  activeStoryHintsUsed = false;
  activeStoryReadingMs = 0;
  storyTimer.start();
  renderStoryReader();
}

function renderStoryReader() {
  const box = document.getElementById("story-reader");
  if (!box) return;
  box.innerHTML = "";
  if (!activeStory || activeStoryPhase === "idle") return;

  const h = document.createElement("h2");
  h.lang = "ko";
  h.textContent = activeStory.titleKo + " (" + (activeStory.titleEn || "") + ")";
  box.appendChild(h);

  if (activeStoryPhase === "reading") {
    const peekBtn = document.createElement("button");
    peekBtn.type = "button";
    peekBtn.className = "secondary";
    peekBtn.textContent = activeStoryHintsUsed ? "Word meanings shown (practice only)" : "Peek word meanings (opt-in)";
    peekBtn.onclick = () => {
      activeStoryHintsUsed = true;
      storyTimer.recordActivity();
      renderStoryReader();
    };
    box.appendChild(peekBtn);

    for (const sent of activeStory.sentences || []) {
      const p = document.createElement("p");
      p.className = "story-line";
      p.lang = "ko";
      p.textContent = sent.ko;
      box.appendChild(p);
      if (activeStoryHintsUsed && Array.isArray(sent.tokens)) {
        const gloss = document.createElement("div");
        gloss.className = "hints";
        gloss.lang = "ko";
        gloss.textContent = sent.tokens.map((t) => t.surface + " = " + t.gloss).join(" · ");
        box.appendChild(gloss);
      }
    }

    const doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.className = "primary";
    doneBtn.textContent = "Done Reading / Start Questions";
    doneBtn.onclick = () => {
      activeStoryReadingMs = storyTimer.stop();
      activeStoryPhase = "mcq";
      renderStoryReader();
    };
    box.appendChild(doneBtn);
    return;
  }

  if (activeStoryPhase === "mcq") {
    const form = document.createElement("form");
    for (const q of activeStory.questions || []) {
      const block = document.createElement("div");
      block.className = "mcq-block";
      const qTitle = document.createElement("div");
      qTitle.textContent = q.promptEn;
      block.appendChild(qTitle);
      for (const ch of q.choices || []) {
        const label = document.createElement("label");
        label.className = "mcq-choice";
        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = q.id;
        radio.value = ch.id;
        const txt = document.createElement("span");
        txt.textContent = ch.en || ch.ko || ch.id;
        label.append(radio, txt);
        block.appendChild(label);
      }
      form.appendChild(block);
    }
    const submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.className = "primary";
    submitBtn.textContent = "Submit Comprehension Answers";
    form.appendChild(submitBtn);
    form.onsubmit = (e) => {
      e.preventDefault();
      const answers = {};
      for (const q of activeStory.questions || []) {
        const checked = form.querySelector('input[name="' + q.id + '"]:checked');
        if (checked) answers[q.id] = checked.value;
      }
      const firstRead = !appState.storyAttempts.some((a) => a.storyId === activeStory.id);
      const graded = gradeStoryMcq(activeStory.questions || [], answers, {
        hintsUsed: activeStoryHintsUsed,
        firstRead
      });
      const rec = recordStoryAttempt(appState, {
        storyId: activeStory.id,
        readingMs: activeStoryReadingMs,
        charCount: activeStory.charCount || 0,
        mcqCorrect: graded.correct,
        mcqTotal: graded.total,
        hintsUsed: activeStoryHintsUsed,
        firstRead,
        missedLemmaIds: graded.missedLemmaIds,
        missedStructureIds: graded.missedStructureIds
      });
      applyWordStats(words, appState.wordStats);
      saveState(false);
      activeStoryPhase = "result";
      renderStoryResult(box, rec, graded);
    };
    box.appendChild(form);
  }
}

function renderStoryResult(box, rec, graded) {
  box.innerHTML = "";
  const fb = document.createElement("div");
  fb.className = "feedback " + (rec.gatePassed ? "correct" : "wrong");
  fb.textContent = "Score: " + rec.mcqCorrect + " / " + rec.mcqTotal +
    " (" + Math.round(rec.storyComp * 100) + "%) · Reading speed: " + rec.charsPerMin + " chars/min" +
    (rec.gatePassed ? " · Gate Passed!" : (rec.hintsUsed ? " · Practice only (hints used)" : " · Review missed items and retry"));
  box.appendChild(fb);
  const backBtn = document.createElement("button");
  backBtn.type = "button";
  backBtn.className = "secondary";
  backBtn.textContent = "Back to episodes";
  backBtn.onclick = () => {
    activeStory = null;
    activeStoryPhase = "idle";
    renderStoryReader();
  };
  box.appendChild(backBtn);
}

async function resetProgress() {
  if (!confirm("Erase saved hours and practiced words from browser storage?")) return;
  appState = await storage.clear();
  words = freshWords(wordDefs);
  practice.setHintsVisible(false);
  practice.setEnableEnToKo(false);
  document.getElementById("hintsToggle").checked = false;
  document.getElementById("enToKoToggle").checked = false;
  updateStats();
  renderMilestones();
  renderWords();
  const nextItem = ensureSessionAndGetCurrentItem();
  practice.loadCard(nextItem, { isRecap: false });
  renderActiveQuestion();
}

function exportBackup() {
  const payload = storage.exportJson(appState);
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = "korean-reading-backup-" + dateStr + ".json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  const status = document.getElementById("import-status");
  if (status) status.textContent = "Exported backup JSON.";
}

async function handleImportFile(file) {
  const status = document.getElementById("import-status");
  if (!file) return;
  try {
    const text = await file.text();
    const res = await storage.importJson(text, appState);
    if (!res.ok) {
      if (status) status.textContent = "Import rejected (existing progress kept): " + res.error;
      return;
    }
    appState = res.state;
    words = freshWords(wordDefs);
    applyWordStats(words, appState.wordStats);
    updateStats();
    renderMilestones();
    renderWords();
    if (status) status.textContent = "Imported progress successfully.";
  } catch (err) {
    if (status) status.textContent = "Import failed: " + String(err);
  }
}

function renderMilestones() {
  const list = document.getElementById("milestone-list");
  list.innerHTML = "";
  for (const m of MILESTONES) {
    let state = "locked";
    if (appState.hours >= m.hours[1] || (m.id === 10 && appState.hours >= 200)) state = "done";
    else if (appState.hours >= m.hours[0]) state = "current";
    const el = document.createElement("div");
    el.className = "milestone";
    const head = document.createElement("div");
    const badge = document.createElement("span");
    badge.className = "badge " + state;
    badge.textContent = state;
    const title = document.createElement("strong");
    title.textContent = m.id + ". " + m.category;
    head.append(badge, " ", title);
    el.appendChild(head);

    const meta = document.createElement("div");
    meta.className = "muted";
    meta.textContent = m.hours[0] + "–" + m.hours[1] + " h · roadmap " + m.words + " / 800 · " + m.focus;
    el.appendChild(meta);

    contentItems.filter((s) => (s.unit || 1) === m.id && s.type === "sentence").slice(0, 2).forEach((s) => {
      const line = document.createElement("div");
      line.className = "muted";
      const koSpan = document.createElement("span");
      koSpan.lang = "ko";
      koSpan.textContent = s.ko;
      line.append(koSpan, " → " + s.en);
      el.appendChild(line);
    });
    list.appendChild(el);
  }
}

function renderSources() {
  const counts = { ai: 0, news: 0, social: 0, story: 0, history: 0, curriculum: 0 };
  contentItems.forEach((s) => {
    if (counts[s.source] !== undefined) counts[s.source] += 1;
  });
  const notes = {
    curriculum: "Validated v1.1/v1.2 S0 decoding drills and S1 Heungbu bridge sentences.",
    ai: "Pattern sentences built from the word list.",
    news: "Original simple lines on public facts from Dec 22, 2026.",
    social: "Original short posts written for practice.",
    story: "Original micro-stories.",
    history: "Original simple retellings of Sejong and Hangul, and of Heungbu and Nolbu."
  };
  const box = document.getElementById("source-list");
  box.innerHTML = "";
  Object.keys(notes).forEach((key) => {
    const el = document.createElement("div");
    el.className = "sample";
    const badge = document.createElement("span");
    badge.className = "badge " + key;
    badge.textContent = sourceName(key);
    const count = document.createElement("span");
    count.className = "muted";
    count.textContent = " " + counts[key] + " items";
    const p = document.createElement("div");
    p.className = "muted";
    p.textContent = notes[key];
    el.append(badge, count, p);
    box.appendChild(el);
  });
  const extra = document.createElement("p");
  extra.className = "muted";
  extra.textContent = "Library: " + words.length + " lemmas, " + contentItems.length + " practice items, and " + stories.length + " graded story episodes.";
  box.appendChild(extra);
}

function addBubble(role, text) {
  const chat = document.getElementById("chat");
  const el = document.createElement("div");
  el.className = "bubble " + role;
  el.textContent = text;
  chat.appendChild(el);
  chat.scrollTop = chat.scrollHeight;
}

function submitAsk(preset) {
  const input = document.getElementById("ask-input");
  const q = preset || input.value.trim();
  if (!q) return;
  input.value = "";
  addBubble("user", q);
  if (!journeyReport && /200|800|simulation|finish/i.test(q)) {
    journeyReport = simulate(wordDefs, contentItems);
  }
  addBubble("agent", research(q, {
    words,
    sentences: contentItems,
    hours: appState.hours,
    currentSentence: practice.activeCard ? practice.activeCard.item : null,
    report: journeyReport
  }));
}

function renderChips() {
  const chips = document.getElementById("chips");
  chips.innerHTML = "";
  [
    "Explain this sentence",
    "Where do sentences come from?",
    "What milestone am I on?",
    "What does hour 200 look like?"
  ].forEach((label) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.onclick = () => submitAsk(label);
    chips.appendChild(b);
  });
}

function runJourney() {
  const out = document.getElementById("journey-out");
  out.textContent = "Running…";
  setTimeout(() => {
    journeyReport = simulate(wordDefs, contentItems);
    out.innerHTML = "";
    const head = document.createElement("p");
    head.className = "muted";
    head.textContent = journeyReport.prompts + " sentences · modeled accuracy " + journeyReport.accuracy + "%.";
    out.appendChild(head);
    journeyReport.snapshots.forEach((snap) => {
      if (!snap.hour) return;
      const card = document.createElement("div");
      card.className = "sample";
      const title = document.createElement("strong");
      title.textContent = "Hour " + snap.hour + " · " + snap.category + " · pace " + snap.due + "/800";
      const meta = document.createElement("div");
      meta.className = "muted";
      meta.textContent = snap.counts.mastered + " mastered · " + snap.counts.cycling + " cycling · " + snap.counts.learning + " learning · " + snap.counts.seen + " seen";
      card.append(title, meta);
      out.appendChild(card);
    });
  }, 30);
}

function renderWords() {
  const box = document.getElementById("word-list");
  const practiced = words.filter((w) => w.exposures > 0);
  box.innerHTML = "";
  if (!practiced.length) {
    box.textContent = "No words yet. Answer a sentence and the words in it will show up here.";
    return;
  }
  practiced.forEach((w) => {
    const row = document.createElement("div");
    row.className = "sample";
    const strong = document.createElement("strong");
    strong.lang = "ko";
    strong.textContent = w.ko;
    const gloss = document.createElement("span");
    gloss.className = "muted";
    gloss.textContent = " " + w.rom + " · " + w.en;
    const meta = document.createElement("div");
    meta.className = "muted";
    meta.textContent = (MILESTONES[(w.unit || 1) - 1]?.category || "S1") + " · seen " + w.exposures + " times" + (w.fragile ? " · fragile" : "");
    row.append(strong, gloss, meta);
    box.appendChild(row);
  });
}

function showTab(id, el) {
  document.querySelectorAll(".tab-content").forEach((n) => { n.style.display = "none"; });
  document.querySelectorAll(".tab").forEach((n) => { n.classList.remove("active"); });
  document.getElementById(id).style.display = "block";
  if (el) el.classList.add("active");
  if (id === "practice") {
    if (!practice.activeCard) {
      const item = ensureSessionAndGetCurrentItem();
      practice.loadCard(item, { isRecap: appState.activeSession?.phase === "recap" });
      renderActiveQuestion();
    } else {
      const input = document.getElementById("answer");
      if (input && !practice.activeCard.answered) input.focus();
    }
  }
  if (id === "stories") renderStoryList();
  if (id === "milestones") renderMilestones();
  if (id === "sources") renderSources();
  if (id === "sheet") renderWords();
}

function runBoot() {
  const line = document.getElementById("boot-line");
  const sub = document.getElementById("boot-sub");
  const seen = words.filter((w) => w.exposures > 0).length;
  const category = appState.hours >= 200 ? "Mixed reading" : milestoneForHour(appState.hours).category;
  const steps = [
    { main: formatHours(appState.hours), sub: "Time studied" },
    { main: seen + " / 800", sub: "Words practiced" },
    { main: appState.correct + " / " + appState.total, sub: "Sentences matched" },
    { main: category, sub: "Where you are" }
  ];
  let index = 0;
  function show() {
    line.textContent = steps[index].main;
    sub.textContent = steps[index].sub;
  }
  show();
  const timer = setInterval(() => {
    index += 1;
    if (index >= steps.length) {
      clearInterval(timer);
      document.getElementById("boot").classList.add("hide");
      const input = document.getElementById("answer");
      if (input && !input.disabled) input.focus();
      return;
    }
    show();
  }, 450);
}

async function fetchJsonOptional(url, fallback) {
  try {
    const res = await fetch(url);
    if (!res.ok) return fallback;
    return await res.json();
  } catch {
    return fallback;
  }
}

async function init() {
  const [
    legacyWords,
    s1WordsPack,
    legacyContent,
    s0DecodingPack,
    s1BridgePack,
    storiesPayload,
    heungbuArcPack
  ] = await Promise.all([
    fetchJsonOptional("data/words.json", []),
    fetchJsonOptional("data/s1-words-batch1.json", { words: [] }),
    fetchJsonOptional("data/content.json", []),
    fetchJsonOptional("data/s0-decoding.json", { items: [] }),
    fetchJsonOptional("data/s1-sentences-heungbu-bridge.json", { items: [] }),
    fetchJsonOptional("data/stories.json", { stories: [] }),
    fetchJsonOptional("data/s1-heungbu-ep1-3.json", { items: [] })
  ]);

  // Merge validated S1 words batch1 + legacy words (deduped by canonical id)
  wordDefs = [...(s1WordsPack.words || []), ...(Array.isArray(legacyWords) ? legacyWords : [])];

  // Merge validated S1 Heungbu bridge + S0 decoding + legacy sentences
  const allItems = [
    ...(s1BridgePack.items || []),
    ...(s0DecodingPack.items || []),
    ...(Array.isArray(legacyContent) ? legacyContent : [])
  ];
  itemsById = new Map();
  contentItems = [];
  for (const it of allItems) {
    if (!it || !it.id || itemsById.has(it.id)) continue;
    itemsById.set(it.id, it);
    contentItems.push(it);
  }

  // Merge graded stories
  const baseStories = Array.isArray(storiesPayload) ? storiesPayload : (storiesPayload.stories || []);
  stories = [...(heungbuArcPack.items || []), ...baseStories];

  const boot = await storage.bootAndMigrate();
  appState = boot.state;
  words = freshWords(wordDefs);
  applyWordStats(words, appState.wordStats);

  // Hints ALWAYS default OFF on boot for clean mastery tracking
  practice.hintsVisible = false;
  practice.enableEnToKo = Boolean(appState.preferences?.enableEnToKo);
  document.getElementById("hintsToggle").checked = false;
  document.getElementById("enToKoToggle").checked = practice.enableEnToKo;

  // visibilitychange background timer pause/resume (both practice card & story readingMs)
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      practice.pauseTimer();
      storyTimer.pause();
    } else {
      practice.resumeTimer();
      storyTimer.resume();
    }
  });
  ["pointerdown", "keydown", "scroll"].forEach((evt) => {
    window.addEventListener(evt, () => {
      if (storyTimer.isRunning() && !document.hidden) storyTimer.recordActivity();
      if (!document.hidden) practice.recordActivity();
    }, { passive: true });
  });

  document.getElementById("tabs").addEventListener("click", (event) => {
    const btn = event.target.closest(".tab");
    if (!btn || !btn.dataset.tab) return;
    showTab(btn.dataset.tab, btn);
  });

  document.getElementById("hintsToggle").addEventListener("change", (event) => {
    toggleHintsInPlace(event.target.checked);
  });

  document.getElementById("enToKoToggle").addEventListener("change", (event) => {
    practice.setEnableEnToKo(event.target.checked);
    if (practice.activeCard && !practice.activeCard.answered && !practice.activeCard.draftInput && practice.activeCard.item.type === "sentence") {
      practice.activeCard.dir = practice.enableEnToKo ? "en-ko" : "ko-en";
      renderActiveQuestion();
    }
    saveState(false);
  });

  document.getElementById("ask-form").addEventListener("submit", (event) => {
    event.preventDefault();
    submitAsk();
  });
  document.getElementById("journey-btn").addEventListener("click", runJourney);
  document.getElementById("export-btn").addEventListener("click", exportBackup);
  document.getElementById("import-btn").addEventListener("click", () => {
    document.getElementById("import-file").click();
  });
  document.getElementById("import-file").addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    handleImportFile(file);
    event.target.value = "";
  });
  document.getElementById("reset-btn").addEventListener("click", resetProgress);
  window.addEventListener("beforeunload", () => { saveState(false); });

  updateBanners();
  updateStats();
  renderMilestones();
  renderSources();
  renderStoryList();
  renderChips();

  const initialItem = ensureSessionAndGetCurrentItem();
  practice.loadCard(initialItem, { isRecap: appState.activeSession?.phase === "recap" });
  renderActiveQuestion();
  saveState(false);
  runBoot();
}

init().catch((err) => {
  const box = document.getElementById("question-area");
  if (box) box.textContent = "Failed to load program data: " + String(err);
});
