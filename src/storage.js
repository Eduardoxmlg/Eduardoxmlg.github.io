/**
 * Durable persistence layer for Korean Reading Program (krp_state_v6, v1.2.2).
 * - localStorage (krp_state_v6) + IndexedDB (krp_db) + memory fallback
 * - One-time migration from legacy v5 URL hash (#t=) and window.name (topik1:)
 * - Strict numeric clamping on all migrated / imported numeric fields
 * - Persists ActiveSession (Option B upfront queue) & AttemptLog ring buffer
 * - Story reading-speed telemetry (readingMs, charsPerMin, hintsUsed, fragile flags)
 */

export const STORAGE_KEY = "krp_state_v6";
export const IDB_NAME = "krp_db";
export const IDB_VERSION = 1;
export const STAGE_TARGETS = Object.freeze({ S1: 800, S2: 1000, S3: 1700, S4: 2500 });

const MAX_TIMESTAMP_MS = 4102444800000; // 2100-01-01T00:00:00Z
const MAX_HOURS = 10000;
const MAX_COUNTS = 10000000;
const MAX_INTERVAL_DAYS = 3650;
const MAX_ATTEMPT_LOG = 100;

export function clampNumber(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

export function clampInt(val, min, max, fallback = 0) {
  return Math.floor(clampNumber(val, min, max, fallback));
}

export function toCanonicalLemmaId(id) {
  return String(id || "").normalize("NFC");
}

export function createEmptyState() {
  return {
    v: 6,
    savedAt: 0,
    hours: 0,
    correct: 0,
    total: 0,
    recent: [],
    kos: [],
    topics: [],
    structures: [],
    preferences: {
      hintsOn: false,
      enableEnToKo: false
    },
    wordStats: {},
    structureStats: {},
    storyAttempts: [],
    attemptLog: [],
    activeSession: null,
    stageTargets: { ...STAGE_TARGETS }
  };
}

function normalizeActiveSession(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.mainQueue)) return null;
  const mode = ["drill", "bridge", "probe"].includes(raw.mode) ? raw.mode : "drill";
  const phase = ["main", "recap", "completed"].includes(raw.phase) ? raw.phase : "main";
  const mainQueue = raw.mainQueue.filter((id) => typeof id === "string" && id.length > 0);
  const recapQueue = Array.isArray(raw.recapQueue)
    ? raw.recapQueue.filter((id) => typeof id === "string" && id.length > 0)
    : [];
  const missedItemIds = Array.isArray(raw.missedItemIds)
    ? raw.missedItemIds.filter((id) => typeof id === "string" && id.length > 0)
    : [];
  const recapAttempts = {};
  if (raw.recapAttempts && typeof raw.recapAttempts === "object") {
    for (const [k, v] of Object.entries(raw.recapAttempts)) {
      recapAttempts[k] = clampInt(v, 0, 10, 0);
    }
  }
  return {
    sessionId: typeof raw.sessionId === "string" ? raw.sessionId : "sess-restored",
    mode,
    mainQueue,
    cursor: clampInt(raw.cursor, 0, mainQueue.length, 0),
    missedItemIds,
    phase,
    recapQueue,
    recapCursor: clampInt(raw.recapCursor, 0, recapQueue.length, 0),
    recapAttempts,
    bridgeLemmaIds: Array.isArray(raw.bridgeLemmaIds) ? raw.bridgeLemmaIds.map(toCanonicalLemmaId) : [],
    bridgePasses: raw.bridgePasses && typeof raw.bridgePasses === "object" ? structuredClone(raw.bridgePasses) : {},
    createdAt: clampInt(raw.createdAt, 0, MAX_TIMESTAMP_MS, 0)
  };
}

