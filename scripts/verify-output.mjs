import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import {
  computeIastLinesHash,
  computePassageLayerHash,
  computeSourceLinesHash
} from "./lib/approval-hash.mjs";
import {
  makeSyntheticFullChapter9Ai,
  makeSyntheticPartialAiChapter
} from "../tests/helpers/synthetic-ai-chapter.mjs";
import { runEditorialBuild } from "./build-editorial.mjs";
import { loadSiteData } from "./lib/content-loader.mjs";
import { verifyReleaseOutput } from "./lib/release-verifier.mjs";
import { spawnEleventy } from "./lib/run-eleventy.mjs";

const repoRoot = process.cwd();
const verifyRoot = path.join(repoRoot, "_site-verify");
const tempWorkRoot = mkdtempSync(path.join(os.tmpdir(), "pa-verify-"));

const BUDGETS_BYTES = {
  cssGzipMax: 20 * 1024,
  readerJsGzipMax: 15 * 1024,
  searchIndexGzipMax: 200 * 1024
};

function assert(condition, message) {
  if (!condition) {
    throw new Error(`VERIFY FAILED: ${message}`);
  }
}

function walkFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

function gzipSize(filePath) {
  return gzipSync(readFileSync(filePath)).length;
}

function runEleventy(outputDir, extraEnv) {
  rmSync(outputDir, { recursive: true, force: true });
  const result = spawnEleventy([`--output=${outputDir}`], {
    repoRoot,
    env: { ...process.env, ...extraEnv },
    encoding: "utf8",
    stdio: "pipe"
  });
  assert(
    result.status === 0,
    `Eleventy build failed for ${outputDir}:\n${result.stdout}\n${result.stderr}`
  );
}

function buildSyntheticApprovedChapter(chapterNumber, pageNum, { includeApprovedIast = true, testOnly = true } = {}) {
  const chapter = {
    chapter: chapterNumber,
    slug: String(chapterNumber),
    status: "published",
    coverage: "partial",
    testOnly,
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "approved",
      rightsCleared: true,
      reviewedBy: "Verification Reviewer",
      reviewedAt: "2026-01-15",
      sourceSha256: ""
    },
    originalHeading: { sa: null, iast: null, verified: false },
    summary: `Chapter ${chapterNumber} summary with "quotes" & ampersand.`,
    editorialGaps: [],
    verses: [
      {
        id: `${chapterNumber}.1`,
        anchor: "v1",
        displayNumber: `${chapterNumber}.1`,
        kind: "verse",
        lines: [
          {
            id: `${chapterNumber}.1a`,
            sa: `प्रकाशित पङ्क्तिः ${chapterNumber}.1a · प्रमाण।`,
            iast: `prakāśita paṅktiḥ ${chapterNumber}.1a · pramāṇa.`,
            pages: [pageNum]
          }
        ]
      }
    ],
    passages: [
      {
        id: `${chapterNumber}-approved-1`,
        from: `${chapterNumber}.1a`,
        to: `${chapterNumber}.1a`,
        speaker: "sages",
        translations: [
          {
            lang: "en",
            label: "English (approved)",
            text: `Approved passage for chapter ${chapterNumber}.`,
            provenance: "verified-witness-check",
            contributor: "Verification Translator",
            reviewState: "approved",
            rightsCleared: true,
            reviewedBy: "Verification Reviewer",
            reviewedAt: "2026-01-15",
            approvalSha256: ""
          },
          {
            lang: "hi",
            label: "Unapproved draft check",
            text: "DRAFT_LEAK_SENTINEL_MUST_NOT_APPEAR",
            provenance: "verified-witness-check",
            contributor: "Verification Translator",
            reviewState: "draft",
            rightsCleared: false
          }
        ],
        notes: [
          {
            lang: "en",
            label: "Reading note",
            text: "UNREVIEWED_NOTE_SENTINEL_MUST_NOT_APPEAR",
            provenance: "verified-witness-check",
            contributor: "Verification Translator",
            reviewState: "draft",
            rightsCleared: false
          }
        ]
      }
    ]
  };
  chapter.passages[0].translations[0].approvalSha256 = computePassageLayerHash(
    chapter.passages[0],
    chapter.passages[0].translations[0]
  );
  chapter.review.sourceSha256 = computeSourceLinesHash(chapter);
  if (includeApprovedIast) {
    chapter.iastApproval = {
      state: "approved",
      rightsCleared: true,
      method: "manual",
      contributor: "Verification Translator",
      provenance: "verified-witness-check",
      reviewedBy: "Verification Reviewer",
      reviewedAt: "2026-01-15",
      iastSha256: computeIastLinesHash(chapter)
    };
  }
  return chapter;
}

