import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  computeIastLinesHash,
  computePassageLayerHash,
  computeSingleLineIastHash,
  computeSourceLinesHash,
  evaluateLineIastDecision
} from "../../scripts/lib/approval-hash.mjs";
import { buildChapterStream } from "../../scripts/lib/render-stream.mjs";
import {
  validateChapter,
  validateChapterFileSet,
  validateChapterMap
} from "../../scripts/lib/validator.mjs";

const repoRoot = process.cwd();
const edition = JSON.parse(readFileSync(path.join(repoRoot, "content/edition.json"), "utf8"));
const chapterMap = JSON.parse(readFileSync(path.join(repoRoot, "content/chapter-map.json"), "utf8"));
const ui = JSON.parse(readFileSync(path.join(repoRoot, "content/ui.en.json"), "utf8"));
const previewCh9 = JSON.parse(
  readFileSync(path.join(repoRoot, "fixtures/preview/chapters/09.json"), "utf8")
);

function makeApprovedChapter9(overrides = {}) {
  const base = {
    chapter: 9,
    slug: "9",
    status: "published",
    coverage: "partial",
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "approved",
      rightsCleared: true,
      reviewedBy: "Editor A",
      reviewedAt: "2026-01-10",
      sourceSha256: ""
    },
    originalHeading: { sa: null, iast: null, verified: false },
    summary: "Reviewed opening lines of chapter 9.",
    editorialGaps: [],
    verses: [
      {
        id: "9.1",
        anchor: "v1",
        displayNumber: "9.1",
        kind: "verse",
        lines: [{ id: "9.1a", sa: "अधुना प्रमाण विचारः।", iast: "adhunā pramāṇa vicāraḥ.", pages: [228] }]
      }
    ],
    passages: [
      {
        id: "9-p-1",
        from: "9.1a",
        to: "9.1a",
        speaker: "sages",
        translations: [
          {
            lang: "en",
            label: "English translation",
            text: "Reviewed synthetic sample for validator check.",
            provenance: "editorial-pilot",
            contributor: "Translator A",
            reviewState: "approved",
            rightsCleared: true,
            reviewedBy: "Editor A",
            reviewedAt: "2026-01-10",
            approvalSha256: ""
          }
        ],
        notes: []
      }
    ],
    ...overrides
  };
  const firstPassage = base.passages?.[0];
  if (firstPassage?.translations?.[0] && !firstPassage.translations[0].approvalSha256) {
    firstPassage.translations[0].approvalSha256 = computePassageLayerHash(
      firstPassage,
      firstPassage.translations[0]
    );
  }
  if (overrides.review?.sourceSha256 === undefined) {
    base.review.sourceSha256 = computeSourceLinesHash(base);
  }
  return base;
}

test("validates canonical chapter-map.json and preview fixture", () => {
  assert.equal(validateChapterMap(chapterMap, edition).valid, true);
  assert.equal(validateChapter(previewCh9, edition, chapterMap).valid, true);
});

test("enforces exact parent verse validation (rejects 9.10a and 9.11a under 9.1; allows under proper parents)", () => {
  for (const wrongLineId of ["9.10a", "9.11a"]) {
    const bad = makeApprovedChapter9();
    bad.verses[0].lines[0].id = wrongLineId;
    bad.passages[0].from = wrongLineId;
    bad.passages[0].to = wrongLineId;
    bad.passages[0].translations[0].approvalSha256 = computePassageLayerHash(
      bad.passages[0],
      bad.passages[0].translations[0]
    );
    bad.review.sourceSha256 = computeSourceLinesHash(bad);
    const res = validateChapter(bad, edition, chapterMap, { fileLabel: "09.json" });
    assert.equal(res.valid, false, `expected rejection of ${wrongLineId} under 9.1`);
    assert.ok(res.errors.some((e) => e.includes(`does not belong to parent verse "9.1"`)));
  }

  // Accept 9.1a under 9.1 and 9.10a under 9.10, plus prose and variant conventions
  const good = makeApprovedChapter9();
  good.editorialGaps.push({ afterVerse: "9.1", beforeVerse: "9.10", note: "Synthetic gap" });
  good.verses.push(
    {
      id: "9.10",
      anchor: "v10",
      displayNumber: "9.10",
      kind: "verse",
      lines: [{ id: "9.10a", sa: "दशम पङ्क्तिः।", iast: null, pages: [228] }]
    },
    {
      id: "9.p1",
      anchor: "p1",
      displayNumber: "9.p1",
      kind: "prose",
      lines: [{ id: "9.p1.1", sa: "गद्य वाक्यम्।", iast: null, pages: [228] }]
    }
  );
  good.review.sourceSha256 = computeSourceLinesHash(good);
  const okRes = validateChapter(good, edition, chapterMap);
  assert.equal(okRes.valid, true, okRes.errors.join("; "));
});

