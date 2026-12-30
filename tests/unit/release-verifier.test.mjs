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
  computeIastLinesHash,
  computePassageLayerHash,
  computeSourceLinesHash
} from "../../scripts/lib/approval-hash.mjs";
import { loadSiteData } from "../../scripts/lib/content-loader.mjs";
import { verifyReleaseOutput } from "../../scripts/lib/release-verifier.mjs";
import { spawnEleventy } from "../../scripts/lib/run-eleventy.mjs";

const repoRoot = path.resolve(process.cwd());

function makePartlyApprovedChapter9() {
  const ch = {
    chapter: 9,
    slug: "9",
    status: "published",
    coverage: "partial",
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "approved",
      rightsCleared: true,
      reviewedBy: "Verifier Reviewer",
      reviewedAt: "2026-01-20",
      sourceSha256: ""
    },
    originalHeading: { sa: null, iast: null, verified: false },
    summary: "Partly approved chapter 9 verifier test.",
    editorialGaps: [
      { afterVerse: "9.1", beforeVerse: "9.10", note: "Synthetic gap for 9.1 and 9.10 check." }
    ],
    verses: [
      {
        id: "9.1",
        anchor: "v1",
        displayNumber: "9.1",
        kind: "verse",
        lines: [
          {
            id: "9.1a",
            sa: "प्रमाण प्रथम पङ्क्तिः ९.१अ।",
            iast: "APPROVED_IAST_LINE_9_1A",
            pages: [228]
          },
          {
            id: "9.1b",
            sa: "प्रमाण द्वितीय पङ्क्तिः ९.१ब॥",
            iast: "DISALLOWED_RESTRICTED_IAST_9_1B",
            iastReview: { state: "draft", rightsCleared: false },
            pages: [228]
          }
        ]
      },
      {
        id: "9.10",
        anchor: "v10",
        displayNumber: "9.10",
        kind: "verse",
        lines: [
          {
            id: "9.10a",
            sa: "दशम श्लोक पङ्क्तिः ९.१०अ॥",
            iast: "APPROVED_IAST_LINE_9_10A",
            pages: [229]
          }
        ]
      }
    ],
    passages: [
      {
        id: "9-verified-p1",
        from: "9.1a",
        to: "9.1b",
        speaker: "sages",
        translations: [
          {
            lang: "en",
            label: "English translation",
            text: "APPROVED_TRANSLATION_TEXT_UNIQUE_001",
            provenance: "pilot-witness",
            contributor: "Translator A",
            reviewState: "approved",
            rightsCleared: true,
            reviewedBy: "Verifier Reviewer",
            reviewedAt: "2026-01-20",
            approvalSha256: ""
          },
          {
            lang: "hi",
            label: "Draft Hindi",
            text: "WITHHELD_DRAFT_HINDI_UNIQUE_002",
            provenance: "pilot-witness",
            contributor: "Translator B",
            reviewState: "draft",
            rightsCleared: false
          }
        ],
        notes: []
      }
    ]
  };
  ch.passages[0].translations[0].approvalSha256 = computePassageLayerHash(
    ch.passages[0],
    ch.passages[0].translations[0]
  );
  ch.review.sourceSha256 = computeSourceLinesHash(ch);
  ch.iastApproval = {
    state: "approved",
    rightsCleared: true,
    method: "manual",
    contributor: "Translator A",
    provenance: "pilot-witness",
    reviewedBy: "Verifier Reviewer",
    reviewedAt: "2026-01-20",
    iastSha256: computeIastLinesHash(ch)
  };
  return ch;
}

