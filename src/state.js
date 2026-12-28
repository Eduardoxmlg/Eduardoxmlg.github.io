/**
 * Active practice card state manager & story reading timer (v1.2).
 * - Preserves active sentence, direction, draft, caret, hintsUsed, and timer across tab switches / hint toggles.
 * - Supports visibilitychange pause/resume so background tab time is never counted.
 * - Supports pure story readingMs timer (tab-visible + 60s idle timeout).
 */

export const STORY_IDLE_TIMEOUT_MS = 60000;

export function createPracticeController({ pickSentence, now = () => Date.now() }) {
  const controller = {
    activeCard: null,
    hintsVisible: false, // Hints default OFF (opt-in peek)
    enableEnToKo: false, // Reading-first KO->EN default; EN->KO optional
    sessionStart: now(),
    _pausedAt: null,

    loadCard(item, opts = {}) {
      if (!item) {
        this.activeCard = null;
        return null;
      }
      const dir = item.type === "decoding"
        ? "decoding"
        : (this.enableEnToKo ? "en-ko" : "ko-en");
      const t = now();
      this.sessionStart = t;
      this._pausedAt = null;
      this.activeCard = {
        item,
        dir,
        isRecap: Boolean(opts.isRecap),
        draftInput: "",
        caretStart: 0,
        caretEnd: 0,
        hintsUsed: Boolean(this.hintsVisible),
        questionStart: t,
        accumulatedMs: 0,
        activeSince: t,
        lastActivityAt: t,
        answered: false,
        result: null
      };
      return this.activeCard;
    },

    advanceQuestion(opts = {}) {
      const item = pickSentence();
      return this.loadCard(item, opts);
    },

    recordActivity() {
      if (!this.activeCard || this.activeCard.answered || this._pausedAt !== null) return;
      const t = now();
      this._flushIdle(t);
      this.activeCard.lastActivityAt = t;
      this.activeCard.activeSince = t;
    },

    _flushIdle(at) {
      const card = this.activeCard;
      if (!card || card.activeSince === null) return;
      const idleCap = card.lastActivityAt !== null ? card.lastActivityAt + STORY_IDLE_TIMEOUT_MS : at;
      const effectiveEnd = Math.min(at, idleCap);
      if (effectiveEnd > card.activeSince) {
        card.accumulatedMs += effectiveEnd - card.activeSince;
      }
      card.activeSince = at;
    },

    pauseTimer() {
      if (!this.activeCard || this.activeCard.answered || this._pausedAt !== null) return;
      const t = now();
      this._flushIdle(t);
      this.activeCard.activeSince = null;
      this._pausedAt = t;
    },

    resumeTimer() {
      if (!this.activeCard || this.activeCard.answered || this._pausedAt === null) return;
      const t = now();
      const pauseDelta = Math.max(0, t - this._pausedAt);
      this.sessionStart += pauseDelta;
      this.activeCard.activeSince = t;
      this.activeCard.lastActivityAt = t;
      this._pausedAt = null;
    },

    elapsedMs() {
      if (!this.activeCard) return 0;
      const card = this.activeCard;
      let total = card.accumulatedMs || 0;
      if (card.activeSince !== null && !card.answered) {
        const t = now();
        const idleCap = card.lastActivityAt !== null ? card.lastActivityAt + STORY_IDLE_TIMEOUT_MS : t;
        const effectiveEnd = Math.min(t, idleCap);
        total += Math.max(0, effectiveEnd - card.activeSince);
      }
      return total;
    },

    elapsedSeconds() {
      if (!this.activeCard) return 1;
      return Math.max(1, Math.round(this.elapsedMs() / 1000));
    },

    setHintsVisible(visible) {
      this.hintsVisible = Boolean(visible);
      if (this.activeCard && this.hintsVisible) {
        this.activeCard.hintsUsed = true;
      }
      return this.activeCard;
    },

    setEnableEnToKo(enabled) {
      this.enableEnToKo = Boolean(enabled);
      return this.enableEnToKo;
    },

    updateDraft(value, caretStart, caretEnd) {
      if (!this.activeCard || this.activeCard.answered) return;
      this.activeCard.draftInput = String(value || "");
      this.activeCard.caretStart = typeof caretStart === "number" ? caretStart : this.activeCard.draftInput.length;
      this.activeCard.caretEnd = typeof caretEnd === "number" ? caretEnd : this.activeCard.caretStart;
    },

    markAnswered(result) {
      if (!this.activeCard) return null;
      if (this.activeCard.activeSince !== null) {
        this._flushIdle(now());
        this.activeCard.activeSince = null;
      }
      this._pausedAt = null;
      this.activeCard.answered = true;
      this.activeCard.result = result;
      return this.activeCard;
    }
  };
  return controller;
}

export function createStoryReadingTimer({ now = () => Date.now(), idleTimeoutMs = STORY_IDLE_TIMEOUT_MS } = {}) {
  let running = false;
  let paused = false;
  let activeSince = null;
  let lastActivityAt = null;
  let accumulatedMs = 0;

  function flush(at) {
    if (!running || paused || activeSince === null) return;
    const effectiveEnd = lastActivityAt !== null
      ? Math.min(at, lastActivityAt + idleTimeoutMs)
      : at;
    if (effectiveEnd > activeSince) {
      accumulatedMs += (effectiveEnd - activeSince);
    }
    activeSince = at;
  }

  return {
    start() {
      const t = now();
      running = true;
      paused = false;
      activeSince = t;
      lastActivityAt = t;
      accumulatedMs = 0;
    },
    recordActivity() {
      if (!running || paused) return;
      const t = now();
      flush(t);
      lastActivityAt = t;
      activeSince = t;
    },
    pause() {
      if (!running || paused) return;
      flush(now());
      paused = true;
      activeSince = null;
    },
    resume() {
      if (!running || !paused) return;
      const t = now();
      paused = false;
      activeSince = t;
      lastActivityAt = t;
    },
    stop() {
      if (!running) return accumulatedMs;
      if (!paused) flush(now());
      running = false;
      paused = false;
      activeSince = null;
      return accumulatedMs;
    },
    getElapsedMs() {
      if (!running || paused || activeSince === null) return accumulatedMs;
      const t = now();
      const effectiveEnd = lastActivityAt !== null
        ? Math.min(t, lastActivityAt + idleTimeoutMs)
        : t;
      return accumulatedMs + Math.max(0, effectiveEnd - activeSince);
    },
    isRunning() {
      return running;
    }
  };
}