test("respects per-line IAST restrictions over chapter approval and requires complete line-level proof", () => {
  // 1. Chapter approved + one line explicitly restricted -> restricted line stays disallowed
  const mixed = makeApprovedChapter9();
  mixed.verses[0].lines.push({
    id: "9.1b",
    sa: "द्वितीय पङ्क्तिः।",
    iast: "RESTRICTED_LINE_IAST",
    iastReview: { state: "draft", rightsCleared: false },
    pages: [228]
  });
  mixed.review.sourceSha256 = computeSourceLinesHash(mixed);
  mixed.iastApproval = {
    state: "approved",
    rightsCleared: true,
    method: "manual",
    contributor: "Editor A",
    provenance: "editorial-pilot",
    reviewedBy: "Editor A",
    reviewedAt: "2026-01-10",
    iastSha256: computeIastLinesHash(mixed)
  };
  assert.equal(validateChapter(mixed, edition, chapterMap).valid, true);
  assert.equal(evaluateLineIastDecision(mixed, mixed.verses[0].lines[0]).approved, true);
  assert.equal(evaluateLineIastDecision(mixed, mixed.verses[0].lines[1]).approved, false);

  const { stream } = buildChapterStream(mixed, edition, ui, true);
  const renderedLines = stream
    .filter((item) => item.type === "verse-segment")
    .flatMap((seg) => seg.lines);
  assert.equal(renderedLines[0].iast, "adhunā pramāṇa vicāraḥ.");
  assert.equal(renderedLines[1].iast, null);

  // 2. Without chapter approval, bare line { state: "approved", rightsCleared: true } must fail validation and stay disallowed
  const bareLine = makeApprovedChapter9();
  bareLine.verses[0].lines[0].iastReview = { state: "approved", rightsCleared: true };
  const bareRes = validateChapter(bareLine, edition, chapterMap);
  assert.equal(bareRes.valid, false);
  assert.ok(bareRes.errors.some((e) => e.includes("line iastReview requires")));
  assert.equal(evaluateLineIastDecision(bareLine, bareLine.verses[0].lines[0]).approved, false);

  // 3. Full line-level iastReview passes, and editing that line invalidates it immediately
  bareLine.verses[0].lines[0].iastReview = {
    state: "approved",
    rightsCleared: true,
    contributor: "Editor A",
    provenance: "editorial-pilot",
    reviewedBy: "Editor A",
    reviewedAt: "2026-01-10",
    iastSha256: computeSingleLineIastHash("9.1a", bareLine.verses[0].lines[0].iast)
  };
  assert.equal(validateChapter(bareLine, edition, chapterMap).valid, true);
  assert.equal(evaluateLineIastDecision(bareLine, bareLine.verses[0].lines[0]).approved, true);

  bareLine.verses[0].lines[0].iast = "EDITED_WITHOUT_REAPPROVAL";
  assert.equal(validateChapter(bareLine, edition, chapterMap).valid, false);
  assert.equal(evaluateLineIastDecision(bareLine, bareLine.verses[0].lines[0]).approved, false);
});

test("rejects synthetic testOnly layers in production, blocks speaker/range edits, and withholds edited translations while preserving approved Sanskrit", () => {
  // 1. testOnly layer inside a normal chapter rejected in production
  const synthLayer = makeApprovedChapter9();
  synthLayer.passages[0].translations[0].testOnly = true;
  synthLayer.passages[0].translations[0].provenance = "release-pipeline-test";
  const synthRes = validateChapter(synthLayer, edition, chapterMap, {
    enforceProductionNoTestOnly: true
  });
  assert.equal(synthRes.valid, false);
  assert.ok(synthRes.errors.some((e) => e.includes("testOnly layer")));
  assert.ok(synthRes.errors.some((e) => e.includes("test provenance")));

  // 2. Changing speaker (sages -> siva) invalidates chapter sourceSha256 AND layer approval
  const speakerChanged = makeApprovedChapter9();
  speakerChanged.passages[0].speaker = "siva";
  const spRes = validateChapter(speakerChanged, edition, chapterMap);
  assert.equal(spRes.valid, false);
  assert.ok(spRes.errors.some((e) => e.includes("speaker changed since approval")));

  // 3. Editing approved translation text keeps Sanskrit valid/usable while withholding the edited translation
  const editedTrans = makeApprovedChapter9();
  editedTrans.passages[0].translations[0].text = "UNREVIEWED_TRANSLATION_EDIT";
  const editRes = validateChapter(editedTrans, edition, chapterMap);
  assert.equal(editRes.valid, true, "approved Sanskrit remains publishable when only translation text changed");
  assert.ok(editRes.warnings.some((w) => w.includes("withheld until re-reviewed")));

  const { stream } = buildChapterStream(editedTrans, edition, ui, true);
  const seg = stream.find((item) => item.type === "verse-segment");
  assert.equal(seg.lines[0].sa, "अधुना प्रमाण विचारः।");
  const passage = stream.find((item) => item.type === "passage");
  assert.equal(passage.translations.length, 0, "edited translation must be withheld from release stream");
});