function buildSyntheticDraftChapter(chapterNumber, pageNum) {
  return {
    chapter: chapterNumber,
    slug: String(chapterNumber),
    status: "draft",
    coverage: "partial",
    sourceId: "pauskara-vidya-local-v2",
    review: { state: "unreviewed", rightsCleared: false, reviewedBy: null, reviewedAt: null },
    originalHeading: { sa: null, iast: null, verified: false },
    summary: `Private draft for chapter ${chapterNumber}.`,
    editorialGaps: [],
    verses: [
      {
        id: `${chapterNumber}.1`,
        anchor: "v1",
        displayNumber: `${chapterNumber}.1`,
        kind: "verse",
        lines: [
          {
            id: `${chapterNumber}.1a`,
            sa: `अप्रकाशित मसौदा पङ्क्तिः ${chapterNumber}.1a।`,
            iast: "UNAPPROVED_DRAFT_IAST_MARKER",
            pages: [pageNum],
            reviewState: "draft"
          }
        ]
      }
    ],
    passages: []
  };
}

function runReleaseBuildCli(extraEnv) {
  return spawnSync("node", ["scripts/build-release.mjs"], {
    cwd: repoRoot,
    env: { ...process.env, ...extraEnv },
    encoding: "utf8"
  });
}

function checkEmptyAndDraftOnlyReleasesBlocked() {
  const emptyDir = path.join(tempWorkRoot, "empty-chapters");
  mkdirSync(emptyDir, { recursive: true });
  const emptyOut = path.join(verifyRoot, "empty-release");
  const emptyRes = runReleaseBuildCli({
    RELEASE_CHAPTERS_DIR: emptyDir,
    ELEVENTY_OUTPUT: "_site-verify/empty-release"
  });
  assert(emptyRes.status !== 0, "Empty chapter directory release must fail, but exited 0.");
  assert(!existsSync(emptyOut), "Blocked empty release must not create output directory.");
  assert(emptyRes.stderr.includes("Release build aborted"), "Empty release missing helpful message.");

  const draftDir = path.join(tempWorkRoot, "draft-only-chapters");
  mkdirSync(draftDir, { recursive: true });
  writeFileSync(
    path.join(draftDir, "09.json"),
    JSON.stringify(buildSyntheticDraftChapter(9, 228), null, 2)
  );
  const draftRes = runReleaseBuildCli({
    RELEASE_CHAPTERS_DIR: draftDir,
    ELEVENTY_OUTPUT: "_site-verify/draft-only-release"
  });
  assert(draftRes.status !== 0, "Draft-only chapter directory release must fail, but exited 0.");
  assert(
    !existsSync(path.join(verifyRoot, "draft-only-release")),
    "Blocked draft-only release must not create output directory."
  );

  // testOnly fixture rejected in production mode without ALLOW_TEST_FIXTURES=1
  const testOnlyRes = runReleaseBuildCli({
    RELEASE_CHAPTERS_DIR: path.join(repoRoot, "fixtures/release-test/chapters"),
    ELEVENTY_OUTPUT: "_site-verify/test-only-rejected"
  });
  assert(
    testOnlyRes.status !== 0 && testOnlyRes.stderr.includes("testOnly"),
    "Production release build must reject testOnly records unless ALLOW_TEST_FIXTURES=1."
  );
}

function checkBudgets(outDir, label) {
  const cssBytes = gzipSize(path.join(outDir, "assets/css/main.css"));
  const readerJsBytes =
    gzipSize(path.join(outDir, "assets/js/reader.js")) +
    gzipSize(path.join(outDir, "assets/js/text-utils.js"));
  const searchIdxBytes = gzipSize(path.join(outDir, "search-index.json"));

  assert(cssBytes <= BUDGETS_BYTES.cssGzipMax, `${label}: CSS gzipped ${cssBytes}B exceeds 20KB`);
  assert(
    readerJsBytes <= BUDGETS_BYTES.readerJsGzipMax,
    `${label}: initial reader JS gzipped ${readerJsBytes}B exceeds 15KB`
  );
  assert(
    searchIdxBytes <= BUDGETS_BYTES.searchIndexGzipMax,
    `${label}: search-index.json gzipped ${searchIdxBytes}B exceeds 200KB`
  );
}