test("verifyReleaseOutput passes clean output and rejects every search, HTML, and sitemap mutation", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-rel-ver-"));
  const chaptersDir = path.join(tmpRoot, "chapters");
  const cleanOut = path.join(tmpRoot, "_site-clean");
  mkdirSync(chaptersDir, { recursive: true });

  try {
    writeFileSync(
      path.join(chaptersDir, "09.json"),
      JSON.stringify(makePartlyApprovedChapter9(), null, 2)
    );

    const env = {
      ...process.env,
      BUILD_MODE: "release",
      RELEASE_CHAPTERS_DIR: chaptersDir,
      SITE_ORIGIN: "https://example.org",
      SITE_PATH_PREFIX: "/pauskara-agama/"
    };

    const buildRes = spawnEleventy([`--output=${cleanOut}`], {
      repoRoot,
      env,
      encoding: "utf8",
      stdio: "pipe"
    });
    assert.equal(buildRes.status, 0, buildRes.stderr);

    const siteData = loadSiteData({ repoRoot, env });

    // 0. Unmodified clean build passes
    verifyReleaseOutput(cleanOut, siteData);

    const runMutationCheck = (label, mutateFn) => {
      const mutatedOut = path.join(tmpRoot, `mut-${label.replace(/[^a-z0-9]/gi, "-")}`);
      cpSync(cleanOut, mutatedOut, { recursive: true });
      mutateFn(mutatedOut);
      assert.throws(
        () => verifyReleaseOutput(mutatedOut, siteData),
        /RELEASE VERIFICATION FAILED/,
        `Expected verifier to reject mutation: ${label}`
      );
    };

    // 1. Emptied search entries
    runMutationCheck("empty-search-entries", (dir) => {
      const p = path.join(dir, "search-index.json");
      const idx = JSON.parse(readFileSync(p, "utf8"));
      idx.entries = [];
      writeFileSync(p, JSON.stringify(idx));
    });

    // 2. Emptied search lines table
    runMutationCheck("empty-search-lines", (dir) => {
      const p = path.join(dir, "search-index.json");
      const idx = JSON.parse(readFileSync(p, "utf8"));
      idx.lines = [];
      writeFileSync(p, JSON.stringify(idx));
    });

    // 3. Duplicate search entry
    runMutationCheck("duplicate-search-entry", (dir) => {
      const p = path.join(dir, "search-index.json");
      const idx = JSON.parse(readFileSync(p, "utf8"));
      idx.entries[idx.entries.length - 1] = idx.entries[0];
      writeFileSync(p, JSON.stringify(idx));
    });

    // 4. Extra unexpected search entry
    runMutationCheck("extra-search-entry", (dir) => {
      const p = path.join(dir, "search-index.json");
      const idx = JSON.parse(readFileSync(p, "utf8"));
      idx.entries.push({ k: "verse", g: "verse-9.99", c: 9, o: 999, t: "X", r: "9.99", u: "/vidyapada/9/#v99", f: [] });
      writeFileSync(p, JSON.stringify(idx));
    });

    // 5. Removed approved IAST from HTML
    runMutationCheck("removed-approved-iast", (dir) => {
      const p = path.join(dir, "vidyapada/9/index.html");
      const html = readFileSync(p, "utf8").replace("APPROVED_IAST_LINE_9_1A", "");
      writeFileSync(p, html);
    });

    // 6. Mutated approved translation in HTML
    runMutationCheck("mutated-translation", (dir) => {
      const p = path.join(dir, "vidyapada/9/index.html");
      const html = readFileSync(p, "utf8").replace(
        "APPROVED_TRANSLATION_TEXT_UNIQUE_001",
        "TAMPERED_TRANSLATION_TEXT"
      );
      writeFileSync(p, html);
    });

    // 7. Mutated Sanskrit line in HTML
    runMutationCheck("mutated-sanskrit", (dir) => {
      const p = path.join(dir, "vidyapada/9/index.html");
      const html = readFileSync(p, "utf8").replace("प्रमाण प्रथम पङ्क्तिः ९.१अ।", "परिवर्तित पङ्क्तिः।");
      writeFileSync(p, html);
    });

    // 8. Extra unexpected passage in HTML
    runMutationCheck("extra-passage", (dir) => {
      const p = path.join(dir, "vidyapada/9/index.html");
      const html = readFileSync(p, "utf8").replace(
        "</div>\n</article>",
        '<div data-passage-id="rogue-passage"></div></div>\n</article>'
      );
      writeFileSync(p, html.includes("rogue-passage") ? html : `${html}<div data-passage-id="rogue-passage"></div>`);
    });

    // 9. Duplicate URL in sitemap.xml
    runMutationCheck("duplicate-sitemap-url", (dir) => {
      const p = path.join(dir, "sitemap.xml");
      const xml = readFileSync(p, "utf8").replace(
        "</urlset>",
        "  <url><loc>https://example.org/pauskara-agama/vidyapada/9/</loc></url>\n</urlset>"
      );
      writeFileSync(p, xml);
    });

    // 10. Missing chapter URL in sitemap.xml
    runMutationCheck("missing-sitemap-url", (dir) => {
      const p = path.join(dir, "sitemap.xml");
      const xml = readFileSync(p, "utf8").replace(
        /<url>\s*<loc>https:\/\/example\.org\/pauskara-agama\/vidyapada\/9\/<\/loc>\s*<\/url>/,
        ""
      );
      writeFileSync(p, xml);
    });
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