export function unpackLegacyV5(raw) {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!data || typeof data !== "object") {
    throw new Error("Invalid legacy v5 payload");
  }
  const state = createEmptyState();
  state.savedAt = clampInt(data.savedAt, 0, MAX_TIMESTAMP_MS, 0);
  state.hours = Math.round(clampNumber(data.hours, 0, MAX_HOURS, 0) * 10000) / 10000;
  state.total = clampInt(data.total, 0, MAX_COUNTS, 0);
  state.correct = clampInt(data.correct, 0, state.total || MAX_COUNTS, 0);
  state.recent = Array.isArray(data.recent)
    ? data.recent.slice(-20).map((set) => (Array.isArray(set) ? set.map(toCanonicalLemmaId) : []))
    : [];
  state.kos = Array.isArray(data.kos) ? data.kos.slice(-24).map((k) => String(k).normalize("NFC")) : [];
  state.topics = Array.isArray(data.topics) ? data.topics.slice(-12).map(String) : [];
  state.structures = Array.isArray(data.structures) ? data.structures.slice(-12).map(String) : [];

  for (const row of data.w || []) {
    if (!Array.isArray(row) || !row[0]) continue;
    const lemmaId = toCanonicalLemmaId(row[0]);
    const interval = clampInt(row[6], 0, MAX_INTERVAL_DAYS, 0);
    const dueAt = clampInt(row[7], 0, MAX_TIMESTAMP_MS, 0);
    const lastDay = dueAt && interval ? Math.max(0, Math.round(dueAt / 86400000) - interval) : 0;
    const rawEf = typeof row[5] === "number" ? row[5] / 100 : 2.5;
    state.wordStats[lemmaId] = {
      exposures: clampInt(row[1], 0, MAX_COUNTS, 0),
      correct: clampInt(row[2], 0, MAX_COUNTS, 0),
      wrong: clampInt(row[3], 0, MAX_COUNTS, 0),
      reps: clampInt(row[4], 0, MAX_COUNTS, 0),
      consecutive: clampInt(row[4], 0, MAX_COUNTS, 0),
      ef: Math.round(clampNumber(rawEf, 1.3, 5.0, 2.5) * 100) / 100,
      interval,
      dueAt,
      status: ["learning", "cycling", "mastered"].includes(row[8]) ? row[8] : "learning",
      lastDay,
      dueDay: lastDay + interval,
      lastReviewedAt: 0,
      distinctContextIds: [],
      fragile: false
    };
  }
  return state;
}