function checkInternalLinksAndPrefixes(outDir, pathPrefix) {
  const htmlFiles = walkFiles(outDir).filter((file) => file.endsWith(".html"));
  const cleanPrefix = pathPrefix === "/" ? "" : pathPrefix.replace(/\/+$/, "");

  for (const filePath of htmlFiles) {
    const rel = path.relative(outDir, filePath);
    const html = readFileSync(filePath, "utf8");

    if (cleanPrefix) {
      const doubled = `${cleanPrefix}${cleanPrefix}/`;
      assert(!html.includes(doubled), `${rel} contains duplicated base prefix "${doubled}"`);
    }
    assert(!html.includes("index.html#"), `${rel} contains index.html# fragment variant`);

    const attrMatches = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)];
    for (const match of attrMatches) {
      const target = match[1];
      if (
        target.startsWith("http://") ||
        target.startsWith("https://") ||
        target.startsWith("data:") ||
        target.startsWith("#") ||
        target.startsWith("mailto:")
      ) {
        continue;
      }

      const [pathname] = target.split(/[?#]/);
      if (cleanPrefix) {
        assert(
          pathname === cleanPrefix || pathname.startsWith(`${cleanPrefix}/`),
          `${rel}: internal path "${target}" is missing prefix "${cleanPrefix}/"`
        );
      }

      const stripped = cleanPrefix ? pathname.slice(cleanPrefix.length) : pathname;
      const diskPath = stripped.endsWith("/")
        ? path.join(outDir, stripped, "index.html")
        : path.join(outDir, stripped);
      assert(existsSync(diskPath), `${rel}: broken internal target "${target}" -> ${diskPath}`);
    }
  }
}

function verifyMetadataSingleEscaping(chapterHtmlPath, expectedSummary) {
  const html = readFileSync(chapterHtmlPath, "utf8");
  assert(!html.includes("&amp;quot;"), `${chapterHtmlPath} double-encoded quotes`);
  assert(!html.includes("&amp;amp;"), `${chapterHtmlPath} double-encoded ampersands`);

  const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert(ldMatch, `${chapterHtmlPath} missing JSON-LD`);
  const parsed = JSON.parse(ldMatch[1]);
  assert(
    parsed.description === expectedSummary,
    `JSON-LD description mismatch: got "${parsed.description}", expected "${expectedSummary}"`
  );
}

function verifyPreviewBuild(pathPrefix) {
  const slug = pathPrefix === "/" ? "preview-root" : "preview-subpath";
  const outDir = path.join(verifyRoot, slug);
  runEleventy(outDir, {
    BUILD_MODE: "preview",
    SITE_ORIGIN: "https://example.org",
    SITE_PATH_PREFIX: pathPrefix
  });

  assert(!existsSync(path.join(outDir, "sitemap.xml")), `${slug}: preview must not emit sitemap.xml`);
  const homeHtml = readFileSync(path.join(outDir, "index.html"), "utf8");
  assert(homeHtml.includes('content="noindex, nofollow"'), `${slug}: preview home missing noindex`);
  assert(homeHtml.includes("Local preview with demonstration fixtures"), `${slug}: missing preview banner`);

  const searchHtml = readFileSync(path.join(outDir, "search/index.html"), "utf8");
  assert(searchHtml.includes(`action="${pathPrefix}search/"`), `${slug}: search form wrong action`);

  checkInternalLinksAndPrefixes(outDir, pathPrefix);
  checkBudgets(outDir, slug);
}

