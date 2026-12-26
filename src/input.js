/**
 * Input, IME composition guard, and caret-aware virtual Hangul composer (P0).
 */

export const HANGUL_KEY = {
  q: "ㅂ", w: "ㅈ", e: "ㄷ", r: "ㄱ", t: "ㅅ", y: "ㅛ", u: "ㅕ", i: "ㅑ", o: "ㅐ", p: "ㅔ",
  a: "ㅁ", s: "ㄴ", d: "ㅇ", f: "ㄹ", g: "ㅎ", h: "ㅗ", j: "ㅓ", k: "ㅏ", l: "ㅣ",
  z: "ㅋ", x: "ㅌ", c: "ㅊ", v: "ㅍ", b: "ㅠ", n: "ㅜ", m: "ㅡ",
  Q: "ㅃ", W: "ㅉ", E: "ㄸ", R: "ㄲ", T: "ㅆ", O: "ㅒ", P: "ㅖ"
};

export const HANGUL_SHIFT = { q: "Q", w: "W", e: "E", r: "R", t: "T", o: "O", p: "P" };
const HANGUL_CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const HANGUL_JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const HANGUL_JONG = ["", "ㄱ", "ㄲ", "ㄳ", "ㄴ", "ㄵ", "ㄶ", "ㄷ", "ㄹ", "ㄺ", "ㄻ", "ㄼ", "ㄽ", "ㄾ", "ㄿ", "ㅀ", "ㅁ", "ㅂ", "ㅄ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];
const HANGUL_JUNG_COMBO = { "ㅗㅏ": "ㅘ", "ㅗㅐ": "ㅙ", "ㅗㅣ": "ㅚ", "ㅜㅓ": "ㅝ", "ㅜㅔ": "ㅞ", "ㅜㅣ": "ㅟ", "ㅡㅣ": "ㅢ" };
const HANGUL_JONG_COMBO = { "ㄱㅅ": "ㄳ", "ㄴㅈ": "ㄵ", "ㄴㅎ": "ㄶ", "ㄹㄱ": "ㄺ", "ㄹㅁ": "ㄻ", "ㄹㅂ": "ㄼ", "ㄹㅅ": "ㄽ", "ㄹㅌ": "ㄾ", "ㄹㅍ": "ㄿ", "ㄹㅎ": "ㅀ", "ㅂㅅ": "ㅄ" };
const HANGUL_JONG_SPLIT = { "ㄳ": ["ㄱ", "ㅅ"], "ㄵ": ["ㄴ", "ㅈ"], "ㄶ": ["ㄴ", "ㅎ"], "ㄺ": ["ㄹ", "ㄱ"], "ㄻ": ["ㄹ", "ㅁ"], "ㄼ": ["ㄹ", "ㅂ"], "ㄽ": ["ㄹ", "ㅅ"], "ㄾ": ["ㄹ", "ㅌ"], "ㄿ": ["ㄹ", "ㅍ"], "ㅀ": ["ㄹ", "ㅎ"], "ㅄ": ["ㅂ", "ㅅ"] };
const HANGUL_JUNG_SPLIT = { "ㅘ": "ㅗ", "ㅙ": "ㅗ", "ㅚ": "ㅗ", "ㅝ": "ㅜ", "ㅞ": "ㅜ", "ㅟ": "ㅜ", "ㅢ": "ㅡ" };

function hangulSyllable(cho, jung, jong) {
  return String.fromCharCode(0xAC00 + (cho * 21 + jung) * 28 + (jong || 0));
}

function hangulBreak(ch) {
  const code = ch.charCodeAt(0);
  if (code < 0xAC00 || code > 0xD7A3) return null;
  const n = code - 0xAC00;
  return { cho: Math.floor(n / 588), jung: Math.floor((n % 588) / 28), jong: n % 28 };
}

export function hangulApply(text, jamo) {
  const vowel = HANGUL_JUNG.indexOf(jamo) !== -1;
  const cons = HANGUL_CHO.indexOf(jamo) !== -1;
  if (!text) return jamo;
  const last = text.slice(-1);
  const rest = text.slice(0, -1);
  const syl = hangulBreak(last);
  if (!syl) {
    if (HANGUL_CHO.indexOf(last) !== -1 && vowel) {
      return rest + hangulSyllable(HANGUL_CHO.indexOf(last), HANGUL_JUNG.indexOf(jamo), 0);
    }
    if (HANGUL_JUNG.indexOf(last) !== -1 && vowel && HANGUL_JUNG_COMBO[last + jamo]) {
      return rest + HANGUL_JUNG_COMBO[last + jamo];
    }
    return text + jamo;
  }
  if (vowel) {
    if (!syl.jong) {
      const combo = HANGUL_JUNG_COMBO[HANGUL_JUNG.charAt(syl.jung) + jamo];
      if (combo) return rest + hangulSyllable(syl.cho, HANGUL_JUNG.indexOf(combo), 0);
      return text + jamo;
    }
    let moved = HANGUL_JONG[syl.jong];
    let keep = 0;
    if (HANGUL_JONG_SPLIT[moved]) {
      keep = HANGUL_JONG.indexOf(HANGUL_JONG_SPLIT[moved][0]);
      moved = HANGUL_JONG_SPLIT[moved][1];
    }
    return rest + hangulSyllable(syl.cho, syl.jung, keep) + hangulSyllable(HANGUL_CHO.indexOf(moved), HANGUL_JUNG.indexOf(jamo), 0);
  }
  if (cons) {
    if (!syl.jong && HANGUL_JONG.indexOf(jamo) > 0) {
      return rest + hangulSyllable(syl.cho, syl.jung, HANGUL_JONG.indexOf(jamo));
    }
    if (syl.jong) {
      const joined = HANGUL_JONG_COMBO[HANGUL_JONG[syl.jong] + jamo];
      if (joined) return rest + hangulSyllable(syl.cho, syl.jung, HANGUL_JONG.indexOf(joined));
    }
    return text + jamo;
  }
  return text + jamo;
}

export function hangulBackspace(text) {
  if (!text) return "";
  const last = text.slice(-1);
  const rest = text.slice(0, -1);
  const syl = hangulBreak(last);
  if (!syl) return rest;
  if (syl.jong) {
    const tail = HANGUL_JONG[syl.jong];
    if (HANGUL_JONG_SPLIT[tail]) {
      return rest + hangulSyllable(syl.cho, syl.jung, HANGUL_JONG.indexOf(HANGUL_JONG_SPLIT[tail][0]));
    }
    return rest + hangulSyllable(syl.cho, syl.jung, 0);
  }
  const head = HANGUL_JUNG_SPLIT[HANGUL_JUNG.charAt(syl.jung)];
  if (head) return rest + hangulSyllable(syl.cho, HANGUL_JUNG.indexOf(head), 0);
  return rest + HANGUL_CHO.charAt(syl.cho);
}

export function hangulType(text, latin) {
  if (latin === "Backspace") return hangulBackspace(text);
  if (latin === " ") return text + " ";
  const jamo = HANGUL_KEY[latin];
  return jamo ? hangulApply(text, jamo) : text;
}

export function applyHangulEdit(value, selectionStart, selectionEnd, latin) {
  const str = String(value || "");
  const start = typeof selectionStart === "number" ? Math.max(0, Math.min(selectionStart, str.length)) : str.length;
  const end = typeof selectionEnd === "number" ? Math.max(start, Math.min(selectionEnd, str.length)) : start;

  const before = str.slice(0, start);
  const after = str.slice(end);

  if (start !== end) {
    if (latin === "Backspace") {
      return { value: before + after, caret: start };
    }
    const inserted = hangulType("", latin);
    return { value: before + inserted + after, caret: start + inserted.length };
  }

  const nextBefore = hangulType(before, latin);
  return { value: nextBefore + after, caret: nextBefore.length };
}

export function shouldBypassKeydown(event, isComposing = false) {
  if (!event) return true;
  if (event.metaKey || event.ctrlKey || event.altKey) return true;
  if (isComposing || event.isComposing || event.keyCode === 229 || event.key === "Process") return true;
  return false;
}

export function shouldSubmitOnEnter(event, isComposing = false) {
  if (!event || event.key !== "Enter") return false;
  if (shouldBypassKeydown(event, isComposing)) return false;
  return true;
}

export function normalizeLatinKey(key) {
  if (typeof key !== "string") return "";
  if (key.length === 1 && !HANGUL_KEY[key] && HANGUL_KEY[key.toLowerCase()]) {
    return key.toLowerCase();
  }
  return key;
}

export function attachAnswerInputHandlers(input, opts) {
  const {
    toKorean,
    isAnswering,
    onSubmit,
    onDraftChange,
    onShiftChange,
    onKeyLight
  } = opts;

  let isComposing = false;

  input.addEventListener("compositionstart", () => {
    isComposing = true;
  });

  input.addEventListener("compositionend", () => {
    isComposing = false;
    if (onDraftChange) onDraftChange(input.value, input.selectionStart, input.selectionEnd);
  });

  input.addEventListener("input", () => {
    if (onDraftChange) onDraftChange(input.value, input.selectionStart, input.selectionEnd);
  });

  input.addEventListener("keydown", (event) => {
    if (shouldBypassKeydown(event, isComposing)) {
      return;
    }

    if (shouldSubmitOnEnter(event, isComposing)) {
      event.preventDefault();
      if (onSubmit) onSubmit();
      return;
    }

    if (!toKorean || (isAnswering && isAnswering())) return;

    if (event.key === "Shift") {
      if (onShiftChange) onShiftChange(true);
      return;
    }

    const latin = normalizeLatinKey(event.key);
    if (latin === "Backspace" || latin === " " || HANGUL_KEY[latin]) {
      event.preventDefault();
      const edit = applyHangulEdit(input.value, input.selectionStart, input.selectionEnd, latin);
      input.value = edit.value;
      if (typeof input.setSelectionRange === "function") {
        input.setSelectionRange(edit.caret, edit.caret);
      }
      if (onDraftChange) onDraftChange(edit.value, edit.caret, edit.caret);
      if (onKeyLight) {
        onKeyLight(
          latin === " " ? "space" : latin === "Backspace" ? "back" : latin.toLowerCase(),
          latin === " " ? "space" : HANGUL_KEY[latin] || ""
        );
      }
    }
  });

  input.addEventListener("keyup", (event) => {
    if (toKorean && event.key === "Shift" && onShiftChange) {
      onShiftChange(false);
    }
  });
}
