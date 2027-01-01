import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadGlossaryForMode, validateGlossaryPayload } from "../../scripts/lib/glossary-loader.mjs";
import { auditPublicRepositoryPayload } from "../../scripts/check-public-repo.mjs";
import { loadSiteData } from "../../scripts/lib/content-loader.mjs";
import { buildSearchIndexPayload } from "../../scripts/lib/search-index.mjs";
import { hydrateSearchIndex, runSearch } from "../../src/assets/js/search-core.js";
import { spawnEleventy } from "../../scripts/lib/run-eleventy.mjs";

const repoRoot = process.cwd();

function makeSyntheticDraftChapter(num, pageStart) {
  return {
    chapter: num,
    slug: String(num),
    status: "draft",
    coverage: "partial",
    testOnly: true,
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "unreviewed",
      rightsCleared: false,
      reviewedBy: null,
      reviewedAt: null,
      sourceSha256: null
    },
    originalHeading: { sa: `${num} परीक्षण पटलः`, iast: null, pages: [pageStart], verified: false },
    colophon: { sa: `परीक्षण पटलः ${num} समाप्तः`, iast: null, pages: [pageStart], verified: false },
    summary: `Synthetic chapter ${num} fixture for ten-chapter regression testing.`,
    editorialGaps: [],
    verses: [
      {
        id: `${num}.1`,
        anchor: "v1",
        displayNumber: `${num}.1`,
        kind: "verse",
        lines: [
          {
            id: `${num}.1a`,
            sa: `परीक्षा पङ्क्तिः ${num}.1a तत्त्वम्।`,
            iast: `parīkṣā paṅktiḥ ${num}.1a tattvam.`,
            pages: [pageStart]
          },
          {
            id: `${num}.1b`,
            sa: `द्वितीया परीक्षा ${num}.1b प्रमाणम्॥`,
            iast: `dvitīyā parīkṣā ${num}.1b pramāṇam.`,
            pages: [pageStart]
          }
        ]
      }
    ],
    passages: [
      {
        id: `${num}-p01`,
        from: `${num}.1a`,
        to: `${num}.1b`,
        speaker: num % 2 === 1 ? "sages" : "siva",
        translations: [
          {
            lang: "en",
            label: "English draft",
            text: `Synthetic English passage for chapter ${num} discussing uniqueTermCh${num}.`,
            provenance: "synthetic-ten-chapter-test",
            contributor: "Test Suite",
            reviewState: "draft",
            rightsCleared: false
          },
          {
            lang: "hi",
            label: "हिन्दी प्रारूप",
            text: `पटल ${num} के लिए कृत्रिम हिन्दी अनुवाद और परीक्षणपद${num}।`,
            provenance: "synthetic-ten-chapter-test",
            contributor: "Test Suite",
            reviewState: "draft",
            rightsCleared: false
          }
        ],
        notes: [
          {
            lang: "en",
            label: "Reading note",
            text: `Synthetic reading note for chapter ${num}.`,
            provenance: "synthetic-ten-chapter-test",
            contributor: "Test Suite",
            reviewState: "draft",
            rightsCleared: false
          }
        ]
      }
    ]
  };
}

test("glossary validator rejects testOnly, draft, and uncleared payloads in release mode", () => {
  const draftPayload = {
    status: "draft",
    testOnly: true,
    rightsCleared: false,
    entries: [{ id: "term-1", sa: "तत्त्व", en: "principle" }]
  };
  const relCheck = validateGlossaryPayload(draftPayload, { enforceReleaseSafety: true });
  assert.equal(relCheck.valid, false);
  assert.ok(relCheck.errors.some((e) => e.includes("testOnly")));
  assert.ok(relCheck.errors.some((e) => e.includes("draft")));
  assert.ok(relCheck.errors.some((e) => e.includes("rightsCleared")));

  const okRelease = validateGlossaryPayload(
    {
      status: "published",
      rightsCleared: true,
      entries: [{ id: "term-1", sa: "तत्त्व", iast: "tattva", en: "principle", hi: "तत्त्व" }]
    },
    { enforceReleaseSafety: true }
  );
  assert.equal(okRelease.valid, true);
});