function verifyEditorialBuild() {
  const draftDir = path.join(tempWorkRoot, "editorial-drafts");
  mkdirSync(draftDir, { recursive: true });
  const draftPath = path.join(draftDir, "09.json");
  writeFileSync(draftPath, JSON.stringify(buildSyntheticDraftChapter(9, 228), null, 2));
  const outRel = "_site-verify/editorial-root";
  const outDir = path.join(repoRoot, outRel);
  const env = {
    ...process.env,
    BUILD_MODE: "editorial",
    EDITORIAL_CHAPTERS_DIR: draftDir,
    RELEASE_CHAPTERS_DIR: path.join(tempWorkRoot, "empty-chapters"),
    SITE_ORIGIN: "https://example.org",
    SITE_PATH_PREFIX: "/"
  };

  runEditorialBuild({ repoRoot, rawOutput: outRel, env, quiet: true });

  assert(!existsSync(path.join(outDir, "sitemap.xml")), "editorial build must not emit sitemap.xml");
  const ch9 = readFileSync(path.join(outDir, "vidyapada/9/index.html"), "utf8");
  assert(ch9.includes('content="noindex, nofollow"'), "editorial build missing noindex");
  assert(ch9.includes("Private editorial proofreading view"), "editorial build missing draft banner");
  assert(ch9.includes("UNAPPROVED_DRAFT_IAST_MARKER"), "editorial build must show draft IAST for proofreading");
  assert(ch9.includes("Draft line"), "draft chapter unmarked lines must show Draft line badge");
  checkInternalLinksAndPrefixes(outDir, "/");

  // Delete draft and rerun one-shot editorial build -> stale chapter page must be removed
  rmSync(draftPath);
  runEditorialBuild({ repoRoot, rawOutput: outRel, env, quiet: true });
  assert(!existsSync(path.join(outDir, "vidyapada/9/index.html")), "deleted draft left stale editorial HTML");
}

function verifyStressBuild() {
  const outDir = path.join(verifyRoot, "stress-root");
  runEleventy(outDir, {
    BUILD_MODE: "stress",
    SITE_ORIGIN: "https://example.org",
    SITE_PATH_PREFIX: "/"
  });
  assert(existsSync(path.join(outDir, "vidyapada/4/index.html")), "stress build missing chapter 4");
  checkInternalLinksAndPrefixes(outDir, "/");
  checkBudgets(outDir, "stress-root");
}

function verifySingleApprovedRelease(pathPrefix) {
  const slug = pathPrefix === "/" ? "release-single-root" : "release-single-subpath";
  const outRel = `_site-verify/${slug}`;
  const outDir = path.join(repoRoot, outRel);
  const env = {
    BUILD_MODE: "release",
    ALLOW_TEST_FIXTURES: "1",
    RELEASE_CHAPTERS_DIR: path.join(repoRoot, "fixtures/release-test/chapters"),
    SITE_ORIGIN: "https://example.org",
    SITE_PATH_PREFIX: pathPrefix,
    ELEVENTY_OUTPUT: outRel
  };

  const res = runReleaseBuildCli(env);
  assert(res.status === 0, `${slug} build failed:\n${res.stdout}\n${res.stderr}`);

  const siteData = loadSiteData({ repoRoot, env: { ...process.env, ...env } });
  verifyReleaseOutput(outDir, siteData);
  verifyMetadataSingleEscaping(
    path.join(outDir, "vidyapada/9/index.html"),
    siteData.readableChapters[0].metaDescription
  );

  const robots = readFileSync(path.join(outDir, "robots.txt"), "utf8");
  assert(!robots.includes("Disallow: /search"), `${slug}: robots.txt must not disallow noindex pages`);
  if (pathPrefix === "/") {
    assert(robots.includes("Sitemap: https://example.org/sitemap.xml"), "root release missing Sitemap");
  } else {
    assert(!robots.includes("Sitemap:"), "subpath release should not assert root robots Sitemap");
  }

  checkInternalLinksAndPrefixes(outDir, pathPrefix);
  checkBudgets(outDir, slug);
}

