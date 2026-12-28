/**
 * Grading engine for Korean Reading Program (v1.2).
 * - NFC-normalized Hangul grading for EN->KO (optional typing mode)
 * - Principled KO->EN English grading:
 *   - Rejects embedded Hangul in English answers
 *   - Full-width ASCII normalization (IME width mode)
 *   - Recognized English loanword diacritic folding (rejects arbitrary accented typos)
 *   - Contractions (including apostrophe-omitted mobile typing)
 *   - Negation/polarity parity, pronoun preservation, tense auxiliary preservation
 *   - Monotonic word-order check (LCS) with fronted time-adverb flexibility
 *   - Multiset repetition & extra-word guard
 *   - Natural KO->EN translation equivalences (e.g., ~주세요 request framing, 밥 = rice/meal)
 * - Story comprehension MCQ grading with fragile lemma/structure extraction
 */

export const NEGATION_TOKENS = new Set([
  "not", "no", "never", "none", "nothing", "neither", "nor", "cannot", "without"
]);

const HANGUL_RE = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]/;

// Recognized English loanwords that legitimately carry diacritics
const ENGLISH_DIACRITIC_LOANWORDS = new Set([
  "cafe", "resume", "naive", "fiance", "fiancee", "cliche", "entree", "touche",
  "saute", "jalapeno", "pinata", "uber", "deja", "facade", "protege", "matinee",
  "soiree", "creme", "pate", "chateau", "cooperate", "coordinate", "reenter", "noel"
]);

// Articles and light optional particles that don't flip meaning
const OPTIONAL_STOP_WORDS = new Set([
  "a", "an", "the", "to", "on", "in", "at", "of", "with", "and", "for", "this", "that", "some"
]);

// Pronouns and tense auxiliaries are ALWAYS preserved for subject/object & tense accuracy
const PRONOUN_TOKENS = new Set([
  "i", "me", "my", "we", "us", "our", "you", "your",
  "he", "him", "his", "she", "her", "it", "they", "them", "their"
]);

const TENSE_AUX_TOKENS = new Set([
  "am", "is", "are", "was", "were", "will", "would", "did", "had"
]);

const MOVABLE_TIME_ADVERBS = new Set([
  "today", "yesterday", "tomorrow", "now", "always", "often", "sometimes", "later", "soon"
]);

