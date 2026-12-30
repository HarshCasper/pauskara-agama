import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  ALLOWED_DISTRIBUTION_SCOPES,
  computeOwnerAuthorizationHash,
  computeSourceLinesHash,
  evaluateOwnerAuthorizationDecision,
  evaluatePassageLayerDecision,
  isSafeEvidenceRef,
  resolveEditionTier
} from "./lib/approval-hash.mjs";
import {
  ALLOWED_RELEASE_TARGETS,
  evaluateChapterCompleteness,
  evaluateDistributionScopeForTarget
} from "./lib/release-policy.mjs";
import { validateChapter } from "./lib/validator.mjs";

const PRIVATE_LEAK_RE = /(\/Users\/|\/home\/|file:\/\/|api-subscription-key|\bsk_[A-Za-z0-9]{12,}|\bBearer\s+[A-Za-z0-9._-]{16,})/i;
const DRAFT_LABEL_RE = /(\bEnglish draft\b|हिन्दी प्रारूप)/i;

function parseArgs(argv) {
  const opts = { json: false, target: "github-pages", file: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--target") {
      opts.target = argv[i + 1] ?? "";
      i += 1;
    } else if (arg.startsWith("--target=")) {
      opts.target = arg.slice("--target=".length);
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option "${arg}". Usage: node scripts/check-ai-candidate.mjs [--target github-pages|website-only|custom-verified-host] [--json] <chapter.json>`);
    } else if (!opts.file) {
      opts.file = arg;
    } else {
      throw new Error(`Unexpected extra argument "${arg}".`);
    }
  }
  if (!ALLOWED_RELEASE_TARGETS.has(opts.target)) {
    throw new Error(
      `Invalid --target "${opts.target}". Expected one of: ${[...ALLOWED_RELEASE_TARGETS].join(", ")}.`
    );
  }
  opts.file = opts.file || "drafts/chapters/09.json";
  return opts;
}

export function assessAiWorkingCandidate(
  chapterData,
  edition,
  chapterMap,
  { fileLabel = "", target = "github-pages" } = {}
) {
  const blockers = [];
  const passed = [];
  const warnings = [];

  if (!ALLOWED_RELEASE_TARGETS.has(target)) {
    throw new Error(
      `Invalid release target "${target}". Expected one of: ${[...ALLOWED_RELEASE_TARGETS].join(", ")}.`
    );
  }

  const structCheck = validateChapter(chapterData, edition, chapterMap, {
    fileLabel,
    enforceProductionNoTestOnly: true
  });

  if (structCheck.errors.length === 0) {
    passed.push("Base chapter structure, verses, lines, pages, and subsections passed validation.");
  }

  const tier = resolveEditionTier(chapterData);
  if (tier === "ai-working") {
    passed.push('editionTier is explicitly set to "ai-working".');
  } else {
    blockers.push(`editionTier must be "ai-working" (currently "${tier}").`);
  }

  if (chapterData.status === "published") {
    passed.push('status is "published".');
  } else {
    blockers.push(`status must be "published" (currently "${chapterData.status}").`);
  }

  const rev = chapterData.review ?? {};
  if (rev.state === "ai_reviewed_owner_authorized") {
    passed.push('review.state is "ai_reviewed_owner_authorized".');
  } else {
    blockers.push(`review.state must be "ai_reviewed_owner_authorized" (currently "${rev.state ?? "unset"}").`);
  }

  if (rev.humanVerified === false) {
    passed.push("review.humanVerified is explicitly false.");
  } else {
    blockers.push("review.humanVerified must be explicitly set to false.");
  }

  if (rev.rightsCleared === true) {
    passed.push("review.rightsCleared is true.");
  } else {
    blockers.push("review.rightsCleared must be true after documented clearance.");
  }

  const computedSourceSha = computeSourceLinesHash(chapterData);
  if (rev.sourceSha256 === computedSourceSha) {
    passed.push("review.sourceSha256 matches current source lines, speakers, headings, colophon, and subsections.");
  } else {
    blockers.push(`review.sourceSha256 is missing or stale (expected ${computedSourceSha}).`);
  }

  const disc = chapterData.aiDisclosure;
  if (disc?.disclosed === true && disc?.summaryEn?.trim() && disc?.summaryHi?.trim()) {
    passed.push("aiDisclosure is present with disclosed=true, summaryEn, and summaryHi.");
  } else {
    blockers.push("aiDisclosure must specify disclosed=true, summaryEn, and summaryHi.");
  }

  const auth = chapterData.ownerAuthorization;
  if (!auth || typeof auth !== "object") {
    blockers.push(
      "ownerAuthorization object is missing (requires authorizedBy, authorizedAt, distributionScope, evidenceRef, sourceRightsCleared, providerTermsCleared, aiDisclosureConfirmed, authorizationSha256)."
    );
  } else {
    if (auth.authorizedBy?.trim()) {
      passed.push("ownerAuthorization.authorizedBy is recorded.");
    } else {
      blockers.push("ownerAuthorization.authorizedBy is missing.");
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(auth.authorizedAt ?? ""))) {
      passed.push("ownerAuthorization.authorizedAt is recorded in YYYY-MM-DD format.");
    } else {
      blockers.push("ownerAuthorization.authorizedAt must be an ISO date (YYYY-MM-DD).");
    }
    if (ALLOWED_DISTRIBUTION_SCOPES.has(auth.distributionScope)) {
      const targetCheck = evaluateDistributionScopeForTarget(
        auth.distributionScope,
        target,
        chapterData.chapter
      );
      if (targetCheck.allowed) {
        passed.push(
          `ownerAuthorization.distributionScope "${auth.distributionScope}" is permitted for target "${target}".`
        );
      } else {
        blockers.push(targetCheck.error);
      }
    } else {
      blockers.push(
        `ownerAuthorization.distributionScope must be one of: ${[...ALLOWED_DISTRIBUTION_SCOPES].join(", ")}.`
      );
    }
    if (isSafeEvidenceRef(auth.evidenceRef)) {
      passed.push("ownerAuthorization.evidenceRef is a short opaque identifier.");
    } else {
      blockers.push(
        "ownerAuthorization.evidenceRef must be a short opaque ID (6-64 chars, letters/digits/._:-, no spaces, paths, URLs, emails, credentials, or correspondence)."
      );
    }
    if (auth.sourceRightsCleared === true) {
      passed.push("ownerAuthorization.sourceRightsCleared is true.");
    } else {
      blockers.push("ownerAuthorization.sourceRightsCleared must be true (independent source/publisher clearance).");
    }
    if (auth.providerTermsCleared === true) {
      passed.push("ownerAuthorization.providerTermsCleared is true.");
    } else {
      blockers.push("ownerAuthorization.providerTermsCleared must be true (independent Sarvam/host terms clearance).");
    }
    if (auth.aiDisclosureConfirmed === true) {
      passed.push("ownerAuthorization.aiDisclosureConfirmed is true.");
    } else {
      blockers.push("ownerAuthorization.aiDisclosureConfirmed must be true.");
    }
    const computedAuthSha = computeOwnerAuthorizationHash(chapterData);
    if (auth.authorizationSha256 === computedAuthSha) {
      passed.push("ownerAuthorization.authorizationSha256 matches exact chapter, structure, layers, notes, tier, and scope.");
    } else {
      blockers.push(`ownerAuthorization.authorizationSha256 is missing or stale (expected ${computedAuthSha}).`);
    }
  }

  if (/\bprivate\b.*\bdraft\b/i.test(String(chapterData.summary ?? ""))) {
    blockers.push("Chapter summary still uses private draft wording; update summary for public working edition before sealing.");
  }

  // Layer readiness summary
  let totalTranslations = 0;
  let readyTranslations = 0;
  let totalNotes = 0;
  let readyNotes = 0;
  let draftLabelCount = 0;
  let wrongStateCount = 0;

  for (const passage of chapterData.passages ?? []) {
    for (const tr of passage.translations ?? []) {
      totalTranslations += 1;
      if (DRAFT_LABEL_RE.test(String(tr.label ?? ""))) draftLabelCount += 1;
      if (tr.reviewState === "approved") wrongStateCount += 1;
      if (evaluatePassageLayerDecision(passage, tr, { editionTier: "ai-working" }).approved) {
        readyTranslations += 1;
      }
    }
    for (const note of passage.notes ?? []) {
      totalNotes += 1;
      if (note.reviewState === "approved") wrongStateCount += 1;
      if (evaluatePassageLayerDecision(passage, note, { editionTier: "ai-working" }).approved) {
        readyNotes += 1;
      }
    }
  }

  if (readyTranslations === totalTranslations && totalTranslations > 0) {
    passed.push(`All ${totalTranslations} translation layers are authorized, rights-cleared, and hash-sealed.`);
  } else {
    blockers.push(
      `Translation layers ready for ai-working release: ${readyTranslations}/${totalTranslations} (each requires reviewState="ai_reviewed", rightsCleared=true, authorizedBy, authorizedAt, and matching approvalSha256).`
    );
  }
  if (readyNotes === totalNotes && totalNotes > 0) {
    passed.push(`All ${totalNotes} reading note layers are authorized, rights-cleared, and hash-sealed.`);
  } else if (totalNotes > 0) {
    blockers.push(
      `Reading note layers ready for ai-working release: ${readyNotes}/${totalNotes} (each requires reviewState="ai_reviewed", rightsCleared=true, authorizedBy, authorizedAt, and matching approvalSha256).`
    );
  }
  if (draftLabelCount > 0) {
    blockers.push(
      `${draftLabelCount} translation layer(s) still use private draft labels ("English draft" / "हिन्दी प्रारूप"); replace with public AI-working labels before sealing.`
    );
  }
  if (wrongStateCount > 0) {
    blockers.push(`${wrongStateCount} layer(s) use human reviewState="approved" inside an ai-working candidate.`);
  }

  // Shared Chapter 9 bilingual completeness gate (partial editions still supported on other chapters)
  const completeness = evaluateChapterCompleteness(
    { ...chapterData, editionTier: "ai-working" },
    { allowTestFixtures: false, enforceChapter9Bilingual: true }
  );
  if (completeness.complete) {
    passed.push(
      chapterData.chapter === 9
        ? "Chapter 9 bilingual completeness verified (89 groups, 177 lines, 16 passages, 29 units, 16+16 translations, 16+16 notes, both frames, coverage=complete)."
        : "Zero withheld, draft, or uncleared layers found."
    );
  } else {
    for (const err of completeness.errors) {
      if (!err.startsWith("Passage ") || readyTranslations === totalTranslations) {
        blockers.push(err);
      }
    }
  }

  const serialized = JSON.stringify(chapterData);
  if (PRIVATE_LEAK_RE.test(serialized)) {
    blockers.push("Candidate JSON contains a private filesystem path, file:// URI, or credential-like string.");
  } else {
    passed.push("Zero private paths or credential-like strings found in candidate JSON.");
  }

  const extraStructuralErrors = structCheck.errors.filter(
    (err) => !blockers.some((b) => err.includes(b.slice(0, 24)))
  );
  for (const err of extraStructuralErrors) {
    if (!err.includes("editionTier") && !err.includes("ownerAuthorization") && !err.includes("aiDisclosure")) {
      blockers.push(`Structural validation: ${err}`);
    }
  }

  const authSummary = evaluateOwnerAuthorizationDecision(chapterData);
  const ready = blockers.length === 0 && authSummary.authorized && structCheck.valid && completeness.complete;

  return {
    ready,
    target,
    file: fileLabel,
    chapter: chapterData.chapter,
    editionTier: tier,
    counts: {
      verses: (chapterData.verses ?? []).length,
      lines: (chapterData.verses ?? []).reduce((acc, v) => acc + (v.lines ?? []).length, 0),
      passages: (chapterData.passages ?? []).length,
      units: (chapterData.passages ?? []).reduce(
        (acc, p) => acc + (Array.isArray(p.sections) && p.sections.length > 0 ? p.sections.length : 1),
        0
      ),
      translationsReady: `${readyTranslations}/${totalTranslations}`,
      notesReady: `${readyNotes}/${totalNotes}`
    },
    currentHashes: {
      sourceSha256: computedSourceSha,
      ownerAuthorizationSha256: computeOwnerAuthorizationHash(chapterData)
    },
    passed,
    blockers,
    warnings
  };
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  const repoRoot = process.cwd();
  const fullPath = path.resolve(repoRoot, opts.file);

  if (!existsSync(fullPath)) {
    console.error(`Candidate file not found: ${opts.file}`);
    process.exit(1);
  }

  const edition = JSON.parse(readFileSync(path.join(repoRoot, "content/edition.json"), "utf8"));
  const chapterMap = JSON.parse(readFileSync(path.join(repoRoot, "content/chapter-map.json"), "utf8"));
  const chapterData = JSON.parse(readFileSync(fullPath, "utf8"));

  const report = assessAiWorkingCandidate(chapterData, edition, chapterMap, {
    fileLabel: path.relative(repoRoot, fullPath) || path.basename(fullPath),
    target: opts.target
  });

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`AI-Working Edition Candidate Audit: ${report.file} (Chapter ${report.chapter}, target=${report.target})`);
    console.log(`Ready for opt-in Model B release: ${report.ready ? "YES" : "NO (BLOCKED)"}`);
    console.log(
      `Counts: ${report.counts.verses} verses, ${report.counts.lines} lines, ${report.counts.passages} passages, ` +
        `${report.counts.units} units, translations ${report.counts.translationsReady}, notes ${report.counts.notesReady}`
    );
    console.log(`Current sourceSha256: ${report.currentHashes.sourceSha256}`);
    console.log(`Current ownerAuthorizationSha256: ${report.currentHashes.ownerAuthorizationSha256}`);
    if (report.passed.length > 0) {
      console.log("\nPassed checks:");
      for (const item of report.passed) console.log(`  [PASS] ${item}`);
    }
    if (report.blockers.length > 0) {
      console.log("\nMissing / blocking items (no files modified):");
      for (const item of report.blockers) console.log(`  [BLOCK] ${item}`);
    }
    if (report.warnings.length > 0) {
      console.log("\nWarnings:");
      for (const item of report.warnings) console.log(`  [WARN] ${item}`);
    }
  }

  if (!report.ready) {
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isDirectRun) {
  main();
}