function verifyMultiApprovedAndDraftIsolation() {
  const mixedDir = path.join(tempWorkRoot, "multi-approved-mixed");
  mkdirSync(mixedDir, { recursive: true });
  // Chapter 8 is draft (must be excluded), Chapter 9 has NO approved IAST, Chapter 10 has approved IAST
  writeFileSync(path.join(mixedDir, "08.json"), JSON.stringify(buildSyntheticDraftChapter(8, 200), null, 2));
  writeFileSync(
    path.join(mixedDir, "09.json"),
    JSON.stringify(buildSyntheticApprovedChapter(9, 228, { includeApprovedIast: false, testOnly: false }), null, 2)
  );
  writeFileSync(
    path.join(mixedDir, "10.json"),
    JSON.stringify(buildSyntheticApprovedChapter(10, 245, { includeApprovedIast: true, testOnly: false }), null, 2)
  );

  const outRel = "_site-verify/release-multi";
  const outDir = path.join(repoRoot, outRel);
  const env = {
    BUILD_MODE: "release",
    RELEASE_CHAPTERS_DIR: mixedDir,
    SITE_ORIGIN: "https://example.org",
    SITE_PATH_PREFIX: "/pauskara-agama/",
    ELEVENTY_OUTPUT: outRel
  };

  const res = runReleaseBuildCli(env);
  assert(res.status === 0, `multi-approved build failed:\n${res.stdout}\n${res.stderr}`);

  const siteData = loadSiteData({ repoRoot, env: { ...process.env, ...env } });
  verifyReleaseOutput(outDir, siteData);
  assert(!existsSync(path.join(outDir, "vidyapada/8/index.html")), "draft chapter 8 leaked into multi release");
  const allOutputText = walkFiles(outDir)
    .filter((f) => /\.(html|json|xml)$/.test(f))
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
  assert(!allOutputText.includes("UNAPPROVED_DRAFT_IAST_MARKER"), "draft chapter 8 text leaked");
  assert(
    !readFileSync(path.join(outDir, "vidyapada/9/index.html"), "utf8").includes("prakāśita paṅktiḥ 9.1a"),
    "unapproved IAST leaked into chapter 9 HTML"
  );
  verifyMetadataSingleEscaping(
    path.join(outDir, "vidyapada/9/index.html"),
    'Chapter 9 summary with "quotes" & ampersand.'
  );
  checkInternalLinksAndPrefixes(outDir, "/pauskara-agama/");
  checkBudgets(outDir, "release-multi");
}

