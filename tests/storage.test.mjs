import test from "node:test";
import assert from "node:assert/strict";
import {
  STORAGE_KEY,
  STAGE_TARGETS,
  StorageAdapter,
  createEmptyState,
  recordStoryAttempt
} from "../src/storage.js";

function makeMemoryLocalStorage(opts = {}) {
  const map = new Map();
  return {
    getItem(k) {
      if (opts.throwOnGet) throw new Error("SecurityError");
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (opts.throwOnSet) throw new Error("QuotaExceededError");
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    _map: map
  };
}

test("migrates legacy v5 #t= URL hash to krp_state_v6 and strips hash", async () => {
  const legacyV5 = {
    v: 5,
    savedAt: 1700000000000,
    hours: 12.5,
    correct: 40,
    total: 50,
    recent: [["물".normalize("NFD"), "마시다"]],
    kos: ["물을 마셨어요."],
    topics: ["food"],
    structures: ["drink"],
    w: [
      ["물".normalize("NFD"), 5, 4, 1, 2, 260, 6, 1700500000000, "cycling"]
    ]
  };

  const ls = makeMemoryLocalStorage();
  const loc = { hash: "#t=" + encodeURIComponent(JSON.stringify(legacyV5)), pathname: "/", search: "" };
  let replacedUrl = null;
  const hist = { replaceState(_s, _t, url) { replacedUrl = url; loc.hash = ""; } };

  const adapter = new StorageAdapter({
    localStorage: ls,
    indexedDB: null,
    location: loc,
    history: hist,
    getWindowName: () => "",
    setWindowName: () => {}
  });

  const boot = await adapter.bootAndMigrate();
  assert.equal(boot.migratedFromLegacy, true);
  assert.equal(boot.source, "legacyHash");
  assert.equal(boot.state.hours, 12.5);
  assert.equal(boot.state.wordStats["물"].exposures, 5);
  assert.equal(boot.state.wordStats["물"].ef, 2.6);
  assert.equal(replacedUrl, "/");
  assert.equal(loc.hash, "");
  assert.ok(ls.getItem(STORAGE_KEY));
});

test("resolves savedAt conflict between localStorage and window.name (picks newest)", async () => {
  const ls = makeMemoryLocalStorage();
  const older = createEmptyState();
  older.savedAt = 1000;
  older.hours = 2;
  ls.setItem(STORAGE_KEY, JSON.stringify(older));

  const newerLegacy = {
    v: 5,
    savedAt: 5000,
    hours: 9.25,
    correct: 20,
    total: 25,
    w: [["책", 3, 3, 0, 3, 250, 15, 0, "mastered"]]
  };
  let winName = "topik1:" + encodeURIComponent(JSON.stringify(newerLegacy));

  const adapter = new StorageAdapter({
    localStorage: ls,
    indexedDB: null,
    location: { hash: "", pathname: "/", search: "" },
    history: { replaceState() {} },
    getWindowName: () => winName,
    setWindowName: (v) => { winName = v; }
  });

  const boot = await adapter.bootAndMigrate();
  assert.equal(boot.source, "legacyWindowName");
  assert.equal(boot.state.hours, 9.25);
  assert.equal(boot.state.wordStats["책"].status, "mastered");
  assert.equal(winName, "");
});

test("falls back gracefully to memory when localStorage throws SecurityError/QuotaExceededError", async () => {
  const throwingLs = makeMemoryLocalStorage({ throwOnSet: true });
  const adapter = new StorageAdapter({
    localStorage: throwingLs,
    indexedDB: null,
    location: { hash: "", pathname: "/", search: "" },
    history: { replaceState() {} },
    getWindowName: () => "",
    setWindowName: () => {}
  });

  const boot = await adapter.bootAndMigrate();
  assert.equal(boot.storageStatus, "memory-fallback");

  const st = boot.state;
  st.hours = 3.5;
  st.savedAt = Date.now();
  const saveRes = await adapter.save(st);
  assert.equal(saveRes.storageStatus, "memory-fallback");
  assert.equal(adapter.memoryFallback.hours, 3.5);
});

test("JSON export/import round-trip and atomic rollback on invalid JSON", async () => {
  const ls = makeMemoryLocalStorage();
  const adapter = new StorageAdapter({
    localStorage: ls,
    indexedDB: null,
    location: { hash: "", pathname: "/", search: "" },
    history: { replaceState() {} },
    getWindowName: () => "",
    setWindowName: () => {}
  });

  const original = createEmptyState();
  original.hours = 14;
  original.correct = 55;
  original.total = 60;
  original.savedAt = 2000;
  await adapter.save(original);

  const exported = adapter.exportJson(original);
  const parsed = JSON.parse(exported);
  assert.equal(parsed.schema, "krp_export");
  assert.equal(parsed.v, 6);
  assert.deepEqual(parsed.stageTargets, STAGE_TARGETS);

  // Invalid JSON must NOT clobber current state
  const badRes = await adapter.importJson("{not valid json", original);
  assert.equal(badRes.ok, false);
  assert.equal(badRes.state.hours, 14);
  assert.equal(JSON.parse(ls.getItem(STORAGE_KEY)).hours, 14);

  // Valid import succeeds
  const imported = await adapter.importJson(exported, createEmptyState());
  assert.equal(imported.ok, true);
  assert.equal(imported.state.hours, 14);
  assert.equal(imported.state.correct, 55);
});

test("recordStoryAttempt computes pure reading speed (charsPerMin) and sets fragile flags", () => {
  const st = createEmptyState();
  const rec = recordStoryAttempt(st, {
    storyId: "s1-story-001",
    readingMs: 30000, // 0.5 min
    charCount: 90,
    mcqCorrect: 4,
    mcqTotal: 5,
    hintsUsed: false,
    firstRead: true,
    missedLemmaIds: ["따뜻하다"],
    missedStructureIds: ["s1_mod_adj_eun_n"]
  });

  assert.equal(rec.charsPerMin, 180);
  assert.equal(rec.storyComp, 0.8);
  assert.equal(rec.gatePassed, true);
  assert.equal(st.wordStats["따뜻하다"].fragile, true);
  assert.equal(st.structureStats["s1_mod_adj_eun_n"].fragile, true);
});

test("clamps negative, NaN, Infinity, and absurdly large numeric fields on #t= migration and import", async () => {
  const hostileV5 = {
    v: 5,
    savedAt: 9e18,
    hours: -42.5,
    correct: 999999999999,
    total: 5,
    w: [
      ["물", -10, 999999999, -5, -1, 99999, 999999, -500, "bogus_status"]
    ]
  };
  const ls = makeMemoryLocalStorage();
  const loc = { hash: "#t=" + encodeURIComponent(JSON.stringify(hostileV5)), pathname: "/", search: "" };
  const hist = { replaceState(_s, _t, _u) { loc.hash = ""; } };
  const adapter = new StorageAdapter({
    localStorage: ls, indexedDB: null, location: loc, history: hist,
    getWindowName: () => "", setWindowName: () => {}
  });
  const boot = await adapter.bootAndMigrate();
  assert.equal(boot.state.hours, 0);
  assert.equal(boot.state.total, 5);
  assert.equal(boot.state.correct, 5); // clamped to total
  assert.ok(boot.state.savedAt <= 4102444800000);
  assert.equal(boot.state.wordStats["물"].exposures, 0);
  assert.equal(boot.state.wordStats["물"].ef, 5.0);
  assert.equal(boot.state.wordStats["물"].interval, 3650);
  assert.equal(boot.state.wordStats["물"].dueAt, 0);
  assert.equal(boot.state.wordStats["물"].status, "learning");
});
