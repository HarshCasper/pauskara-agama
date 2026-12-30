import test from "node:test";
import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  computePassageLayerHash,
  computeSourceLinesHash,
  evaluatePassageLayerDecision
} from "../../scripts/lib/approval-hash.mjs";
import { loadSiteData } from "../../scripts/lib/content-loader.mjs";
import { verifyReleaseOutput } from "../../scripts/lib/release-verifier.mjs";
import { buildSearchIndexPayload } from "../../scripts/lib/search-index.mjs";
import { spawnEleventy } from "../../scripts/lib/run-eleventy.mjs";
import { validateChapter } from "../../scripts/lib/validator.mjs";
import { hydrateSearchIndex, runSearch } from "../../src/assets/js/search-core.js";

const repoRoot = path.resolve(process.cwd());
const edition = JSON.parse(readFileSync(path.join(repoRoot, "content/edition.json"), "utf8"));
const chapterMap = JSON.parse(readFileSync(path.join(repoRoot, "content/chapter-map.json"), "utf8"));

function makeChapterWithHeadingAndColophon({
  chapterNum = 8,
  headingVerified = true,
  colophonVerified = true,
  headingSa = "८ परीक्षा पटलः",
  colophonSa = "परीक्षा पटलः समाप्तः",
  headingPages = [197],
  colophonPages = [227],
  sections = null
} = {}) {
  const ch = {
    chapter: chapterNum,
    slug: String(chapterNum),
    status: "published",
    coverage: "partial",
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "approved",
      rightsCleared: true,
      reviewedBy: "Phase 20 Reviewer",
      reviewedAt: "2026-12-30",
      sourceSha256: ""
    },
    originalHeading: {
      sa: headingSa,
      iast: null,
      pages: headingPages,
      verified: headingVerified
    },
    colophon: {
      sa: colophonSa,
      iast: null,
      pages: colophonPages,
      verified: colophonVerified
    },
    summary: "Heading, colophon, and subsection safeguard verification.",
    editorialGaps: [],
    verses: [
      {
        id: `${chapterNum}.1`,
        anchor: "v1",
        displayNumber: `${chapterNum}.1`,
        kind: "verse",
        lines: [
          { id: `${chapterNum}.1a`, sa: "प्रथमा पङ्क्तिः।", iast: null, pages: [headingPages[0]] },
          { id: `${chapterNum}.1b`, sa: "द्वितीया पङ्क्तिः॥", iast: null, pages: [colophonPages[0]] }
        ]
      }
    ],
    passages: [
      {
        id: `${chapterNum}-p1`,
        from: `${chapterNum}.1a`,
        to: `${chapterNum}.1b`,
        speaker: "siva",
        ...(sections ? { sections } : {}),
        translations: [
          {
            lang: "en",
            label: "English translation",
            text: "First paragraph.\n\nSecond paragraph.",
            provenance: "phase20-unit-test",
            contributor: "Reviewer",
            reviewState: "approved",
            rightsCleared: true,
            reviewedBy: "Phase 20 Reviewer",
            reviewedAt: "2026-12-30",
            approvalSha256: ""
          },
          {
            lang: "hi",
            label: "हिन्दी अनुवाद",
            text: "प्रथम अनुच्छेद।\n\nद्वितीय अनुच्छेद।",
            provenance: "phase20-unit-test",
            contributor: "Reviewer",
            reviewState: "approved",
            rightsCleared: true,
            reviewedBy: "Phase 20 Reviewer",
            reviewedAt: "2026-12-30",
            approvalSha256: ""
          }
        ],
        notes: [
          {
            lang: "en",
            label: "Editorial note (English)",
            text: "Approved English reading note.",
            provenance: "phase20-unit-test",
            contributor: "Reviewer",
            reviewState: "approved",
            rightsCleared: true,
            reviewedBy: "Phase 20 Reviewer",
            reviewedAt: "2026-12-30",
            approvalSha256: ""
          },
          {
            lang: "hi",
            label: "संपादकीय टिप्पणी (हिन्दी)",
            text: "स्वीकृत हिन्दी संपादकीय टिप्पणी।",
            provenance: "phase20-unit-test",
            contributor: "Reviewer",
            reviewState: "approved",
            rightsCleared: true,
            reviewedBy: "Phase 20 Reviewer",
            reviewedAt: "2026-12-30",
            approvalSha256: ""
          }
        ]
      }
    ]
  };
  for (const t of ch.passages[0].translations) {
    t.approvalSha256 = computePassageLayerHash(ch.passages[0], t);
  }
  for (const n of ch.passages[0].notes) {
    n.approvalSha256 = computePassageLayerHash(ch.passages[0], n);
  }
  ch.review.sourceSha256 = computeSourceLinesHash(ch);
  return ch;
}