export function normalizeStateV6(candidate) {
  if (!candidate || typeof candidate !== "object") {
    throw new Error("State must be an object");
  }
  if (candidate.v === 5 || (Array.isArray(candidate.w) && !candidate.wordStats)) {
    return unpackLegacyV5(candidate);
  }
  if (candidate.v !== 6) {
    throw new Error("Unsupported state version: " + String(candidate.v));
  }
  const base = createEmptyState();
  base.savedAt = clampInt(candidate.savedAt, 0, MAX_TIMESTAMP_MS, 0);
  base.hours = Math.round(clampNumber(candidate.hours, 0, MAX_HOURS, 0) * 10000) / 10000;
  base.total = clampInt(candidate.total, 0, MAX_COUNTS, 0);
  base.correct = clampInt(candidate.correct, 0, base.total || MAX_COUNTS, 0);
  base.recent = Array.isArray(candidate.recent)
    ? candidate.recent.slice(-20).map((set) => (Array.isArray(set) ? set.map(toCanonicalLemmaId) : []))
    : [];
  base.kos = Array.isArray(candidate.kos) ? candidate.kos.slice(-24).map((k) => String(k).normalize("NFC")) : [];
  base.topics = Array.isArray(candidate.topics) ? candidate.topics.slice(-12).map(String) : [];
  base.structures = Array.isArray(candidate.structures) ? candidate.structures.slice(-12).map(String) : [];
  base.preferences = {
    hintsOn: Boolean(candidate.preferences?.hintsOn),
    enableEnToKo: Boolean(candidate.preferences?.enableEnToKo)
  };

  if (candidate.wordStats && typeof candidate.wordStats === "object") {
    for (const [k, s] of Object.entries(candidate.wordStats)) {
      if (!s || typeof s !== "object") continue;
      const lemmaId = toCanonicalLemmaId(k);
      base.wordStats[lemmaId] = {
        exposures: clampInt(s.exposures, 0, MAX_COUNTS, 0),
        consecutive: clampInt(s.consecutive ?? s.reps, 0, MAX_COUNTS, 0),
        correct: clampInt(s.correct, 0, MAX_COUNTS, 0),
        wrong: clampInt(s.wrong, 0, MAX_COUNTS, 0),
        status: ["learning", "cycling", "mastered"].includes(s.status) ? s.status : "learning",
        ef: Math.round(clampNumber(s.ef, 1.3, 5.0, 2.5) * 100) / 100,
        reps: clampInt(s.reps, 0, MAX_COUNTS, 0),
        interval: clampInt(s.interval, 0, MAX_INTERVAL_DAYS, 0),
        dueAt: clampInt(s.dueAt, 0, MAX_TIMESTAMP_MS, 0),
        lastDay: clampInt(s.lastDay, 0, 100000, 0),
        dueDay: clampInt(s.dueDay, 0, 105000, 0),
        lastReviewedAt: clampInt(s.lastReviewedAt, 0, MAX_TIMESTAMP_MS, 0),
        distinctContextIds: Array.isArray(s.distinctContextIds) ? s.distinctContextIds.slice(-30).map(String) : [],
        fragile: Boolean(s.fragile)
      };
    }
  }

  if (candidate.structureStats && typeof candidate.structureStats === "object") {
    for (const [k, s] of Object.entries(candidate.structureStats)) {
      if (!s || typeof s !== "object") continue;
      base.structureStats[k] = {
        exposures: clampInt(s.exposures, 0, MAX_COUNTS, 0),
        correct: clampInt(s.correct, 0, MAX_COUNTS, 0),
        wrong: clampInt(s.wrong, 0, MAX_COUNTS, 0),
        status: ["new", "learning", "cycling", "mastered", "fragile"].includes(s.status) ? s.status : "learning",
        interval: clampInt(s.interval, 0, MAX_INTERVAL_DAYS, 0),
        dueAt: clampInt(s.dueAt, 0, MAX_TIMESTAMP_MS, 0),
        lastReviewedAt: clampInt(s.lastReviewedAt, 0, MAX_TIMESTAMP_MS, 0),
        last12Results: Array.isArray(s.last12Results) ? s.last12Results.slice(-12).map(Boolean) : [],
        distinctLemmas: Array.isArray(s.distinctLemmas) ? s.distinctLemmas.slice(-30).map(toCanonicalLemmaId) : [],
        fragile: Boolean(s.fragile),
        lastSeenAt: clampInt(s.lastSeenAt, 0, MAX_TIMESTAMP_MS, 0)
      };
    }
  }

  if (Array.isArray(candidate.storyAttempts)) {
    base.storyAttempts = candidate.storyAttempts
      .filter((a) => a && typeof a === "object" && typeof a.storyId === "string")
      .map((a) => ({
        storyId: a.storyId,
        attemptedAt: clampInt(a.attemptedAt, 0, MAX_TIMESTAMP_MS, 0),
        firstRead: a.firstRead !== false,
        hintsUsed: Boolean(a.hintsUsed),
        readingMs: clampInt(a.readingMs, 0, 86400000, 0),
        charCount: clampInt(a.charCount, 0, 100000, 0),
        charsPerMin: clampNumber(a.charsPerMin, 0, 10000, 0),
        mcqCorrect: clampInt(a.mcqCorrect, 0, 100, 0),
        mcqTotal: clampInt(a.mcqTotal, 0, 100, 0),
        storyComp: clampNumber(a.storyComp, 0, 1, 0),
        gatePassed: Boolean(a.gatePassed),
        missedLemmaIds: Array.isArray(a.missedLemmaIds) ? a.missedLemmaIds.map(toCanonicalLemmaId) : [],
        missedStructureIds: Array.isArray(a.missedStructureIds) ? a.missedStructureIds.map(String) : []
      }));
  }

  if (Array.isArray(candidate.attemptLog)) {
    base.attemptLog = candidate.attemptLog
      .filter((a) => a && typeof a === "object" && typeof a.itemId === "string")
      .slice(-MAX_ATTEMPT_LOG)
      .map((a) => ({
        itemId: a.itemId,
        ko: typeof a.ko === "string" ? a.ko.normalize("NFC") : "",
        stage: typeof a.stage === "string" ? a.stage : "S1",
        topic: typeof a.topic === "string" ? a.topic : "",
        structureIds: Array.isArray(a.structureIds) ? a.structureIds.map(String) : [],
        lemmaIds: Array.isArray(a.lemmaIds) ? a.lemmaIds.map(toCanonicalLemmaId) : [],
        ok: Boolean(a.ok),
        hintsUsed: Boolean(a.hintsUsed),
        isRecap: Boolean(a.isRecap),
        readingMs: clampInt(a.readingMs, 0, 86400000, 0),
        secPerChar: clampNumber(a.secPerChar, 0, 600, 0),
        timestamp: clampInt(a.timestamp, 0, MAX_TIMESTAMP_MS, 0)
      }));
  }

  base.activeSession = normalizeActiveSession(candidate.activeSession);
  return base;
}