function verifyAiWorkingReleasePath() {
  const aiDir = path.join(tempWorkRoot, "ai-working-chapters");
  mkdirSync(aiDir, { recursive: true });
  writeFileSync(
    path.join(aiDir, "09.json"),
    JSON.stringify(makeSyntheticFullChapter9Ai({ evidenceRef: "ev-verify-ch09-001" }), null, 2)
  );

  // 1. Default release WITHOUT ALLOW_AI_WORKING_EDITION=1 MUST reject ai-working chapter
  const noOptIn = runReleaseBuildCli({
    RELEASE_CHAPTERS_DIR: aiDir,
    ELEVENTY_OUTPUT: "_site-verify/ai-no-optin"
  });
  assert(
    noOptIn.status !== 0 && noOptIn.stderr.includes("ALLOW_AI_WORKING_EDITION=1"),
    "Default release without opt-in must reject ai-working chapters."
  );

  // 2. Opt-in against empty directory MUST fail (never fall back)
  const emptyOptIn = runReleaseBuildCli({
    RELEASE_CHAPTERS_DIR: path.join(tempWorkRoot, "empty-chapters"),
    ALLOW_AI_WORKING_EDITION: "1",
    ELEVENTY_OUTPUT: "_site-verify/ai-empty-optin"
  });
  assert(emptyOptIn.status !== 0, "ALLOW_AI_WORKING_EDITION=1 against empty dir must fail.");

  // 3. GitHub Pages target MUST reject website-only scope; explicit local website-only target accepts it
  const webOnlyDir = path.join(tempWorkRoot, "ai-website-only");
  mkdirSync(webOnlyDir, { recursive: true });
  writeFileSync(
    path.join(webOnlyDir, "09.json"),
    JSON.stringify(
      makeSyntheticFullChapter9Ai({
        distributionScope: "website-only",
        evidenceRef: "ev-verify-webonly-001"
      }),
      null,
      2
    )
  );
  const blockedWebOnly = runReleaseBuildCli({
    RELEASE_CHAPTERS_DIR: webOnlyDir,
    RELEASE_TARGET: "github-pages",
    ALLOW_AI_WORKING_EDITION: "1",
    REQUIRE_CHAPTERS: "9",
    ELEVENTY_OUTPUT: "_site-verify/ai-webonly-blocked"
  });
  assert(
    blockedWebOnly.status !== 0 && blockedWebOnly.stderr.includes("website-and-public-repo"),
    "github-pages target must reject website-only distributionScope."
  );

  const localWebOnlyEnv = {
    BUILD_MODE: "release",
    RELEASE_TARGET: "website-only",
    ALLOW_AI_WORKING_EDITION: "1",
    REQUIRE_CHAPTERS: "9",
    RELEASE_CHAPTERS_DIR: webOnlyDir,
    SITE_ORIGIN: "https://example.org",
    SITE_PATH_PREFIX: "/",
    ELEVENTY_OUTPUT: "_site-verify/ai-webonly-local"
  };
  const blockedInActions = runReleaseBuildCli({ ...localWebOnlyEnv, GITHUB_ACTIONS: "true" });
  assert(
    blockedInActions.status !== 0 && blockedInActions.stderr.includes("GitHub Actions releases require"),
    "GitHub Actions must reject a website-only target."
  );
  // Only this synthetic local build simulates a process outside Actions.
  const okWebOnly = runReleaseBuildCli({ ...localWebOnlyEnv, GITHUB_ACTIONS: "false" });
  assert(okWebOnly.status === 0, `website-only local build failed:\n${okWebOnly.stdout}\n${okWebOnly.stderr}`);

  // 4. Opt-in against full-size eligible synthetic Chapter 9 succeeds at / and /pauskara-agama/
  for (const pathPrefix of ["/", "/pauskara-agama/"]) {
    const slug = pathPrefix === "/" ? "release-ai-root" : "release-ai-subpath";
    const outRel = `_site-verify/${slug}`;
    const outDir = path.join(repoRoot, outRel);
    const env = {
      BUILD_MODE: "release",
      RELEASE_TARGET: "github-pages",
      ALLOW_AI_WORKING_EDITION: "1",
      REQUIRE_CHAPTERS: "9",
      RELEASE_CHAPTERS_DIR: aiDir,
      SITE_ORIGIN: "https://harshcasper.github.io",
      SITE_PATH_PREFIX: pathPrefix,
      ELEVENTY_OUTPUT: outRel
    };
    const res = runReleaseBuildCli(env);
    assert(res.status === 0, `${slug} failed:\n${res.stdout}\n${res.stderr}`);
    const siteData = loadSiteData({ repoRoot, env: { ...process.env, ...env } });
    verifyReleaseOutput(outDir, siteData);
    checkInternalLinksAndPrefixes(outDir, pathPrefix);
    checkBudgets(outDir, slug);
  }

  // 5. Partial AI-working edition on Chapter 10 remains supported
  const partialDir = path.join(tempWorkRoot, "ai-partial-ch10");
  mkdirSync(partialDir, { recursive: true });
  writeFileSync(
    path.join(partialDir, "10.json"),
    JSON.stringify(makeSyntheticPartialAiChapter(10, 245), null, 2)
  );
  const partialRes = runReleaseBuildCli({
    BUILD_MODE: "release",
    RELEASE_TARGET: "github-pages",
    ALLOW_AI_WORKING_EDITION: "1",
    REQUIRE_CHAPTERS: "10",
    RELEASE_CHAPTERS_DIR: partialDir,
    SITE_ORIGIN: "https://harshcasper.github.io",
    SITE_PATH_PREFIX: "/",
    ELEVENTY_OUTPUT: "_site-verify/release-ai-partial-ch10"
  });
  assert(partialRes.status === 0, `partial Chapter 10 AI release failed:\n${partialRes.stderr}`);
}

function main() {
  try {
    checkEmptyAndDraftOnlyReleasesBlocked();
    verifyPreviewBuild("/");
    verifyPreviewBuild("/pauskara-agama/");
    verifyEditorialBuild();
    verifyStressBuild();
    verifySingleApprovedRelease("/");
    verifySingleApprovedRelease("/pauskara-agama/");
    verifyMultiApprovedAndDraftIsolation();
    verifyAiWorkingReleasePath();
    console.log(
      "All hermetic build, empty/draft/single/multi/ai-working release, editorial, base-path, manifest, escaping, link, and budget verifications passed."
    );
  } finally {
    rmSync(verifyRoot, { recursive: true, force: true });
    rmSync(tempWorkRoot, { recursive: true, force: true });
  }
}

main();
