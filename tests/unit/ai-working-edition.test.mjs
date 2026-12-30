import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  computeOwnerAuthorizationHash,
  computeSourceLinesHash,
  evaluateOwnerAuthorizationDecision
} from "../../scripts/lib/approval-hash.mjs";
import { assessAiWorkingCandidate } from "../../scripts/check-ai-candidate.mjs";
import { auditPublicRepositoryPayload } from "../../scripts/check-public-repo.mjs";
import { loadSiteData } from "../../scripts/lib/content-loader.mjs";
import { verifyReleaseOutput } from "../../scripts/lib/release-verifier.mjs";
import { spawnEleventy } from "../../scripts/lib/run-eleventy.mjs";
import { validateChapter } from "../../scripts/lib/validator.mjs";
import {
  makeSyntheticFullChapter9Ai,
  makeSyntheticPartialAiChapter,
  sealSyntheticAiChapter
} from "../helpers/synthetic-ai-chapter.mjs";

const repoRoot = path.resolve(process.cwd());
const edition = JSON.parse(readFileSync(path.join(repoRoot, "content/edition.json"), "utf8"));
const chapterMap = JSON.parse(readFileSync(path.join(repoRoot, "content/chapter-map.json"), "utf8"));

test("ai-working candidate validation rejects missing rights per category, opaque evidenceRef violations, and mixed human/AI states", () => {
  const valid = makeSyntheticFullChapter9Ai();
  assert.deepEqual(
    validateChapter(valid, edition, chapterMap, { enforceProductionNoTestOnly: true }).errors,
    []
  );
  assert.equal(assessAiWorkingCandidate(valid, edition, chapterMap).ready, true);

  // 1. Missing rights for each category individually
  const missingChapterRights = structuredClone(valid);
  missingChapterRights.review.rightsCleared = false;
  assert.equal(validateChapter(missingChapterRights, edition, chapterMap).valid, false);

  const missingSourceRights = structuredClone(valid);
  missingSourceRights.ownerAuthorization.sourceRightsCleared = false;
  missingSourceRights.ownerAuthorization.authorizationSha256 = computeOwnerAuthorizationHash(missingSourceRights);
  assert.equal(validateChapter(missingSourceRights, edition, chapterMap).valid, false);

  const missingProviderRights = structuredClone(valid);
  missingProviderRights.ownerAuthorization.providerTermsCleared = false;
  missingProviderRights.ownerAuthorization.authorizationSha256 = computeOwnerAuthorizationHash(missingProviderRights);
  assert.equal(validateChapter(missingProviderRights, edition, chapterMap).valid, false);

  const missingLayerRights = structuredClone(valid);
  missingLayerRights.passages[0].translations[0].rightsCleared = false;
  missingLayerRights.ownerAuthorization.authorizationSha256 = computeOwnerAuthorizationHash(missingLayerRights);
  assert.equal(validateChapter(missingLayerRights, edition, chapterMap).valid, false);
  assert.equal(assessAiWorkingCandidate(missingLayerRights, edition, chapterMap).ready, false);

  // 2. Malformed authorization: correspondence sentence, whitespace, paths, emails, URLs, credentials, bad scope, timestamps
  for (const badRef of [
    "Himalayan Academy emailed on 2026-12-30 granting permission.",
    "private clearance ref with spaces",
    "abc",
    "/Users/alice/private/email.txt",
    "permission from contact@hindu.org",
    "https://example.org/private-doc",
    "Bearer sk_live_secret_token_123456",
    "line1\nline2",
    "../secret-ref"
  ]) {
    const bad = structuredClone(valid);
    bad.ownerAuthorization.evidenceRef = badRef;
    bad.ownerAuthorization.authorizationSha256 = computeOwnerAuthorizationHash(bad);
    assert.equal(
      validateChapter(bad, edition, chapterMap).valid,
      false,
      `expected rejection of non-opaque evidenceRef: ${badRef}`
    );
  }

  for (const badScope of ["anywhere-forever", "public-website-and-repo", "public-website-only"]) {
    const copy = structuredClone(valid);
    copy.ownerAuthorization.distributionScope = badScope;
    copy.ownerAuthorization.authorizationSha256 = computeOwnerAuthorizationHash(copy);
    assert.equal(validateChapter(copy, edition, chapterMap).valid, false);
  }

  const badTimestamp = structuredClone(valid);
  badTimestamp.ownerAuthorization.authorizedAt = "2026-12-30T12:00:00Z";
  badTimestamp.ownerAuthorization.authorizationSha256 = computeOwnerAuthorizationHash(badTimestamp);
  assert.equal(validateChapter(badTimestamp, edition, chapterMap).valid, false);

  const falseHuman = structuredClone(valid);
  falseHuman.review.humanVerified = true;
  falseHuman.ownerAuthorization.authorizationSha256 = computeOwnerAuthorizationHash(falseHuman);
  assert.equal(validateChapter(falseHuman, edition, chapterMap).valid, false);

  const missingDisclosure = structuredClone(valid);
  missingDisclosure.aiDisclosure.summaryHi = "";
  missingDisclosure.ownerAuthorization.authorizationSha256 = computeOwnerAuthorizationHash(missingDisclosure);
  assert.equal(validateChapter(missingDisclosure, edition, chapterMap).valid, false);

  // 3. Bidirectional separation of human and AI review states
  const aiTierWithHumanState = structuredClone(valid);
  aiTierWithHumanState.review.state = "approved";
  assert.ok(
    validateChapter(aiTierWithHumanState, edition, chapterMap).errors.some((e) =>
      e.includes('cannot use human review.state="approved"')
    )
  );

  const aiTierWithHumanLayer = structuredClone(valid);
  aiTierWithHumanLayer.passages[0].translations[0].reviewState = "approved";
  assert.ok(
    validateChapter(aiTierWithHumanLayer, edition, chapterMap).errors.some((e) =>
      e.includes('human reviewState "approved" cannot be used')
    )
  );

  const humanTierWithAiState = structuredClone(valid);
  humanTierWithAiState.editionTier = "human-reviewed";
  assert.ok(
    validateChapter(humanTierWithAiState, edition, chapterMap).errors.some((e) =>
      e.includes('requires editionTier="ai-working"')
    )
  );

  const humanTierWithAiLayer = structuredClone(valid);
  humanTierWithAiLayer.editionTier = "human-reviewed";
  humanTierWithAiLayer.review = {
    state: "approved",
    rightsCleared: true,
    reviewedBy: "Scholar",
    reviewedAt: "2026-12-30",
    sourceSha256: computeSourceLinesHash(humanTierWithAiLayer)
  };
  assert.ok(
    validateChapter(humanTierWithAiLayer, edition, chapterMap).errors.some((e) =>
      e.includes('reviewState "ai_reviewed" cannot be used in a human-reviewed chapter')
    )
  );
});

