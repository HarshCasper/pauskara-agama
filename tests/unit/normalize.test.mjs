import test from "node:test";
import assert from "node:assert/strict";
import {
  toDevanagariDigits,
  toAsciiDigits,
  foldLatinOnly,
  normalizeSearchKey,
  parseReference,
  parseVerseWithinChapter,
  formatPageRange
} from "../../src/assets/js/text-utils.js";

test("converts between ASCII and Devanagari digits", () => {
  assert.equal(toDevanagariDigits("9.2"), "९.२");
  assert.equal(toAsciiDigits("९.२"), "9.2");
  assert.equal(toAsciiDigits("०९:०२"), "09:02");
});

test("foldLatinOnly strips Latin diacritics while keeping Devanagari marks intact", () => {
  assert.equal(foldLatinOnly("Pramāṇa"), "pramana");
  assert.equal(foldLatinOnly("Pauṣkara Āgama"), "pauskara agama");
  assert.equal(foldLatinOnly("माया"), "माया");
  assert.equal(foldLatinOnly("मय"), "मय");
  assert.notEqual(normalizeSearchKey("माया"), normalizeSearchKey("मय"));
  assert.equal(normalizeSearchKey("माया").includes(normalizeSearchKey("मय")), false);
  assert.equal(normalizeSearchKey("प्रमाणानि").includes(normalizeSearchKey("प्रमाण")), true);
});

test("parseReference handles verses, exact line suffixes, and chapters", () => {
  for (const input of ["9.2", "09:02", "९.२", "9 2", "9-2", "Chapter 9.2"]) {
    const parsed = parseReference(input);
    assert.equal(parsed?.kind, "verse", `failed on ${input}`);
    assert.equal(parsed?.chapter, 9);
    assert.equal(parsed?.verse, 2);
    assert.equal(parsed?.canonicalId, "9.2");
    assert.equal(parsed?.anchor, "v2");
  }

  const lineRef = parseReference("9.3b");
  assert.equal(lineRef?.kind, "line");
  assert.equal(lineRef?.lineId, "9.3b");
  assert.equal(lineRef?.verseId, "9.3");
  assert.equal(lineRef?.anchor, "v3b");
  assert.equal(lineRef?.verseAnchor, "v3");

  const missingSuffix = parseReference("9.3z");
  assert.equal(missingSuffix?.kind, "line");
  assert.equal(missingSuffix?.lineId, "9.3z");

  assert.deepEqual(parseReference("9"), { kind: "chapter", chapter: 9 });
  assert.deepEqual(parseReference("९"), { kind: "chapter", chapter: 9 });
  assert.equal(parseReference("pramana"), null);
  assert.equal(parseReference(""), null);
});

test("parseVerseWithinChapter keeps plain chapter numbers and supports vN and vNb", () => {
  assert.deepEqual(parseVerseWithinChapter("10", 9), { kind: "chapter", chapter: 10 });

  const explicitVerse = parseVerseWithinChapter("v3", 9);
  assert.equal(explicitVerse?.kind, "verse");
  assert.equal(explicitVerse?.canonicalId, "9.3");
  assert.equal(explicitVerse?.anchor, "v3");

  const explicitLine = parseVerseWithinChapter("v3b", 9);
  assert.equal(explicitLine?.kind, "line");
  assert.equal(explicitLine?.lineId, "9.3b");
  assert.equal(explicitLine?.anchor, "v3b");
});

test("formatPageRange formats single, contiguous, and disjoint pages", () => {
  assert.equal(formatPageRange([228]), "p. 228");
  assert.equal(formatPageRange([228, 229]), "pp. 228–229");
  assert.equal(formatPageRange([228, 230]), "pp. 228, 230");
  assert.equal(formatPageRange([]), "");
});