test("editing verified originalHeading or colophon text or pages invalidates sourceSha256", () => {
  const base = makeChapterWithHeadingAndColophon();
  const baseHash = base.review.sourceSha256;

  assert.deepEqual(validateChapter(base, edition, chapterMap, { enforceProductionNoTestOnly: true }).errors, []);

  const editedHeading = structuredClone(base);
  editedHeading.originalHeading.sa = "८ परिवर्तित पटलः";
  assert.notEqual(computeSourceLinesHash(editedHeading), baseHash);
  const headingErrors = validateChapter(editedHeading, edition, chapterMap, { enforceProductionNoTestOnly: true }).errors;
  assert.ok(headingErrors.some((e) => e.includes("changed since approval")));

  const editedHeadingPage = structuredClone(base);
  editedHeadingPage.originalHeading.pages = [198];
  assert.notEqual(computeSourceLinesHash(editedHeadingPage), baseHash);

  const editedColophon = structuredClone(base);
  editedColophon.colophon.sa = "परिवर्तित समाप्तिः";
  assert.notEqual(computeSourceLinesHash(editedColophon), baseHash);
  const colophonErrors = validateChapter(editedColophon, edition, chapterMap, { enforceProductionNoTestOnly: true }).errors;
  assert.ok(colophonErrors.some((e) => e.includes("changed since approval")));

  const editedColophonPage = structuredClone(base);
  editedColophonPage.colophon.pages = [226];
  assert.notEqual(computeSourceLinesHash(editedColophonPage), baseHash);
});

test("validator accepts valid passage.sections and rejects out-of-range subsection bounds", () => {
  const valid = makeChapterWithHeadingAndColophon({
    sections: [
      { id: "8-p1__1", from: "8.1a", to: "8.1a" },
      { id: "8-p1__2", from: "8.1b", to: "8.1b" }
    ]
  });
  assert.deepEqual(validateChapter(valid, edition, chapterMap, { enforceProductionNoTestOnly: true }).errors, []);

  const reversed = makeChapterWithHeadingAndColophon({
    sections: [{ id: "8-p1__bad", from: "8.1b", to: "8.1a" }]
  });
  const revErrors = validateChapter(reversed, edition, chapterMap, { enforceProductionNoTestOnly: true }).errors;
  assert.ok(revErrors.some((e) => e.includes("invalid subsection line range")));

  const unknownLine = makeChapterWithHeadingAndColophon({
    sections: [{ id: "8-p1__bad2", from: "8.1a", to: "8.9a" }]
  });
  const unkErrors = validateChapter(unknownLine, edition, chapterMap, { enforceProductionNoTestOnly: true }).errors;
  assert.ok(unkErrors.some((e) => e.includes("invalid subsection line range")));
});