test("mutating Sanskrit, translation, note, subsection, sourceId, editionTier, or distributionScope invalidates ownerAuthorizationSha256", () => {
  const base = makeSyntheticFullChapter9Ai();
  const baseHash = base.ownerAuthorization.authorizationSha256;
  assert.equal(evaluateOwnerAuthorizationDecision(base).authorized, true);

  const mutations = [
    ["sanskrit", (c) => { c.verses[0].lines[0].sa = "परिवर्तित पङ्क्तिः।"; }],
    ["translation", (c) => { c.passages[0].translations[0].text += " Extra."; }],
    ["note", (c) => { c.passages[0].notes[0].text += " Extra."; }],
    ["subsection", (c) => { c.passages[1].sections[0].id = "9-p02__changed"; }],
    ["sourceId", (c) => { c.sourceId = "other-source"; }],
    ["editionTier", (c) => { c.editionTier = "human-reviewed"; }],
    ["distributionScope", (c) => { c.ownerAuthorization.distributionScope = "website-only"; }],
    ["evidenceRef", (c) => { c.ownerAuthorization.evidenceRef = "ev-other-ch09-002"; }],
    ["aiDisclosure", (c) => { c.aiDisclosure.summaryEn = "Shortened."; }]
  ];

  for (const [label, mutate] of mutations) {
    const copy = structuredClone(base);
    mutate(copy);
    assert.notEqual(
      computeOwnerAuthorizationHash(copy),
      baseHash,
      `mutating ${label} must invalidate ownerAuthorizationSha256`
    );
    assert.equal(
      evaluateOwnerAuthorizationDecision(copy).authorized,
      false,
      `mutating ${label} must fail evaluateOwnerAuthorizationDecision`
    );
  }
});