export function recordStoryAttempt(state, attempt) {
  const readingMs = clampInt(attempt.readingMs, 0, 86400000, 0);
  const charCount = clampInt(attempt.charCount, 0, 100000, 0);
  const charsPerMin = readingMs > 0 ? Math.round((charCount / (readingMs / 60000)) * 10) / 10 : 0;
  const mcqCorrect = clampInt(attempt.mcqCorrect, 0, 100, 0);
  const mcqTotal = clampInt(attempt.mcqTotal, 0, 100, 0);
  const storyComp = mcqTotal > 0 ? mcqCorrect / mcqTotal : 0;
  const hintsUsed = Boolean(attempt.hintsUsed);
  const firstRead = attempt.firstRead !== false;
  const gatePassed = !hintsUsed && firstRead && mcqTotal > 0 && storyComp >= 0.8;
  const missedLemmaIds = (attempt.missedLemmaIds || []).map(toCanonicalLemmaId);
  const missedStructureIds = (attempt.missedStructureIds || []).slice();

  const record = {
    storyId: String(attempt.storyId || ""),
    attemptedAt: clampInt(attempt.attemptedAt || Date.now(), 0, MAX_TIMESTAMP_MS, Date.now()),
    firstRead,
    hintsUsed,
    readingMs,
    charCount,
    charsPerMin,
    mcqCorrect,
    mcqTotal,
    storyComp,
    gatePassed,
    missedLemmaIds,
    missedStructureIds
  };

  state.storyAttempts = state.storyAttempts || [];
  state.storyAttempts.push(record);

  for (const lemmaId of missedLemmaIds) {
    state.wordStats[lemmaId] = state.wordStats[lemmaId] || {
      exposures: 0, consecutive: 0, correct: 0, wrong: 0, status: "learning",
      ef: 2.5, reps: 0, interval: 0, dueAt: 0, lastDay: 0, dueDay: 0,
      lastReviewedAt: 0, distinctContextIds: [], fragile: true
    };
    state.wordStats[lemmaId].fragile = true;
  }

  for (const structureId of missedStructureIds) {
    state.structureStats[structureId] = state.structureStats[structureId] || {
      exposures: 0, correct: 0, wrong: 0, status: "fragile",
      interval: 0, dueAt: 0, lastReviewedAt: 0, last12Results: [], distinctLemmas: [],
      fragile: true, lastSeenAt: record.attemptedAt
    };
    state.structureStats[structureId].fragile = true;
    state.structureStats[structureId].status = "fragile";
    state.structureStats[structureId].wrong += 1;
    state.structureStats[structureId].lastSeenAt = record.attemptedAt;
  }

  return record;
}