test("release build withholds unverified heading and colophon and renders dynamic non-Chapter-9 pages when verified", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-p20-hc-"));
  const chaptersDir = path.join(tmpRoot, "chapters");
  const outUnverified = path.join(tmpRoot, "_site-unverified");
  const outVerified = path.join(tmpRoot, "_site-verified");
  mkdirSync(chaptersDir, { recursive: true });

  try {
    // 1. Unverified heading and colophon must never appear in release HTML or search-index.json
    const unverifiedCh = makeChapterWithHeadingAndColophon({
      chapterNum: 8,
      headingVerified: false,
      colophonVerified: false,
      headingSa: "UNVERIFIED_HEADING_SENTINEL",
      colophonSa: "UNVERIFIED_COLOPHON_SENTINEL"
    });
    writeFileSync(path.join(chaptersDir, "08.json"), JSON.stringify(unverifiedCh, null, 2));
    const env = {
      ...process.env,
      BUILD_MODE: "release",
      RELEASE_CHAPTERS_DIR: chaptersDir,
      SITE_ORIGIN: "https://example.org",
      SITE_PATH_PREFIX: "/"
    };
    const res1 = spawnEleventy([`--output=${outUnverified}`], {
      repoRoot,
      env,
      encoding: "utf8",
      stdio: "pipe"
    });
    assert.equal(res1.status, 0, res1.stderr);
    const siteData1 = loadSiteData({ repoRoot, env });
    verifyReleaseOutput(outUnverified, siteData1);

    const html1 = readFileSync(path.join(outUnverified, "vidyapada/8/index.html"), "utf8");
    const idx1 = readFileSync(path.join(outUnverified, "search-index.json"), "utf8");
    assert.ok(!html1.includes("UNVERIFIED_HEADING_SENTINEL"), "unverified heading leaked into HTML");
    assert.ok(!html1.includes("UNVERIFIED_COLOPHON_SENTINEL"), "unverified colophon leaked into HTML");
    assert.ok(!idx1.includes("UNVERIFIED_HEADING_SENTINEL"), "unverified heading leaked into search index");
    assert.ok(!idx1.includes("UNVERIFIED_COLOPHON_SENTINEL"), "unverified colophon leaked into search index");

    // Mutating output to inject leaked colophon must fail verifyReleaseOutput
    const leakedOut = path.join(tmpRoot, "_site-leaked");
    cpSync(outUnverified, leakedOut, { recursive: true });
    const leakedHtmlPath = path.join(leakedOut, "vidyapada/8/index.html");
    writeFileSync(
      leakedHtmlPath,
      readFileSync(leakedHtmlPath, "utf8").replace("</body>", "<p>UNVERIFIED_COLOPHON_SENTINEL</p></body>")
    );
    assert.throws(
      () => verifyReleaseOutput(leakedOut, siteData1),
      /leaked unverified colophon/
    );

    // 2. Verified heading and colophon render with dynamic chapter metadata pages (196 & 227, not 244)
    const verifiedCh = makeChapterWithHeadingAndColophon({
      chapterNum: 8,
      headingVerified: true,
      colophonVerified: true,
      headingPages: [197],
      colophonPages: [227],
      sections: [
        { id: "8-p1__1", from: "8.1a", to: "8.1a" },
        { id: "8-p1__2", from: "8.1b", to: "8.1b" }
      ]
    });
    writeFileSync(path.join(chaptersDir, "08.json"), JSON.stringify(verifiedCh, null, 2));
    const res2 = spawnEleventy([`--output=${outVerified}`], {
      repoRoot,
      env,
      encoding: "utf8",
      stdio: "pipe"
    });
    assert.equal(res2.status, 0, res2.stderr);
    const siteData2 = loadSiteData({ repoRoot, env });
    verifyReleaseOutput(outVerified, siteData2);

    const html2 = readFileSync(path.join(outVerified, "vidyapada/8/index.html"), "utf8");
    assert.ok(html2.includes("८ परीक्षा पटलः"));
    assert.ok(html2.includes("PDF p. 197"));
    assert.ok(html2.includes("परीक्षा पटलः समाप्तः"));
    assert.ok(html2.includes("PDF p. 227"));
    assert.ok(!html2.includes("PDF p. 244"), "hard-coded Chapter 9 page 244 must not appear on Chapter 8");
    assert.ok(html2.includes('class="reading-note layer-note-en"'));
    assert.ok(html2.includes('class="reading-note layer-note-hi"'));
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

function makeFourLineSectionChapter({ sections, enText, hiText, enSectionIds } = {}) {
  const ch = {
    chapter: 8,
    slug: "8",
    status: "published",
    coverage: "partial",
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "approved",
      rightsCleared: true,
      reviewedBy: "Subsection Reviewer",
      reviewedAt: "2026-12-30",
      sourceSha256: ""
    },
    originalHeading: { sa: "८ परीक्षा पटलः", iast: null, pages: [197], verified: true },
    colophon: { sa: "परीक्षा पटलः समाप्तः", iast: null, pages: [227], verified: true },
    summary: "Four-line subsection integrity fixture.",
    editorialGaps: [],
    verses: [
      {
        id: "8.1",
        anchor: "v1",
        displayNumber: "8.1",
        kind: "verse",
        lines: [
          { id: "8.1a", sa: "पङ्क्तिः एका।", iast: null, pages: [197] },
          { id: "8.1b", sa: "पङ्क्तिः द्वे॥", iast: null, pages: [197] }
        ]
      },
      {
        id: "8.2",
        anchor: "v2",
        displayNumber: "8.2",
        kind: "verse",
        lines: [
          { id: "8.2a", sa: "पङ्क्तिः तिस्रः।", iast: null, pages: [198] },
          { id: "8.2b", sa: "पङ्क्तिः चतस्रः॥", iast: null, pages: [198] }
        ]
      }
    ],
    passages: [
      {
        id: "8-p1",
        from: "8.1a",
        to: "8.2b",
        speaker: "siva",
        ...(sections !== undefined ? { sections } : {}),
        translations: [
          {
            lang: "en",
            label: "English translation",
            text: enText ?? "Section one prose about perception.\n\nSection two prose about the kitchen and hare.",
            ...(enSectionIds !== undefined ? { sectionIds: enSectionIds } : {}),
            provenance: "phase20-1-unit-test",
            contributor: "Reviewer",
            reviewState: "approved",
            rightsCleared: true,
            reviewedBy: "Subsection Reviewer",
            reviewedAt: "2026-12-30",
            approvalSha256: ""
          },
          {
            lang: "hi",
            label: "हिन्दी अनुवाद",
            text: hiText ?? "प्रथम अनुभाग प्रत्यक्ष पर।\n\nद्वितीय अनुभाग रसोई और खरगोश पर।",
            provenance: "phase20-1-unit-test",
            contributor: "Reviewer",
            reviewState: "approved",
            rightsCleared: true,
            reviewedBy: "Subsection Reviewer",
            reviewedAt: "2026-12-30",
            approvalSha256: ""
          }
        ],
        notes: []
      }
    ]
  };
  for (const tr of ch.passages[0].translations) {
    tr.approvalSha256 = computePassageLayerHash(ch.passages[0], tr);
  }
  ch.review.sourceSha256 = computeSourceLinesHash(ch);
  return ch;
}

test("subsection validation rejects overlaps, gaps, reversed order, duplicate IDs, out-of-range bounds, shifted boundaries, and bad paragraph mappings", () => {
  // Valid full reconstruction passes
  const valid = makeFourLineSectionChapter({
    sections: [
      { id: "8-p1__1", from: "8.1a", to: "8.1b", paragraphIndex: 0 },
      { id: "8-p1__2", from: "8.2a", to: "8.2b", paragraphIndex: 1 }
    ]
  });
  assert.deepEqual(validateChapter(valid, edition, chapterMap, { enforceProductionNoTestOnly: true }).errors, []);

  // 1. Overlapping subsection range (reproduces independent section-check.mjs defect)
  const overlapping = makeFourLineSectionChapter({
    sections: [
      { id: "8-p1__1", from: "8.1a", to: "8.1b" },
      { id: "8-p1__2", from: "8.1a", to: "8.2b" }
    ]
  });
  const ovErrors = validateChapter(overlapping, edition, chapterMap).errors;
  assert.ok(ovErrors.some((e) => e.includes("overlapping subsection range")), ovErrors.join("; "));

  // 2. Gap / omitted source line (8.1b omitted)
  const gapped = makeFourLineSectionChapter({
    sections: [
      { id: "8-p1__1", from: "8.1a", to: "8.1a" },
      { id: "8-p1__2", from: "8.2a", to: "8.2b" }
    ]
  });
  const gapErrors = validateChapter(gapped, edition, chapterMap).errors;
  assert.ok(gapErrors.some((e) => e.includes("gap in subsection coverage")), gapErrors.join("; "));

  // 3. Reversed subsection order
  const reversedOrder = makeFourLineSectionChapter({
    sections: [
      { id: "8-p1__2", from: "8.2a", to: "8.2b" },
      { id: "8-p1__1", from: "8.1a", to: "8.1b" }
    ]
  });
  const revOrderErrors = validateChapter(reversedOrder, edition, chapterMap).errors;
  assert.ok(revOrderErrors.some((e) => e.includes("subsection order reversed")), revOrderErrors.join("; "));

  // 4. Duplicate subsection IDs
  const dupIds = makeFourLineSectionChapter({
    sections: [
      { id: "8-p1__dup", from: "8.1a", to: "8.1b" },
      { id: "8-p1__dup", from: "8.2a", to: "8.2b" }
    ]
  });
  const dupErrors = validateChapter(dupIds, edition, chapterMap).errors;
  assert.ok(dupErrors.some((e) => e.includes("duplicate subsection id")), dupErrors.join("; "));

  // 5. Shifted start / end boundaries (missing start or end of parent passage)
  const shiftedStart = makeFourLineSectionChapter({
    sections: [
      { id: "8-p1__1", from: "8.1b", to: "8.1b" },
      { id: "8-p1__2", from: "8.2a", to: "8.2b" }
    ]
  });
  assert.ok(
    validateChapter(shiftedStart, edition, chapterMap).errors.some((e) =>
      e.includes("first subsection must begin at parent passage start")
    )
  );

  const shiftedEnd = makeFourLineSectionChapter({
    sections: [
      { id: "8-p1__1", from: "8.1a", to: "8.1b" },
      { id: "8-p1__2", from: "8.2a", to: "8.2a" }
    ]
  });
  assert.ok(
    validateChapter(shiftedEnd, edition, chapterMap).errors.some((e) =>
      e.includes("final subsection must end at parent passage end")
    )
  );

  // 6. Out-of-range line references (outside passage bounds even when valid in chapter)
  const outOfPassage = makeFourLineSectionChapter({
    sections: [
      { id: "8-p1__1", from: "8.1a", to: "8.2b" }
    ],
    enText: "Single paragraph.",
    hiText: "एक अनुच्छेद।"
  });
  outOfPassage.passages[0].to = "8.2a";
  outOfPassage.review.sourceSha256 = computeSourceLinesHash(outOfPassage);
  assert.ok(
    validateChapter(outOfPassage, edition, chapterMap).errors.some((e) =>
      e.includes("subsection range falls outside passage bounds")
    )
  );

  // 7. Incorrect translation paragraph associations (count mismatch, bad paragraphIndex, wrong sectionIds)
  const badParaCount = makeFourLineSectionChapter({
    sections: [
      { id: "8-p1__1", from: "8.1a", to: "8.1b" },
      { id: "8-p1__2", from: "8.2a", to: "8.2b" }
    ],
    enText: "Only one paragraph when two sections exist."
  });
  assert.ok(
    validateChapter(badParaCount, edition, chapterMap).errors.some((e) =>
      e.includes("paragraph-to-subsection mapping must match")
    )
  );

  const badSectionIds = makeFourLineSectionChapter({
    sections: [
      { id: "8-p1__1", from: "8.1a", to: "8.1b" },
      { id: "8-p1__2", from: "8.2a", to: "8.2b" }
    ],
    enSectionIds: ["8-p1__2", "8-p1__1"]
  });
  assert.ok(
    validateChapter(badSectionIds, edition, chapterMap).errors.some((e) =>
      e.includes("exact ordered 1-to-1 correspondence")
    )
  );

  // 8. Single-line passage without subsections remains valid and backward-compatible
  const singleLine = makeFourLineSectionChapter({
    sections: undefined,
    enText: "Single line passage.",
    hiText: "एक पंक्ति।"
  });
  singleLine.passages[0].to = "8.1a";
  singleLine.passages[0].translations.forEach((tr) => {
    tr.approvalSha256 = computePassageLayerHash(singleLine.passages[0], tr);
  });
  singleLine.review.sourceSha256 = computeSourceLinesHash(singleLine);
  assert.deepEqual(validateChapter(singleLine, edition, chapterMap, { enforceProductionNoTestOnly: true }).errors, []);
});

test("mutating subsection boundaries or paragraph mapping invalidates both sourceSha256 and passage layer approvalSha256", () => {
  const base = makeFourLineSectionChapter({
    sections: [
      { id: "8-p1__1", from: "8.1a", to: "8.1b", paragraphIndex: 0 },
      { id: "8-p1__2", from: "8.2a", to: "8.2b", paragraphIndex: 1 }
    ]
  });
  const origSource = base.review.sourceSha256;
  const origEn = base.passages[0].translations[0].approvalSha256;
  assert.equal(evaluatePassageLayerDecision(base.passages[0], base.passages[0].translations[0]).approved, true);

  // Shifting subsection boundary (still valid coverage: 8.1a | 8.1b..8.2b) must invalidate BOTH hashes!
  const shifted = structuredClone(base);
  shifted.passages[0].sections[0].to = "8.1a";
  shifted.passages[0].sections[1].from = "8.1b";
  assert.notEqual(computeSourceLinesHash(shifted), origSource, "sourceSha256 must change when subsection boundaries shift");
  assert.notEqual(
    computePassageLayerHash(shifted.passages[0], shifted.passages[0].translations[0]),
    origEn,
    "layer approvalSha256 must change when subsection boundaries shift"
  );
  assert.equal(
    evaluatePassageLayerDecision(shifted.passages[0], shifted.passages[0].translations[0]).approved,
    false,
    "shifted subsection must withhold stale approved translation"
  );

  // Swapping paragraphIndex must also invalidate BOTH hashes
  const swapped = structuredClone(base);
  swapped.passages[0].sections[0].paragraphIndex = 1;
  swapped.passages[0].sections[1].paragraphIndex = 0;
  assert.notEqual(computeSourceLinesHash(swapped), origSource);
  assert.notEqual(computePassageLayerHash(swapped.passages[0], swapped.passages[0].translations[0]), origEn);
});

test("subsection-aware search routes kitchen, रसोई, and hare to their exact subsection anchor and preserves exact line lookups", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-p20-1-subsearch-"));
  const chaptersDir = path.join(tmpRoot, "chapters");
  mkdirSync(chaptersDir, { recursive: true });
  try {
    const ch = makeFourLineSectionChapter({
      sections: [
        { id: "8-p1__1", from: "8.1a", to: "8.1b", paragraphIndex: 0 },
        { id: "8-p1__2", from: "8.2a", to: "8.2b", paragraphIndex: 1 }
      ]
    });
    writeFileSync(path.join(chaptersDir, "08.json"), JSON.stringify(ch, null, 2));
    const siteData = loadSiteData({
      repoRoot,
      env: { ...process.env, BUILD_MODE: "release", RELEASE_CHAPTERS_DIR: chaptersDir }
    });
    const idx = hydrateSearchIndex(buildSearchIndexPayload(siteData));

    for (const q of ["kitchen", "रसोई", "hare", "खरगोश"]) {
      const out = runSearch(q, idx);
      assert.ok(out.results.length >= 1, `expected match for ${q}`);
      assert.equal(out.results[0].url, "/vidyapada/8/#v2", `expected ${q} to target subsection 2 (#v2)`);
    }
    const p1 = runSearch("perception", idx);
    assert.equal(p1.results[0].url, "/vidyapada/8/#v1", "section 1 term targets #v1");

    const exactLine = runSearch("8.2b", idx);
    assert.equal(exactLine.results[0].url, "/vidyapada/8/#v2b", "exact line lookup preserved");
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("corrections links include prefilled chapter, verse, page, Sanskrit, language, and revision, with fallback when unconfigured", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-p20-1-corr-"));
  const chaptersDir = path.join(tmpRoot, "chapters");
  const outConfigured = path.join(tmpRoot, "_site-corr-on");
  const outFallback = path.join(tmpRoot, "_site-corr-off");
  mkdirSync(chaptersDir, { recursive: true });
  try {
    const ch = makeFourLineSectionChapter({
      sections: [
        { id: "8-p1__1", from: "8.1a", to: "8.1b", paragraphIndex: 0 },
        { id: "8-p1__2", from: "8.2a", to: "8.2b", paragraphIndex: 1 }
      ]
    });
    writeFileSync(path.join(chaptersDir, "08.json"), JSON.stringify(ch, null, 2));

    const envOn = {
      ...process.env,
      BUILD_MODE: "release",
      RELEASE_CHAPTERS_DIR: chaptersDir,
      SITE_ORIGIN: "https://harshcasper.github.io",
      SITE_PATH_PREFIX: "/pauskara-agama/",
      SITE_CORRECTIONS_URL: "https://github.com/HarshCasper/pauskara-agama/issues/new",
      SITE_REVISION: "abc1234"
    };
    const rOn = spawnEleventy([`--output=${outConfigured}`], { repoRoot, env: envOn, encoding: "utf8", stdio: "pipe" });
    assert.equal(rOn.status, 0, rOn.stderr);
    const htmlOn = readFileSync(path.join(outConfigured, "vidyapada/8/index.html"), "utf8");
    const hrefMatch = htmlOn.match(/href="(https:\/\/github\.com\/HarshCasper\/pauskara-agama\/issues\/new\?[^"]+)"/);
    assert.ok(hrefMatch, "expected prefilled GitHub issue correction link");
    const parsedUrl = new URL(hrefMatch[1].replaceAll("&amp;", "&"));
    assert.match(parsedUrl.searchParams.get("title") || "", /Chapter 8/);
    const body = parsedUrl.searchParams.get("body") || "";
    assert.ok(body.includes("Chapter: 8"), "missing chapter in body");
    assert.ok(body.includes("8.1a"), "missing line range in body");
    assert.ok(body.includes("pauskara-vidya-local-v2"), "missing source ID in body");
    assert.ok(body.includes("pp. 197"), "missing PDF page in body");
    assert.ok(body.includes("पङ्क्तिः एका।"), "missing Sanskrit snippet in body");
    assert.ok(body.includes("en, hi"), "missing translation languages in body");
    assert.ok(body.includes("abc1234"), "missing website revision in body");

    // Fallback when SITE_CORRECTIONS_URL=""
    const envOff = { ...envOn, SITE_CORRECTIONS_URL: "" };
    const rOff = spawnEleventy([`--output=${outFallback}`], { repoRoot, env: envOff, encoding: "utf8", stdio: "pipe" });
    assert.equal(rOff.status, 0, rOff.stderr);
    const htmlOff = readFileSync(path.join(outFallback, "vidyapada/8/index.html"), "utf8");
    assert.ok(htmlOff.includes('class="correction-disclosure"'), "expected fallback citation disclosure when tracker unconfigured");
    assert.ok(!htmlOff.includes('class="correction-link"'), "must not emit external link when tracker unconfigured");
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
