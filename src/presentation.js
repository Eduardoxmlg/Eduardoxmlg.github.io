/**
 * Presentation-only helpers for mobile polish (v1.2.2 UI).
 * Does not change grading, SRS, queue logic, or persistence.
 */

export function formatCharsPerMin(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return "0";
  return Math.round(n).toLocaleString("en-US");
}

export function showRecapChrome(phase) {
  return phase === "recap";
}

export function formatQueueProgress(session) {
  if (!session) return "Batch: 1 / 20";
  if (session.phase === "recap") {
    const total = Array.isArray(session.recapQueue) ? session.recapQueue.length : 0;
    const cur = Math.min((session.recapCursor || 0) + 1, total || 1);
    return "Review " + cur + " / " + total;
  }
  const total = Array.isArray(session.mainQueue) ? session.mainQueue.length : 0;
  const cur = Math.min((session.cursor || 0) + 1, total || 1);
  return "Batch: " + cur + " / " + total;
}

export function formatActiveTime(hours) {
  const totalSec = Math.max(0, Math.round(Number(hours) * 3600));
  const hr = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  if (hr === 0 && min === 0 && totalSec > 0) return "0h <1m";
  return hr + "h " + min + "m";
}

export function recapPromptPrefix(phase) {
  // Banner carries the recap cue. Never prefix the prompt, including a stale
  // answered recap card after the session phase becomes "completed".
  void phase;
  return "";
}