export class StorageAdapter {
  constructor(env = {}) {
    this.localStorage = env.localStorage !== undefined
      ? env.localStorage
      : (typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null);
    this.indexedDB = env.indexedDB !== undefined
      ? env.indexedDB
      : (typeof globalThis.indexedDB !== "undefined" ? globalThis.indexedDB : null);
    this.location = env.location !== undefined
      ? env.location
      : (typeof globalThis.location !== "undefined" ? globalThis.location : null);
    this.history = env.history !== undefined
      ? env.history
      : (typeof globalThis.history !== "undefined" ? globalThis.history : null);
    this.getWindowName = env.getWindowName || (() => {
      try { return typeof globalThis.window !== "undefined" ? String(globalThis.window.name || "") : ""; }
      catch { return ""; }
    });
    this.setWindowName = env.setWindowName || ((val) => {
      try { if (typeof globalThis.window !== "undefined") globalThis.window.name = val; }
      catch {}
    });

    this.memoryFallback = null;
    this.localAvailable = false;
    this.idbAvailable = false;
    this.storageStatus = "memory-fallback";
    this.lastError = null;
    this._dbPromise = null;
  }

  _updateStatus() {
    if (this.localAvailable && this.idbAvailable) this.storageStatus = "durable";
    else if (this.localAvailable || this.idbAvailable) this.storageStatus = "local-only";
    else this.storageStatus = "memory-fallback";
  }

  _probeLocalStorage() {
    if (!this.localStorage) {
      this.localAvailable = false;
      this._updateStatus();
      return false;
    }
    try {
      const probeKey = "__krp_probe__";
      this.localStorage.setItem(probeKey, "1");
      this.localStorage.removeItem(probeKey);
      this.localAvailable = true;
    } catch (err) {
      this.localAvailable = false;
      this.lastError = err;
    }
    this._updateStatus();
    return this.localAvailable;
  }

