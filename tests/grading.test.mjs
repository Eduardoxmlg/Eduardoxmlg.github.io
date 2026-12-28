import test from "node:test";
import assert from "node:assert/strict";
import {
  countHangulChars,
  normalizeHangul,
  gradeEnToKo,
  gradeKoToEn,
  gradeStoryMcq
} from "../src/grading.js";

test("gradeEnToKo: NFC and NFD Hangul match identically", () => {
  const nfc = "물을 마셨어요.".normalize("NFC");
  const nfd = "물을 마셨어요.".normalize("NFD");
  assert.notEqual(nfc, nfd);
  const res = gradeEnToKo(nfd, nfc);
  assert.equal(res.ok, true);
  assert.equal(res.reason, "exact_nfc_match");
});

test("gradeEnToKo: strips Korean/full-width punctuation and checks koVariants", () => {
  const item = {
    ko: "오늘 도서관에서 책을 읽었어요.",
    koVariants: ["오늘 도서관에서 친구랑 책을 읽었어요."]
  };
  assert.equal(gradeEnToKo("오늘 도서관에서 책을 읽었어요。", item).ok, true);
  const variantRes = gradeEnToKo("오늘 도서관에서 친구랑 책을 읽었어요!".normalize("NFD"), item);
  assert.equal(variantRes.ok, true);
  assert.equal(variantRes.matchedVariant, item.koVariants[0]);
});

test("gradeKoToEn: expands English contractions and curly apostrophes", () => {
  assert.equal(gradeKoToEn("I'm a student.", "I am a student.").ok, true);
  assert.equal(gradeKoToEn("I’m a student", "I am a student.").ok, true);
  assert.equal(gradeKoToEn("I don't eat meat.", "I do not eat meat.").ok, true);
  assert.equal(gradeKoToEn("It’s warm today.", "It is warm today.").ok, true);
  assert.equal(gradeKoToEn("I can't go.", "I cannot go.").ok, true);
});

test("gradeKoToEn: strips diacritics cleanly", () => {
  assert.equal(gradeKoToEn("I went to the café.", "I went to the cafe.").ok, true);
  assert.equal(gradeKoToEn("I went to the cafe", "I went to the café.").ok, true);
});

test("gradeKoToEn: rejects negation/polarity contradictions", () => {
  const res1 = gradeKoToEn("I do not eat rice.", "I eat rice.");
  assert.equal(res1.ok, false);
  assert.equal(res1.reason, "polarity_mismatch");

  const res2 = gradeKoToEn("I don't drink water.", "I drink water.");
  assert.equal(res2.ok, false);
  assert.equal(res2.reason, "polarity_mismatch");

  const res3 = gradeKoToEn("I never eat rice.", "I eat rice.");
  assert.equal(res3.ok, false);
  assert.equal(res3.reason, "polarity_mismatch");

  const res4 = gradeKoToEn("I eat rice.", "I do not eat rice.");
  assert.equal(res4.ok, false);
  assert.equal(res4.reason, "polarity_mismatch");
});

test("gradeKoToEn: rejects extra-word padding / contradictory content words", () => {
  const res = gradeKoToEn("I eat rice and pizza tomorrow.", "I eat rice.");
  assert.equal(res.ok, false);
  assert.equal(res.reason, "extra_content_words");
});

test("gradeKoToEn: supports enVariants and reports hintsUsed", () => {
  const item = {
    en: "I read a book with a friend at the library today.",
    enVariants: [
      "Today I read a book at the library with my friend.",
      "I read books together with a friend at the library today."
    ]
  };
  const exactVar = gradeKoToEn("Today I read a book at the library with my friend", item, { hintsUsed: true });
  assert.equal(exactVar.ok, true);
  assert.equal(exactVar.matchedVariant, item.enVariants[0]);
  assert.equal(exactVar.reason, "exact_match");
  assert.equal(exactVar.hintsUsed, true);

  const lexicalVar = gradeKoToEn("I read books together with my friend at the library today.", item, { hintsUsed: false });
  assert.equal(lexicalVar.ok, true);
  assert.equal(lexicalVar.matchedVariant, item.enVariants[1]);
  assert.equal(lexicalVar.hintsUsed, false);
});

test("countHangulChars counts only Hangul syllables [\uAC00-\uD7A3]", () => {
  assert.equal(countHangulChars("한국어"), 3);
  assert.equal(countHangulChars("오늘 도서관에서 친구와 같이 책을 읽었어요."), 18);
  assert.equal(countHangulChars("Hello 123 !?"), 0);
});

test("gradeStoryMcq: enforces 4/5 gate, hints-off, first-read, and extracts fragile IDs", () => {
  const questions = [
    { id: "q1", answerId: "b", targetLemmaId: "비", structureId: "s1_part_iga_subject" },
    { id: "q2", answerId: "b", targetLemmaId: "따뜻하다", structureId: "s1_mod_adj_eun_n" },
    { id: "q3", answerId: "a", targetLemmaId: "도서관", structureId: "s1_part_eseo_action_place" },
    { id: "q4", answerId: "c", targetLemmaId: "시장", structureId: "s1_conn_geuraeseo_so" },
    { id: "q5", answerId: "d", targetLemmaId: "읽다", structureId: "s1_pred_past_asseo_eosseo" }
  ];

  const passRes = gradeStoryMcq(questions, { q1: "b", q2: "b", q3: "a", q4: "c", q5: "a" }, { hintsUsed: false, firstRead: true });
  assert.equal(passRes.correct, 4);
  assert.equal(passRes.storyComp, 0.8);
  assert.equal(passRes.gatePassed, true);
  assert.deepEqual(passRes.missedLemmaIds, ["읽다"]);
  assert.deepEqual(passRes.missedStructureIds, ["s1_pred_past_asseo_eosseo"]);

  // Hinted attempt cannot pass gate even at 5/5
  const hintedRes = gradeStoryMcq(questions, { q1: "b", q2: "b", q3: "a", q4: "c", q5: "d" }, { hintsUsed: true, firstRead: true });
  assert.equal(hintedRes.storyComp, 1);
  assert.equal(hintedRes.gatePassed, false);
});
