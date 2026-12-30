import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { computeIastLinesHash, computeSourceLinesHash } from "../../scripts/lib/approval-hash.mjs";
import { loadSiteData } from "../../scripts/lib/content-loader.mjs";
import { buildSearchIndexPayload } from "../../scripts/lib/search-index.mjs";

const repoRoot = path.resolve(process.cwd());

function createApprovedChapter(chapterNum, pageNum, { approvedIast = true, testOnly = false } = {}) {
  const chapter = {
    chapter: chapterNum,
    slug: String(chapterNum),
    status: "published",
    coverage: "partial",
    testOnly,
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "approved",
      rightsCleared: true,
      reviewedBy: "Reviewer",
      reviewedAt: "2026-01-12",
      sourceSha256: ""
    },
    originalHeading: { sa: null, iast: null, verified: false },
    summary: `Approved chapter ${chapterNum} with "quotes" & ampersand.`,
    editorialGaps: [],
    verses: [
      {
        id: `${chapterNum}.1`,
        anchor: "v1",
        displayNumber: `${chapterNum}.1`,
        kind: "verse",
        lines: [
          {
            id: `${chapterNum}.1a`,
            sa: `प्रकाशित पङ्क्तिः ${chapterNum}.1a।`,
            iast: `UNAPPROVED_OR_APPROVED_IAST_${chapterNum}`,
            pages: [pageNum]
          }
        ]
      }
    ],
    passages: []
  };
  chapter.review.sourceSha256 = computeSourceLinesHash(chapter);
  if (approvedIast) {
    chapter.iastApproval = {
      state: "approved",
      rightsCleared: true,
      method: "manual",
      contributor: "Reviewer",
      provenance: "pilot-check",
      reviewedBy: "Reviewer",
      reviewedAt: "2026-01-12",
      iastSha256: computeIastLinesHash(chapter)
    };
  }
  return chapter;
}

function createDraftChapter(chapterNum, pageNum) {
  return {
    chapter: chapterNum,
    slug: String(chapterNum),
    status: "draft",
    coverage: "partial",
    sourceId: "pauskara-vidya-local-v2",
    review: { state: "unreviewed", rightsCleared: false, reviewedBy: null, reviewedAt: null },
    originalHeading: { sa: null, iast: null, verified: false },
    summary: `Draft chapter ${chapterNum}`,
    editorialGaps: [],
    verses: [
      {
        id: `${chapterNum}.1`,
        anchor: "v1",
        displayNumber: `${chapterNum}.1`,
        kind: "verse",
        lines: [{ id: `${chapterNum}.1a`, sa: null, iast: "DRAFT_IAST_ONLY", pages: [pageNum] }]
      }
    ],
    passages: []
  };
}

test("hermetic empty and draft-only directories abort release cleanly regardless of content/chapters/", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pa-empty-"));
  try {
    assert.throws(
      () => loadSiteData({ repoRoot, env: { BUILD_MODE: "release", RELEASE_CHAPTERS_DIR: tmpDir } }),
      /Release build aborted/
    );

    writeFileSync(path.join(tmpDir, "09.json"), JSON.stringify(createDraftChapter(9, 228)));
    assert.throws(
      () => loadSiteData({ repoRoot, env: { BUILD_MODE: "release", RELEASE_CHAPTERS_DIR: tmpDir } }),
      /Release build aborted/
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("rejects testOnly fixture in production release mode unless ALLOW_TEST_FIXTURES=1", () => {
  assert.throws(
    () =>
      loadSiteData({
        repoRoot,
        env: {
          BUILD_MODE: "release",
          RELEASE_CHAPTERS_DIR: "fixtures/release-test/chapters"
        }
      }),
    /testOnly/
  );

  const allowed = loadSiteData({
    repoRoot,
    env: {
      BUILD_MODE: "release",
      ALLOW_TEST_FIXTURES: "1",
      RELEASE_CHAPTERS_DIR: "fixtures/release-test/chapters",
      SITE_ORIGIN: "https://example.org",
      SITE_PATH_PREFIX: "/pauskara-agama/"
    }
  });
  assert.equal(allowed.readableChapters.length, 1);
  assert.equal(
    allowed.readableChapters[0].canonicalUrl,
    "https://example.org/pauskara-agama/vidyapada/9/"
  );
});

test("handles single-approved, multi-approved with draft exclusion, and private editorial mode", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-matrix-"));
  const canonicalDir = path.join(tmpRoot, "canonical");
  const draftsDir = path.join(tmpRoot, "drafts");
  mkdirSync(canonicalDir, { recursive: true });
  mkdirSync(draftsDir, { recursive: true });

  try {
    // 1. Single approved chapter (without approved IAST)
    writeFileSync(
      path.join(canonicalDir, "09.json"),
      JSON.stringify(createApprovedChapter(9, 228, { approvedIast: false }))
    );
    const single = loadSiteData({
      repoRoot,
      env: { BUILD_MODE: "release", RELEASE_CHAPTERS_DIR: canonicalDir }
    });
    assert.equal(single.readableChapters.length, 1);
    assert.equal(single.readableChapters[0].capabilities.hasIast, false);
    const singleSearch = JSON.stringify(buildSearchIndexPayload(single));
    assert.equal(singleSearch.includes("UNAPPROVED_OR_APPROVED_IAST_9"), false);

    // 2. Multiple approved chapters + draft chapter 8
    writeFileSync(
      path.join(canonicalDir, "10.json"),
      JSON.stringify(createApprovedChapter(10, 245, { approvedIast: true }))
    );
    writeFileSync(path.join(canonicalDir, "08.json"), JSON.stringify(createDraftChapter(8, 200)));

    const multi = loadSiteData({
      repoRoot,
      env: { BUILD_MODE: "release", RELEASE_CHAPTERS_DIR: canonicalDir }
    });
    assert.deepEqual(
      multi.readableChapters.map((c) => c.number),
      [9, 10]
    );
    assert.equal(multi.readableChapters[0].nextChapter?.number, 10);
    assert.equal(multi.readableChapters[1].prevChapter?.number, 9);
    const multiSearch = JSON.stringify(buildSearchIndexPayload(multi));
    assert.equal(multiSearch.includes("DRAFT_IAST_ONLY"), false);

    // 3. Private editorial mode renders draft chapter 8 AND draft overlay for chapter 9 without sitemap
    writeFileSync(path.join(draftsDir, "09.json"), JSON.stringify(createDraftChapter(9, 228)));
    const editorial = loadSiteData({
      repoRoot,
      env: {
        BUILD_MODE: "editorial",
        RELEASE_CHAPTERS_DIR: canonicalDir,
        EDITORIAL_CHAPTERS_DIR: draftsDir
      }
    });
    assert.equal(editorial.isEditorial, true);
    assert.equal(editorial.noindexSite, true);
    assert.deepEqual(editorial.sitemapUrls, []);
    assert.deepEqual(
      editorial.readableChapters.map((c) => c.number),
      [8, 9, 10]
    );
    assert.equal(editorial.readableChapters.find((c) => c.number === 9).fromDraftOverlay, true);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