test("rejects every defect reproduced in earlier publication checks", () => {
  const blankSa = makeApprovedChapter9();
  blankSa.verses[0].lines[0].sa = null;
  blankSa.review.sourceSha256 = computeSourceLinesHash(blankSa);
  const r1 = validateChapter(blankSa, edition, chapterMap, { fileLabel: "09.json" });
  assert.equal(r1.valid, false);
  assert.ok(r1.errors.some((e) => e.includes("09.json") && e.includes("nonblank Sanskrit")));

  blankSa.verses[0].lines[0].omission = {
    reason: "Line damaged in witness copy",
    reviewedBy: "Editor A",
    reviewedAt: "2026-01-10"
  };
  blankSa.review.sourceSha256 = computeSourceLinesHash(blankSa);
  assert.equal(validateChapter(blankSa, edition, chapterMap).valid, true);

  const wrongPage = makeApprovedChapter9();
  wrongPage.verses[0].lines[0].pages = [1];
  wrongPage.review.sourceSha256 = computeSourceLinesHash(wrongPage);
  assert.equal(validateChapter(wrongPage, edition, chapterMap).valid, false);

  const noReviewer = makeApprovedChapter9();
  noReviewer.review.reviewedBy = null;
  noReviewer.review.reviewedAt = "not-a-date";
  assert.equal(validateChapter(noReviewer, edition, chapterMap).valid, false);

  const completeNoBoundary = makeApprovedChapter9({ coverage: "complete" });
  completeNoBoundary.verses.push({
    id: "9.3",
    anchor: "v3",
    displayNumber: "9.3",
    kind: "verse",
    lines: [{ id: "9.3a", sa: "तृतीय पङ्क्तिः।", iast: null, pages: [228] }]
  });
  completeNoBoundary.review.sourceSha256 = computeSourceLinesHash(completeNoBoundary);
  const rComp = validateChapter(completeNoBoundary, edition, chapterMap);
  assert.equal(rComp.valid, false);
  assert.ok(rComp.errors.some((e) => e.includes("boundaryReview")));
  assert.ok(rComp.errors.some((e) => e.includes("undocumented numbering jump")));
});

test("rejects page exceeding effective second witness pageCount", () => {
  const twoWitnessEdition = structuredClone(edition);
  twoWitnessEdition.sources.push({ id: "short-witness", shortLabel: "Short witness", pageCount: 3 });
  const ch = makeApprovedChapter9();
  ch.verses[0].lines[0].sourceId = "short-witness";
  ch.verses[0].lines[0].pages = [228];
  ch.review.sourceSha256 = computeSourceLinesHash(ch);
  assert.equal(validateChapter(ch, twoWitnessEdition, chapterMap).valid, false);
});

test("detects duplicate chapter files in both file orders, bad filenames, and reserved HTML IDs", () => {
  const ch9 = makeApprovedChapter9();
  const orderA = validateChapterFileSet([
    { filePath: "/tmp/09.json", fileLabel: "content/chapters/09.json", data: ch9 },
    { filePath: "/tmp/09-backup.json", fileLabel: "content/chapters/09-backup.json", data: ch9 }
  ]);
  assert.equal(orderA.valid, false);
  assert.ok(orderA.errors.some((e) => e.includes("09.json") && e.includes("09-backup.json")));

  const orderB = validateChapterFileSet([
    { filePath: "/tmp/00-backup.json", fileLabel: "content/chapters/00-backup.json", data: ch9 },
    { filePath: "/tmp/09.json", fileLabel: "content/chapters/09.json", data: ch9 }
  ]);
  assert.equal(orderB.valid, false);

  const badAnchor = makeApprovedChapter9();
  badAnchor.verses[0].anchor = "display-toggle";
  badAnchor.review.sourceSha256 = computeSourceLinesHash(badAnchor);
  assert.equal(validateChapter(badAnchor, edition, chapterMap).valid, false);
});
