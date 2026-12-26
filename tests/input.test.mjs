import test from "node:test";
import assert from "node:assert/strict";
import {
  applyHangulEdit,
  shouldBypassKeydown,
  shouldSubmitOnEnter
} from "../src/input.js";
import { createPracticeController } from "../src/state.js";

test("applyHangulEdit inserts and composes Hangul at mid-string caret", () => {
  // Start with "안녕요", caret between 녕 (index 2) and 요 (index 3)
  let edit = applyHangulEdit("안녕요", 2, 2, "g"); // ㅎ
  assert.equal(edit.value, "안녕ㅎ요");
  assert.equal(edit.caret, 3);

  edit = applyHangulEdit(edit.value, edit.caret, edit.caret, "k"); // ㅏ -> 하
  assert.equal(edit.value, "안녕하요");
  assert.equal(edit.caret, 3);

  edit = applyHangulEdit(edit.value, edit.caret, edit.caret, "t"); // ㅅ -> 핫
  assert.equal(edit.value, "안녕핫요");
  assert.equal(edit.caret, 3);

  edit = applyHangulEdit(edit.value, edit.caret, edit.caret, "p"); // ㅔ -> 하세
  assert.equal(edit.value, "안녕하세요");
  assert.equal(edit.caret, 4);
});

test("applyHangulEdit backspaces syllable at caret and replaces selected range", () => {
  // Backspace at caret 2 in "한글요" decomposes 글 -> 그
  const b1 = applyHangulEdit("한글요", 2, 2, "Backspace");
  assert.equal(b1.value, "한그요");
  assert.equal(b1.caret, 2);

  // Selection replacement
  const r1 = applyHangulEdit("물 마셔요", 0, 1, "q"); // replace 물 with ㅂ
  assert.equal(r1.value, "ㅂ 마셔요");
  assert.equal(r1.caret, 1);
});

test("shouldBypassKeydown allows Cmd/Ctrl/Alt shortcuts and IME composition through", () => {
  assert.equal(shouldBypassKeydown({ key: "a", metaKey: true }, false), true);
  assert.equal(shouldBypassKeydown({ key: "c", ctrlKey: true }, false), true);
  assert.equal(shouldBypassKeydown({ key: "Backspace", altKey: true }, false), true);
  assert.equal(shouldBypassKeydown({ key: "Process", isComposing: false }, false), true);
  assert.equal(shouldBypassKeydown({ key: "r", keyCode: 229 }, false), true);
  assert.equal(shouldBypassKeydown({ key: "r", isComposing: true }, false), true);
  assert.equal(shouldBypassKeydown({ key: "r" }, true), true);
  assert.equal(shouldBypassKeydown({ key: "r" }, false), false);
});

test("shouldSubmitOnEnter blocks Enter during IME composition", () => {
  assert.equal(shouldSubmitOnEnter({ key: "Enter", isComposing: true }, false), false);
  assert.equal(shouldSubmitOnEnter({ key: "Enter" }, true), false);
  assert.equal(shouldSubmitOnEnter({ key: "Enter", keyCode: 229 }, false), false);
  assert.equal(shouldSubmitOnEnter({ key: "Enter", isComposing: false }, false), true);
});

test("practice state controller defaults hints OFF and preserves card/draft/timer on hint toggle", () => {
  let clock = 10000;
  const items = [
    { id: "s1", ko: "물을 마셨어요.", en: "I drank water." },
    { id: "s2", ko: "책을 읽어요.", en: "I read a book." }
  ];
  let idx = 0;
  const ctrl = createPracticeController({
    pickSentence: () => items[idx++ % items.length],
    now: () => clock
  });

  assert.equal(ctrl.hintsVisible, false);
  assert.equal(ctrl.enableEnToKo, false);

  const card = ctrl.advanceQuestion();
  assert.equal(card.dir, "ko-en");
  assert.equal(card.hintsUsed, false);
  ctrl.updateDraft("I drank", 7, 7);

  clock += 5000;
  ctrl.setHintsVisible(true);
  assert.equal(ctrl.activeCard.item.id, "s1"); // same sentence
  assert.equal(ctrl.activeCard.draftInput, "I drank"); // draft preserved
  assert.equal(ctrl.activeCard.questionStart, 10000); // timer NOT reset
  assert.equal(ctrl.activeCard.hintsUsed, true); // peek tracked
  assert.equal(ctrl.elapsedSeconds(), 5);
});