test("destination enforcement blocks website-only and custom-verified-host on GitHub Pages and pre-push while allowing explicit local website-only target", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-p21-scope-"));
  try {
    for (const restrictedScope of ["website-only", "custom-verified-host"]) {
      const chDir = path.join(tmpRoot, restrictedScope);
      mkdirSync(chDir, { recursive: true });
      const ch = makeSyntheticFullChapter9Ai({ distributionScope: restrictedScope });
      writeFileSync(path.join(chDir, "09.json"), JSON.stringify(ch, null, 2));

      // Candidate audit defaults to github-pages -> MUST reject
      assert.equal(
        assessAiWorkingCandidate(ch, edition, chapterMap).ready,
        false,
        `${restrictedScope} must be rejected by default github-pages candidate audit`
      );

      // Pre-push payload check defaults to github-pages -> MUST reject even if excluded from HTML
      const prePush = auditPublicRepositoryPayload({ repoRoot, chaptersDir: chDir, env: {} });
      assert.equal(prePush.ok, false, `${restrictedScope} must fail pre-push check`);

      // Release build with default target (github-pages) and GITHUB_ACTIONS=true -> MUST throw
      assert.throws(
        () =>
          loadSiteData({
            repoRoot,
            env: {
              BUILD_MODE: "release",
              ALLOW_AI_WORKING_EDITION: "1",
              REQUIRE_CHAPTERS: "9",
              RELEASE_CHAPTERS_DIR: chDir
            }
          }),
        /distributionScope/
      );
      assert.throws(
        () =>
          loadSiteData({
            repoRoot,
            env: {
              BUILD_MODE: "release",
              GITHUB_ACTIONS: "true",
              RELEASE_TARGET: "website-only",
              ALLOW_AI_WORKING_EDITION: "1",
              REQUIRE_CHAPTERS: "9",
              RELEASE_CHAPTERS_DIR: chDir
            }
          }),
        /GitHub Actions releases require RELEASE_TARGET="github-pages"/
      );

      // Explicit local matching target outside GitHub Actions -> ALLOWED
      assert.equal(
        assessAiWorkingCandidate(ch, edition, chapterMap, { target: restrictedScope }).ready,
        true,
        `${restrictedScope} should pass audit when explicitly targeting ${restrictedScope}`
      );
      const localSite = loadSiteData({
        repoRoot,
        env: {
          BUILD_MODE: "release",
          RELEASE_TARGET: restrictedScope,
          ALLOW_AI_WORKING_EDITION: "1",
          REQUIRE_CHAPTERS: "9",
          RELEASE_CHAPTERS_DIR: chDir
        }
      });
      assert.equal(localSite.readableChapters.length, 1);
      assert.equal(localSite.releaseTarget, restrictedScope);
    }

    // Pre-push check MUST reject draft or excluded chapter JSON placed inside content/chapters/
    const mixedDir = path.join(tmpRoot, "draft-in-public");
    mkdirSync(mixedDir, { recursive: true });
    const draftCh = makeSyntheticPartialAiChapter(10, 245);
    draftCh.status = "draft";
    writeFileSync(path.join(mixedDir, "10.json"), JSON.stringify(draftCh, null, 2));
    const draftPayloadCheck = auditPublicRepositoryPayload({ repoRoot, chaptersDir: mixedDir, env: {} });
    assert.equal(draftPayloadCheck.ok, false);
    assert.ok(draftPayloadCheck.errors.some((e) => e.includes('status="draft"')));
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("shared Chapter 9 completeness gate rejects every freshly resealed defect while preserving partial editions on other chapters", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-p21-comp-"));
  try {
    const base = makeSyntheticFullChapter9Ai();

    const negativeCases = [
      [
        "uncleared Hindi translation",
        (c) => {
          c.passages[0].translations[1].rightsCleared = false;
        }
      ],
      [
        "draft note",
        (c) => {
          c.passages[0].notes[0].reviewState = "draft";
        }
      ],
      [
        "deleted Hindi translation",
        (c) => {
          c.passages[0].translations = c.passages[0].translations.filter((t) => t.lang !== "hi");
        }
      ],
      [
        "deleted English note",
        (c) => {
          c.passages[0].notes = c.passages[0].notes.filter((n) => n.lang !== "en");
        }
      ],
      [
        "withheld heading",
        (c) => {
          c.originalHeading.aiReviewed = false;
        }
      ],
      [
        "withheld colophon",
        (c) => {
          c.colophon.aiReviewed = false;
        }
      ],
      [
        "partial coverage on Chapter 9",
        (c) => {
          c.coverage = "partial";
        }
      ],
      [
        "missing final verse and line",
        (c) => {
          c.verses.pop();
          c.passages[15].to = "9.88b";
          c.passages[15].sections[1].to = "9.88b";
        }
      ],
      [
        "wrong translation unit count",
        (c) => {
          delete c.passages[1].sections;
          c.passages[1].translations[0].text = "Merged single paragraph.";
          c.passages[1].translations[1].text = "संयुक्त एकल अनुच्छेद।";
        }
      ]
    ];

    for (const [idx, [label, mutate]] of negativeCases.entries()) {
      const broken = structuredClone(base);
      mutate(broken);
      // Freshly reseal so ONLY completeness/layer-policy catches it (not stale hashes!)
      sealSyntheticAiChapter(broken);

      const dir = path.join(tmpRoot, `case-${idx}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "09.json"), JSON.stringify(broken, null, 2));

      assert.equal(
        assessAiWorkingCandidate(broken, edition, chapterMap).ready,
        false,
        `candidate audit must reject freshly resealed case: ${label}`
      );
      assert.equal(
        auditPublicRepositoryPayload({ repoRoot, chaptersDir: dir, env: {} }).ok,
        false,
        `pre-push check must reject freshly resealed case: ${label}`
      );
      assert.throws(
        () =>
          loadSiteData({
            repoRoot,
            env: {
              BUILD_MODE: "release",
              ALLOW_AI_WORKING_EDITION: "1",
              REQUIRE_CHAPTERS: "9",
              RELEASE_CHAPTERS_DIR: dir
            }
          }),
        Error,
        `opt-in release must reject freshly resealed case: ${label}`
      );
    }

    // Intentional partial AI-working edition on Chapter 10 MUST remain supported!
    const partialDir = path.join(tmpRoot, "partial-ch10");
    mkdirSync(partialDir, { recursive: true });
    const partialCh10 = makeSyntheticPartialAiChapter(10, 245);
    writeFileSync(path.join(partialDir, "10.json"), JSON.stringify(partialCh10, null, 2));
    assert.equal(assessAiWorkingCandidate(partialCh10, edition, chapterMap).ready, true);
    assert.equal(auditPublicRepositoryPayload({ repoRoot, chaptersDir: partialDir, env: {} }).ok, true);
    const ch10Site = loadSiteData({
      repoRoot,
      env: {
        BUILD_MODE: "release",
        ALLOW_AI_WORKING_EDITION: "1",
        REQUIRE_CHAPTERS: "10",
        RELEASE_CHAPTERS_DIR: partialDir
      }
    });
    assert.equal(ch10Site.readableChapters.length, 1);
    assert.equal(ch10Site.readableChapters[0].coverage, "partial");
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("seal-chapter CLI safely applies hashes only to already-authorized candidates and dry-run-release verifies without writing _site", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-p21-seal-"));
  try {
    // 1. Unknown flag --ai-working returns usage error (not ENOENT)
    const badFlag = spawnSync(process.execPath, ["scripts/seal-chapter.mjs", "--ai-working", "drafts/chapters/09.json"], {
      cwd: repoRoot,
      encoding: "utf8"
    });
    assert.notEqual(badFlag.status, 0);
    assert.ok(badFlag.stderr.includes('Unsupported flag "--ai-working"'));

    // 2. Unsealed already-authorized synthetic Chapter 9 -> seal --apply --out -> passes audit, pre-push, and dry-run
    const unsealed = makeSyntheticFullChapter9Ai({ sealed: false });
    const unsealedPath = path.join(tmpRoot, "09-authorized-unsealed.json");
    const sealedDir = path.join(tmpRoot, "chapters");
    const sealedPath = path.join(sealedDir, "09.json");
    writeFileSync(unsealedPath, JSON.stringify(unsealed, null, 2));

    // Read-only print mode works and does not mutate input
    const beforeBytes = readFileSync(unsealedPath);
    const printRun = spawnSync(process.execPath, ["scripts/seal-chapter.mjs", unsealedPath], {
      cwd: repoRoot,
      encoding: "utf8"
    });
    assert.equal(printRun.status, 0, printRun.stderr);
    assert.deepEqual(readFileSync(unsealedPath), beforeBytes);
    assert.ok(JSON.parse(printRun.stdout).ownerAuthorizationSha256);

    // Apply mode writes sealed candidate to separate output path
    const applyRun = spawnSync(
      process.execPath,
      ["scripts/seal-chapter.mjs", unsealedPath, "--apply", "--out", sealedPath, "--target", "github-pages"],
      { cwd: repoRoot, encoding: "utf8" }
    );
    assert.equal(applyRun.status, 0, applyRun.stderr);
    assert.equal(existsSync(sealedPath), true);

    const checkRun = spawnSync(
      process.execPath,
      ["scripts/check-ai-candidate.mjs", "--target", "github-pages", sealedPath],
      { cwd: repoRoot, encoding: "utf8" }
    );
    assert.equal(checkRun.status, 0, checkRun.stdout + checkRun.stderr);

    // One-command dry-run succeeds at project subpath without creating _site
    const dryRun = spawnSync(process.execPath, ["scripts/dry-run-release.mjs"], {
      cwd: repoRoot,
      env: {
        ...process.env,
        RELEASE_CHAPTERS_DIR: sealedDir,
        RELEASE_TARGET: "github-pages",
        ALLOW_AI_WORKING_EDITION: "1",
        REQUIRE_CHAPTERS: "9",
        SITE_ORIGIN: "https://harshcasper.github.io",
        SITE_PATH_PREFIX: "/pauskara-agama/"
      },
      encoding: "utf8"
    });
    assert.equal(dryRun.status, 0, dryRun.stdout + dryRun.stderr);
    const dryJson = JSON.parse(dryRun.stdout);
    assert.equal(dryJson.dryRun, "PASS");
    assert.equal(dryJson.chapters[0].lines, 177);
    assert.equal(dryJson.outputWrittenToWorkspace, false);

    // 3. Apply mode REFUSES unauthorized candidate (never fabricates rightsCleared)
    const unauthorized = makeSyntheticFullChapter9Ai({ sealed: false });
    unauthorized.ownerAuthorization.sourceRightsCleared = false;
    const unauthPath = path.join(tmpRoot, "09-unauth.json");
    const blockedOut = path.join(tmpRoot, "09-blocked.json");
    writeFileSync(unauthPath, JSON.stringify(unauthorized, null, 2));
    const blockedApply = spawnSync(
      process.execPath,
      ["scripts/seal-chapter.mjs", unauthPath, "--apply", "--out", blockedOut],
      { cwd: repoRoot, encoding: "utf8" }
    );
    assert.notEqual(blockedApply.status, 0);
    assert.equal(existsSync(blockedOut), false);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("ai-working release enforces opt-in, verifies public AI disclosures, blocks private evidenceRef leakage, and never falls back to prior output", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-p21-rel-"));
  const chaptersDir = path.join(tmpRoot, "chapters");
  const outRoot = path.join(tmpRoot, "_site-ai-root");
  const outSubpath = path.join(tmpRoot, "_site-ai-subpath");
  const emptyTarget = "_site-" + path.basename(tmpRoot).toLowerCase();
  mkdirSync(chaptersDir, { recursive: true });

  try {
    const validAi = makeSyntheticFullChapter9Ai({ evidenceRef: "ev-synthetic-release-001" });
    writeFileSync(path.join(chaptersDir, "09.json"), JSON.stringify(validAi, null, 2));

    // 1. Without opt-in -> loadSiteData aborts
    assert.throws(
      () =>
        loadSiteData({
          repoRoot,
          env: {
            ...process.env,
            BUILD_MODE: "release",
            RELEASE_CHAPTERS_DIR: chaptersDir
          }
        }),
      /ALLOW_AI_WORKING_EDITION=1/
    );

    // 2. With opt-in + missing required chapter 10 -> aborts cleanly
    assert.throws(
      () =>
        loadSiteData({
          repoRoot,
          env: {
            ...process.env,
            BUILD_MODE: "release",
            ALLOW_AI_WORKING_EDITION: "1",
            REQUIRE_CHAPTERS: "9,10",
            RELEASE_CHAPTERS_DIR: chaptersDir
          }
        }),
      /required chapter\(s\) 10/
    );

    // 3. Build valid full-size synthetic Chapter 9 ai-working release at / and /pauskara-agama/
    for (const [outDir, prefix] of [
      [outRoot, "/"],
      [outSubpath, "/pauskara-agama/"]
    ]) {
      const env = {
        ...process.env,
        BUILD_MODE: "release",
        RELEASE_TARGET: "github-pages",
        ALLOW_AI_WORKING_EDITION: "1",
        REQUIRE_CHAPTERS: "9",
        RELEASE_CHAPTERS_DIR: chaptersDir,
        SITE_ORIGIN: "https://harshcasper.github.io",
        SITE_PATH_PREFIX: prefix
      };
      const res = spawnEleventy([`--output=${outDir}`], {
        repoRoot,
        env,
        encoding: "utf8",
        stdio: "pipe"
      });
      assert.equal(res.status, 0, res.stderr);
      const siteData = loadSiteData({ repoRoot, env });
      verifyReleaseOutput(outDir, siteData);

      const ch9Html = readFileSync(path.join(outDir, "vidyapada/9/index.html"), "utf8");
      const idxJson = readFileSync(path.join(outDir, "search-index.json"), "utf8");
      assert.ok(ch9Html.includes("AI-assisted working edition"));
      assert.ok(ch9Html.includes("एआई-सहायता प्राप्त कार्यशील संस्करण"));
      assert.ok(ch9Html.includes(`href="https://harshcasper.github.io${prefix}vidyapada/9/"`));
      assert.ok(ch9Html.includes("creativeWorkStatus"));
      assert.ok(!ch9Html.includes("noindex"));
      assert.ok(!ch9Html.includes("ev-synthetic-release-001"), "evidenceRef must never appear in HTML");
      assert.ok(!idxJson.includes("ev-synthetic-release-001"), "evidenceRef must never appear in search index");
      assert.ok(idxJson.includes('"aw":1'), "search index must tag ai-working entries");
    }

    // 4. Deleting AI disclosure from rendered HTML must fail verifyReleaseOutput
    const envRoot = {
      ...process.env,
      BUILD_MODE: "release",
      RELEASE_TARGET: "github-pages",
      ALLOW_AI_WORKING_EDITION: "1",
      RELEASE_CHAPTERS_DIR: chaptersDir,
      SITE_ORIGIN: "https://harshcasper.github.io",
      SITE_PATH_PREFIX: "/"
    };
    const siteDataRoot = loadSiteData({ repoRoot, env: envRoot });
    const strippedOut = path.join(tmpRoot, "_site-stripped");
    cpSync(outRoot, strippedOut, { recursive: true });
    const strippedCh = path.join(strippedOut, "vidyapada/9/index.html");
    writeFileSync(
      strippedCh,
      readFileSync(strippedCh, "utf8").replaceAll("AI-assisted working edition", "Edition")
    );
    assert.throws(
      () => verifyReleaseOutput(strippedOut, siteDataRoot),
      /RELEASE VERIFICATION FAILED: AI-working chapter/
    );

    // 5. Exercise an empty input directory even when real chapters exist in content/chapters/
    const emptyDir = path.join(tmpRoot, "empty-chapters");
    mkdirSync(emptyDir);
    for (const optInVal of ["0", "1"]) {
      const cli = spawnSync(process.execPath, ["scripts/build-release.mjs"], {
        cwd: repoRoot,
        env: {
          ...process.env,
          ALLOW_AI_WORKING_EDITION: optInVal,
          RELEASE_CHAPTERS_DIR: emptyDir,
          REQUIRE_CHAPTERS: "",
          ELEVENTY_OUTPUT: emptyTarget
        },
        encoding: "utf8"
      });
      assert.notEqual(cli.status, 0, `Empty release must fail with ALLOW_AI_WORKING_EDITION=${optInVal}`);
      assert.equal(existsSync(path.join(repoRoot, emptyTarget)), false);
    }
  } finally {
    rmSync(path.join(repoRoot, emptyTarget), { recursive: true, force: true });
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("offline check-ai-candidate CLI reports missing blockers without modifying real draft if present", () => {
  const realDraft = path.join(repoRoot, "drafts/chapters/09.json");
  if (!existsSync(realDraft)) {
    return;
  }
  const beforeBytes = readFileSync(realDraft);
  const res = spawnSync(process.execPath, ["scripts/check-ai-candidate.mjs", "drafts/chapters/09.json", "--json"], {
    cwd: repoRoot,
    encoding: "utf8"
  });
  assert.notEqual(res.status, 0, "Real unapproved draft must fail readiness check");
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.ready, false);
  assert.ok(parsed.blockers.some((b) => b.includes("ownerAuthorization")));
  assert.ok(parsed.blockers.some((b) => b.includes("rightsCleared")));
  assert.ok(parsed.blockers.some((b) => b.includes('coverage="complete"')));
  assert.deepEqual(readFileSync(realDraft), beforeBytes, "check-ai-candidate must never mutate candidate file");
});