test("glossary loader isolates preview, editorial, and release modes and filters links to readable chapters", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pa-gloss-"));
  try {
    const draftGlossary = path.join(tmpDir, "draft-glossary.json");
    writeFileSync(
      draftGlossary,
      JSON.stringify({
        status: "draft",
        rightsCleared: false,
        title: "Synthetic Editorial Glossary",
        entries: [
          {
            id: "g-tattva",
            sa: "तत्त्व",
            iast: "tattva",
            en: "principle (synthetic)",
            hi: "तत्त्व",
            chapters: [1, 9],
            references: [
              { chapter: 1, lineId: "1.1a", anchor: "v1a" },
              { chapter: 9, lineId: "9.2a", anchor: "v2a" }
            ]
          }
        ]
      })
    );

    const readableOnly9 = [{ number: 9, urlPath: "/vidyapada/9/" }];
    const ed = loadGlossaryForMode(
      repoRoot,
      "editorial",
      { EDITORIAL_GLOSSARY_PATH: draftGlossary },
      readableOnly9
    );
    assert.equal(ed.available, true);
    assert.deepEqual(ed.entries[0].chapters, [9]);
    assert.equal(ed.entries[0].references.length, 1);
    assert.equal(ed.entries[0].references[0].url, "/vidyapada/9/#v2a");

    // Release mode never loads drafts/glossary.json
    const rel = loadGlossaryForMode(
      repoRoot,
      "release",
      { RELEASE_GLOSSARY_PATH: path.join(tmpDir, "nonexistent.json") },
      readableOnly9
    );
    assert.equal(rel.available, false);
    assert.equal(rel.entries.length, 0);

    // Pre-push payload audit rejects unsafe public content/glossary.json
    const fakeRoot = path.join(tmpDir, "fake-repo");
    mkdirSync(path.join(fakeRoot, "content/chapters"), { recursive: true });
    for (const f of ["edition.json", "chapter-map.json"]) {
      writeFileSync(
        path.join(fakeRoot, "content", f),
        readFileSync(path.join(repoRoot, "content", f))
      );
    }
    writeFileSync(path.join(fakeRoot, "content/glossary.json"), readFileSync(draftGlossary));
    const audit = auditPublicRepositoryPayload({ repoRoot: fakeRoot });
    assert.equal(audit.ok, false);
    assert.ok(audit.errors.some((e) => e.includes("content/glossary.json")));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("synthetic ten-chapter scenario verifies ordering, multilingual search, glossary, and deployment subpath", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pa-ten-ch-"));
  try {
    const draftsDir = path.join(tmpDir, "drafts");
    const emptyRelDir = path.join(tmpDir, "empty-rel");
    const outDir = path.join(tmpDir, "_site-ten");
    mkdirSync(draftsDir, { recursive: true });
    mkdirSync(emptyRelDir, { recursive: true });

    const chapterMap = JSON.parse(readFileSync(path.join(repoRoot, "content/chapter-map.json"), "utf8"));
    for (const meta of chapterMap.chapters) {
      const padded = String(meta.number).padStart(2, "0");
      writeFileSync(
        path.join(draftsDir, `${padded}.json`),
        JSON.stringify(makeSyntheticDraftChapter(meta.number, meta.pdfStart), null, 2)
      );
    }

    const glossPath = path.join(tmpDir, "glossary.json");
    writeFileSync(
      glossPath,
      JSON.stringify({
        status: "draft",
        testOnly: true,
        rightsCleared: false,
        title: "Synthetic Ten-Chapter Glossary",
        entries: [
          {
            id: "syn-tattva",
            sa: "तत्त्व",
            iast: "tattva",
            en: "synthetic cosmic principle",
            hi: "कृत्रिम तत्त्व",
            chapters: [1, 5, 10],
            references: [
              { chapter: 1, lineId: "1.1a", anchor: "v1a" },
              { chapter: 5, lineId: "5.1a", anchor: "v1a" },
              { chapter: 10, lineId: "10.1a", anchor: "v1a" }
            ]
          }
        ]
      })
    );

    const env = {
      ...process.env,
      BUILD_MODE: "editorial",
      EDITORIAL_CHAPTERS_DIR: draftsDir,
      EDITORIAL_GLOSSARY_PATH: glossPath,
      RELEASE_CHAPTERS_DIR: emptyRelDir,
      SITE_ORIGIN: "https://example.org",
      SITE_PATH_PREFIX: "/pauskara-agama/"
    };

    const site = loadSiteData({ repoRoot, env });
    assert.deepEqual(
      site.readableChapters.map((c) => c.number),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    );
    assert.equal(site.totalVerseCount, 10);
    assert.equal(site.totalLineCount, 20);
    assert.equal(site.glossary.entries.length, 1);
    assert.deepEqual(site.glossary.chaptersRepresented, [1, 5, 10]);

    const searchPayload = buildSearchIndexPayload(site);
    const hydrated = hydrateSearchIndex(searchPayload);
    const hit7 = runSearch("uniqueTermCh7", hydrated);
    assert.ok(hit7.results.some((r) => r.chapter === 7));
    const hitHi = runSearch("परीक्षणपद10", hydrated);
    assert.ok(hitHi.results.some((r) => r.chapter === 10));
    const hitRef = runSearch("4.1b", hydrated);
    assert.equal(hitRef.results[0].url, "/vidyapada/4/#v1b");

    const build = spawnEleventy([`--output=${outDir}`], {
      repoRoot,
      env,
      encoding: "utf8",
      stdio: "pipe"
    });
    assert.equal(build.status, 0, `Eleventy ten-chapter build failed:\n${build.stderr}`);

    for (let ch = 1; ch <= 10; ch += 1) {
      assert.ok(existsSync(path.join(outDir, `vidyapada/${ch}/index.html`)), `Missing ch ${ch}`);
    }
    const homeHtml = readFileSync(path.join(outDir, "index.html"), "utf8");
    assert.ok(homeHtml.includes("10 of 10 chapters"));
    assert.ok(homeHtml.includes('href="/pauskara-agama/glossary/"'));
    const glossHtml = readFileSync(path.join(outDir, "glossary/index.html"), "utf8");
    assert.ok(glossHtml.includes('href="/pauskara-agama/vidyapada/10/#v1a"'));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