  _openIdb() {
    if (!this.indexedDB) return Promise.resolve(null);
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve) => {
      try {
        const req = this.indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("state")) db.createObjectStore("state");
          if (!db.objectStoreNames.contains("backups")) db.createObjectStore("backups");
        };
        req.onsuccess = () => {
          this.idbAvailable = true;
          this._updateStatus();
          resolve(req.result);
        };
        req.onerror = () => {
          this.idbAvailable = false;
          this.lastError = req.error || new Error("IndexedDB open failed");
          this._updateStatus();
          resolve(null);
        };
      } catch (err) {
        this.idbAvailable = false;
        this.lastError = err;
        this._updateStatus();
        resolve(null);
      }
    });
    return this._dbPromise;
  }

  async _idbGet(storeName, key) {
    const db = await this._openIdb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async _idbPut(storeName, key, value) {
    const db = await this._openIdb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, "readwrite");
        const req = tx.objectStore(storeName).put(value, key);
        req.onsuccess = () => resolve(true);
        req.onerror = () => {
          this.lastError = req.error;
          resolve(false);
        };
      } catch (err) {
        this.lastError = err;
        resolve(false);
      }
    });
  }

  _readLegacyHash() {
    try {
      const hash = this.location?.hash || "";
      if (!hash.startsWith("#t=")) return null;
      const raw = decodeURIComponent(hash.slice(3));
      return normalizeStateV6(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  _clearLegacyHash() {
    try {
      const hash = this.location?.hash || "";
      if (!hash.startsWith("#t=")) return;
      const cleanUrl = (this.location.pathname || "/") + (this.location.search || "");
      if (this.history && typeof this.history.replaceState === "function") {
        this.history.replaceState(null, "", cleanUrl);
      }
    } catch {}
  }

  _readLegacyWindowName() {
    try {
      const wn = this.getWindowName();
      if (!wn || !wn.startsWith("topik1:")) return null;
      const raw = decodeURIComponent(wn.slice(7));
      return normalizeStateV6(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  _clearLegacyWindowName() {
    try {
      const wn = this.getWindowName();
      if (wn && wn.startsWith("topik1:")) {
        this.setWindowName("");
      }
    } catch {}
  }

  _readLocalV6() {
    if (!this.localAvailable) return null;
    try {
      const raw = this.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return normalizeStateV6(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  async bootAndMigrate() {
    this._probeLocalStorage();

    const candidates = [];
    const localState = this._readLocalV6();
    if (localState) candidates.push({ source: "localStorage", state: localState });

    const idbRaw = await this._idbGet("state", STORAGE_KEY);
    if (idbRaw) {
      try {
        candidates.push({ source: "indexedDB", state: normalizeStateV6(idbRaw) });
      } catch {}
    }

    const hashState = this._readLegacyHash();
    if (hashState) candidates.push({ source: "legacyHash", state: hashState });

    const nameState = this._readLegacyWindowName();
    if (nameState) candidates.push({ source: "legacyWindowName", state: nameState });

    let best = null;
    for (const c of candidates) {
      if (!best || c.state.savedAt > best.state.savedAt) {
        best = c;
      }
    }

    const migratedFromLegacy = Boolean(hashState || nameState);
    const chosen = best ? best.state : createEmptyState();
    this.memoryFallback = structuredClone(chosen);

    if (best) {
      await this.save(chosen);
    }

    if (hashState) this._clearLegacyHash();
    if (nameState) this._clearLegacyWindowName();

    return {
      state: chosen,
      source: best ? best.source : "fresh",
      migratedFromLegacy,
      storageStatus: this.storageStatus
    };
  }

  async save(state) {
    const normalized = normalizeStateV6(state);
    this.memoryFallback = structuredClone(normalized);

    if (this.localStorage) {
      try {
        this.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
        this.localAvailable = true;
      } catch (err) {
        this.localAvailable = false;
        this.lastError = err;
      }
    }

    if (this.indexedDB) {
      const ok = await this._idbPut("state", STORAGE_KEY, normalized);
      this.idbAvailable = ok;
    }

    this._updateStatus();
    return { ok: this.storageStatus !== "memory-fallback", storageStatus: this.storageStatus };
  }

  async clear() {
    this.memoryFallback = createEmptyState();
    if (this.localStorage) {
      try { this.localStorage.removeItem(STORAGE_KEY); } catch {}
    }
    if (this.indexedDB) {
      await this._idbPut("state", STORAGE_KEY, this.memoryFallback);
    }
    this._clearLegacyHash();
    this._clearLegacyWindowName();
    return this.memoryFallback;
  }

  exportJson(state) {
    const normalized = normalizeStateV6(state);
    return JSON.stringify({
      schema: "krp_export",
      v: 6,
      exportedAt: Date.now(),
      stageTargets: { ...STAGE_TARGETS },
      state: normalized
    }, null, 2);
  }

  async importJson(raw, currentState) {
    const snapshotBefore = structuredClone(currentState || this.memoryFallback || createEmptyState());
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") {
        throw new Error("JSON root must be an object");
      }
      let nextState;
      if (parsed.schema === "krp_export" && parsed.state) {
        nextState = normalizeStateV6(parsed.state);
      } else {
        nextState = normalizeStateV6(parsed);
      }
      nextState.savedAt = Math.max(nextState.savedAt || 0, Date.now());
      await this.save(nextState);
      return { ok: true, state: nextState, error: null };
    } catch (err) {
      this.memoryFallback = snapshotBefore;
      return {
        ok: false,
        state: snapshotBefore,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
}