const CONTRACTIONS = [
  [/\bi'm\b/g, "i am"],
  [/\bim\b/g, "i am"],
  [/\bdon't\b/g, "do not"],
  [/\bdont\b/g, "do not"],
  [/\bdoesn't\b/g, "does not"],
  [/\bdoesnt\b/g, "does not"],
  [/\bdidn't\b/g, "did not"],
  [/\bdidnt\b/g, "did not"],
  [/\bcan't\b/g, "cannot"],
  [/\bcant\b/g, "cannot"],
  [/\bwon't\b/g, "will not"],
  [/\bwont\b/g, "will not"],
  [/\bisn't\b/g, "is not"],
  [/\bisnt\b/g, "is not"],
  [/\baren't\b/g, "are not"],
  [/\barent\b/g, "are not"],
  [/\bwasn't\b/g, "was not"],
  [/\bwasnt\b/g, "was not"],
  [/\bweren't\b/g, "were not"],
  [/\bwerent\b/g, "were not"],
  [/\bhaven't\b/g, "have not"],
  [/\bhavent\b/g, "have not"],
  [/\bhasn't\b/g, "has not"],
  [/\bhasnt\b/g, "has not"],
  [/\bhadn't\b/g, "had not"],
  [/\bhadnt\b/g, "had not"],
  [/\bcouldn't\b/g, "could not"],
  [/\bcouldnt\b/g, "could not"],
  [/\bwouldn't\b/g, "would not"],
  [/\bwouldnt\b/g, "would not"],
  [/\bshouldn't\b/g, "should not"],
  [/\bshouldnt\b/g, "should not"],
  [/\bit's\b/g, "it is"],
  [/\bthat's\b/g, "that is"],
  [/\bthats\b/g, "that is"],
  [/\bthere's\b/g, "there is"],
  [/\btheres\b/g, "there is"],
  [/\bhe's\b/g, "he is"],
  [/\bhes\b/g, "he is"],
  [/\bshe's\b/g, "she is"],
  [/\bshes\b/g, "she is"],
  [/\bwe're\b/g, "we are"],
  [/\bthey're\b/g, "they are"],
  [/\btheyre\b/g, "they are"],
  [/\byou're\b/g, "you are"],
  [/\byoure\b/g, "you are"],
  [/\bi've\b/g, "i have"],
  [/\bive\b/g, "i have"],
  [/\bi'll\b/g, "i will"],
  [/\bi'd\b/g, "i would"],
  [/\blet's\b/g, "let us"],
  [/\blets\b/g, "let us"]
];

// Lexical synonyms common in KO->EN translation (e.g., 밥 -> rice/meal)
const SYNONYM_CANON = new Map([
  ["rice", "meal"],
  ["meal", "meal"]
]);

export function countHangulChars(text) {
  const matches = String(text || "").normalize("NFC").match(/[\uAC00-\uD7A3]/g);
  return matches ? matches.length : 0;
}

export function normalizeHangul(text) {
  return String(text || "")
    .normalize("NFC")
    .replace(/[\s.?!,~。！？、·"'\u2018\u2019\u201c\u201d]/g, "");
}

export function gradeEnToKo(input, itemOrExpected, opts = {}) {
  const hintsUsed = Boolean(opts.hintsUsed);
  const typed = normalizeHangul(input);
  if (!typed) {
    return { ok: false, matchedVariant: null, reason: "empty_input", hintsUsed };
  }
  const variants = typeof itemOrExpected === "string"
    ? [itemOrExpected]
    : [itemOrExpected?.ko, ...(itemOrExpected?.koVariants || [])].filter(Boolean);

  for (const variant of variants) {
    if (typed === normalizeHangul(variant)) {
      return { ok: true, matchedVariant: variant, reason: "exact_nfc_match", hintsUsed };
    }
  }
  return { ok: false, matchedVariant: null, reason: "mismatch", hintsUsed };
}

function foldFullWidthAscii(text) {
  return String(text || "")
    .replace(/\u3000/g, " ")
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
}

function foldAllowedDiacritics(text, allowAllDiacritics) {
  // Split on whitespace/punctuation while preserving apostrophes inside words
  return text.replace(/[\p{L}'’]+/gu, (word) => {
    const stripped = word.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (stripped === word) return word;
    if (allowAllDiacritics || ENGLISH_DIACRITIC_LOANWORDS.has(stripped.toLowerCase())) {
      return stripped;
    }
    return word;
  });
}

export function normalizeEnglishText(text, opts = {}) {
  const allowAllDiacritics = Boolean(opts.allowAllDiacritics);
  let s = foldFullWidthAscii(text)
    .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
    .normalize("NFC")
    .toLowerCase();

  s = foldAllowedDiacritics(s, allowAllDiacritics);

  for (const [pattern, replacement] of CONTRACTIONS) {
    s = s.replace(pattern, replacement);
  }
  if (opts.expandBareIts) {
    s = s.replace(/\bits\b/g, "it is");
  }

  // Strip punctuation (keep letters including un-folded accented letters so invalid accents fail!)
  s = s.replace(/[^\p{L}0-9\s]/gu, " ").replace(/\s+/g, " ").trim();
  return s;
}

function canonicalizeIdioms(normText) {
  let s = normText;
  // Korean ~주세요 request framing: "please give me X" <-> "X please"
  const giveMatch = s.match(/^please give me (.+)$/);
  if (giveMatch) {
    s = giveMatch[1].trim() + " please";
  }
  // Standard idiomatic equivalents
  s = s.replace(/\bi have a headache\b/g, "my head hurts");
  return s;
}

function canonicalToken(tok) {
  return SYNONYM_CANON.get(tok) || tok;
}

export function extractTokens(text, opts = {}) {
  const norm = normalizeEnglishText(text, opts);
  if (!norm) return [];
  return norm.split(" ").filter(Boolean);
}

export function extractNegations(tokens) {
  return tokens.filter((w) => NEGATION_TOKENS.has(w));
}

function extractCoreTokens(tokens) {
  return tokens
    .filter((w) => !OPTIONAL_STOP_WORDS.has(w))
    .map(canonicalToken);
}

function lcsLength(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) dp[i][j] = dp[i - 1][j - 1] + 1;
      else dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[m][n];
}

function tokenCounts(tokens) {
  const map = new Map();
  for (const t of tokens) map.set(t, (map.get(t) || 0) + 1);
  return map;
}

const FRONTABLE_PHRASE_HEADS = new Set([
  "at", "in", "on", "with", "from", "for", "after", "before", "during", "near",
  "every", "each", "this", "last", "next", "today", "yesterday", "tomorrow", "now"
]);

function isAdverbialFronting(inpTokens, expTokens) {
  // Check if a contiguous trailing adverbial/prepositional phrase in expTokens was fronted intact in inpTokens
  // (or vice versa: fronted in expTokens, trailing in inpTokens).
  function check(fronted, trailing) {
    if (fronted.length !== trailing.length || fronted.length < 3) return false;
    for (let k = 1; k < fronted.length; k++) {
      const prefix = fronted.slice(0, k);
      const rest = fronted.slice(k);
      if (!FRONTABLE_PHRASE_HEADS.has(prefix[0])) continue;
      const tail = trailing.slice(trailing.length - k);
      const head = trailing.slice(0, trailing.length - k);
      if (prefix.every((t, i) => t === tail[i]) && rest.every((t, i) => t === head[i])) {
        return true;
      }
    }
    return false;
  }
  return check(inpTokens, expTokens) || check(expTokens, inpTokens);
}

function isOrderCompatible(inpCore, expCore) {
  // Exact LCS check on non-time-adverb core tokens (allows fronting/trailing time adverbs like "today")
  const inpAnchor = inpCore.filter((w) => !MOVABLE_TIME_ADVERBS.has(w));
  const expAnchor = expCore.filter((w) => !MOVABLE_TIME_ADVERBS.has(w));
  if (!expAnchor.length) return true;
  const lcs = lcsLength(inpAnchor, expAnchor);
  if (expAnchor.length <= 5) {
    return lcs === expAnchor.length;
  }
  return lcs / expAnchor.length >= 0.8;
}

function matchSingleEnglishVariant(rawInput, variant) {
  const variantHasDiacritics = variant.normalize("NFD") !== variant.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const expNormRaw = normalizeEnglishText(variant, { allowAllDiacritics: true });
  if (!expNormRaw) return { ok: false, reason: "empty_expected" };

  const expandBareIts = /\bit is\b/.test(expNormRaw);
  const inpNormRaw = normalizeEnglishText(rawInput, {
    allowAllDiacritics: variantHasDiacritics,
    expandBareIts
  });
  if (!inpNormRaw) return { ok: false, reason: "empty_input" };

  const inpNorm = canonicalizeIdioms(inpNormRaw);
  const expNorm = canonicalizeIdioms(expNormRaw);

  if (inpNorm === expNorm) {
    return { ok: true, reason: "exact_match" };
  }

  const inpTokens = inpNorm.split(" ").filter(Boolean);
  const expTokens = expNorm.split(" ").filter(Boolean);

  // 1. Negation / polarity parity
  const inpNegCount = extractNegations(inpTokens).length;
  const expNegCount = extractNegations(expTokens).length;
  if ((inpNegCount > 0) !== (expNegCount > 0) || (inpNegCount % 2) !== (expNegCount % 2)) {
    return { ok: false, reason: "polarity_mismatch" };
  }

  // 2. Tense auxiliary parity (prevent "I go" vs "I will go", "I am" vs "I was")
  const inpTense = inpTokens.filter((w) => TENSE_AUX_TOKENS.has(w));
  const expTense = expTokens.filter((w) => TENSE_AUX_TOKENS.has(w));
  const inpHasFuture = inpTense.includes("will") || inpTense.includes("would");
  const expHasFuture = expTense.includes("will") || expTense.includes("would");
  if (inpHasFuture !== expHasFuture) {
    return { ok: false, reason: "tense_mismatch" };
  }
  const inpHasPastAux = inpTense.includes("was") || inpTense.includes("were") || inpTense.includes("did") || inpTense.includes("had");
  const expHasPastAux = expTense.includes("was") || expTense.includes("were") || expTense.includes("did") || expTense.includes("had");
  if (inpHasPastAux !== expHasPastAux) {
    return { ok: false, reason: "tense_mismatch" };
  }

  // 3. Core token extraction (preserves pronouns, tense aux, and content words)
  let inpCore = extractCoreTokens(inpTokens);
  const expCore = extractCoreTokens(expTokens);
  if (!expCore.length) {
    return { ok: inpNorm === expNorm, reason: inpNorm === expNorm ? "exact_match" : "mismatch" };
  }
  if (!inpCore.length) {
    return { ok: false, reason: "missing_content_words" };
  }

  // Allow optional "now" on present/progressive sentences when expected has no conflicting time adverb
  const expHasTimeAdverb = expCore.some((w) => MOVABLE_TIME_ADVERBS.has(w));
  if (!expHasTimeAdverb && !expHasPastAux && !expHasFuture) {
    inpCore = inpCore.filter((w) => w !== "now");
  }

  // 4. Multiset repetition guard (rejects "water water water drank drank")
  const inpCounts = tokenCounts(inpCore);
  const expCounts = tokenCounts(expCore);
  for (const [tok, count] of inpCounts.entries()) {
    const allowed = expCounts.get(tok) || 0;
    if (allowed > 0 && count > allowed) {
      return { ok: false, reason: "extra_content_words" };
    }
  }

  // 5. Recall & precision on core tokens
  let recallHits = 0;
  for (const [tok, need] of expCounts.entries()) {
    recallHits += Math.min(need, inpCounts.get(tok) || 0);
  }
  let precisionHits = 0;
  for (const [tok, have] of inpCounts.entries()) {
    precisionHits += Math.min(have, expCounts.get(tok) || 0);
  }

  const recall = recallHits / expCore.length;
  const precision = precisionHits / inpCore.length;

  if (expCore.length <= 5) {
    if (recall < 1) return { ok: false, reason: "missing_content_words" };
    if (precision < 0.8) return { ok: false, reason: "extra_content_words" };
  } else {
    if (recall < 0.8) return { ok: false, reason: "missing_content_words" };
    if (precision < 0.75) return { ok: false, reason: "extra_content_words" };
  }

  // 6. Monotonic word-order check (prevents subject/object flips & scrambled clauses,
  // while allowing intact adverbial/prepositional phrase fronting)
  if (!isOrderCompatible(inpCore, expCore) && !isAdverbialFronting(inpTokens, expTokens)) {
    return { ok: false, reason: "word_order_mismatch" };
  }

  return { ok: true, reason: "content_match" };
}

export function gradeKoToEn(input, itemOrExpected, opts = {}) {
  const hintsUsed = Boolean(opts.hintsUsed);
  const rawInput = String(input || "");
  if (!rawInput.trim()) {
    return { ok: false, matchedVariant: null, reason: "empty_input", hintsUsed };
  }

  // Reject English answers mixed with copied Korean prompt text
  if (HANGUL_RE.test(rawInput)) {
    return { ok: false, matchedVariant: null, reason: "contains_korean", hintsUsed };
  }

  const variants = typeof itemOrExpected === "string"
    ? [itemOrExpected]
    : [itemOrExpected?.en, ...(itemOrExpected?.enVariants || [])].filter(Boolean);

  if (!variants.length) {
    return { ok: false, matchedVariant: null, reason: "no_expected_variants", hintsUsed };
  }

  // Pass 1: exact normalized match across all variants
  for (const variant of variants) {
    const variantHasDiacritics = variant.normalize("NFD") !== variant.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const expNorm = canonicalizeIdioms(normalizeEnglishText(variant, { allowAllDiacritics: true }));
    const expandBareIts = /\bit is\b/.test(expNorm);
    const inpNorm = canonicalizeIdioms(normalizeEnglishText(rawInput, {
      allowAllDiacritics: variantHasDiacritics,
      expandBareIts
    }));
    if (inpNorm && inpNorm === expNorm) {
      return { ok: true, matchedVariant: variant, reason: "exact_match", hintsUsed };
    }
  }

  // Pass 2: structured content + polarity + tense + word-order match
  let lastReason = "mismatch";
  for (const variant of variants) {
    const res = matchSingleEnglishVariant(rawInput, variant);
    if (res.ok) {
      return { ok: true, matchedVariant: variant, reason: res.reason, hintsUsed };
    }
    if (res.reason === "polarity_mismatch") {
      lastReason = "polarity_mismatch";
    } else if (lastReason !== "polarity_mismatch") {
      lastReason = res.reason;
    }
  }

  return { ok: false, matchedVariant: null, reason: lastReason, hintsUsed };
}

export function gradeStoryMcq(questions, answersById, opts = {}) {
  const hintsUsed = Boolean(opts.hintsUsed);
  const firstRead = opts.firstRead !== false;
  const list = Array.isArray(questions) ? questions : [];
  let correct = 0;
  const missedLemmaIds = [];
  const missedStructureIds = [];
  const details = [];

  for (const q of list) {
    const given = answersById ? answersById[q.id] : undefined;
    const ok = given !== undefined && String(given) === String(q.answerId);
    if (ok) {
      correct += 1;
    } else {
      if (q.targetLemmaId && !missedLemmaIds.includes(q.targetLemmaId)) {
        missedLemmaIds.push(q.targetLemmaId);
      }
      if (q.structureId && !missedStructureIds.includes(q.structureId)) {
        missedStructureIds.push(q.structureId);
      }
    }
    details.push({ id: q.id, ok, expected: q.answerId, given: given ?? null });
  }

  const total = list.length;
  const storyComp = total > 0 ? correct / total : 0;
  const gatePassed = !hintsUsed && firstRead && total > 0 && storyComp >= 0.8;

  return {
    correct,
    total,
    storyComp,
    gatePassed,
    hintsUsed,
    firstRead,
    missedLemmaIds,
    missedStructureIds,
    details
  };
}
