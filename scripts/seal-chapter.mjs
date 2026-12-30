import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  ALLOWED_DISTRIBUTION_SCOPES,
  computeIastLinesHash,
  computeOwnerAuthorizationHash,
  computePassageLayerHash,
  computeSingleLineIastHash,
  computeSourceLinesHash,
  isSafeEvidenceRef,
  resolveEditionTier
} from "./lib/approval-hash.mjs";
import {
  ALLOWED_RELEASE_TARGETS,
  evaluateChapterCompleteness,
  evaluateDistributionScopeForTarget
} from "./lib/release-policy.mjs";
import { validateChapter } from "./lib/validator.mjs";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function usageError(message) {
  const usage =
    "Usage:\n" +
    "  Print hashes (read-only):  node scripts/seal-chapter.mjs <chapter.json>\n" +
    "  Apply hashes to separate already-authorized candidate:\n" +
    "    node scripts/seal-chapter.mjs <input.json> --apply --out <dest.json> [--target github-pages|website-only|custom-verified-host] [--dry-run]\n" +
    "    node scripts/seal-chapter.mjs <candidate.json> --apply --in-place [--target github-pages|website-only|custom-verified-host] [--dry-run]";
  return new Error(message ? `${message}\n${usage}` : usage);
}

function parseCliArgs(argv) {
  const opts = {
    input: null,
    apply: false,
    inPlace: false,
    out: null,
    dryRun: false,
    target: "github-pages"
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") {
      opts.apply = true;
    } else if (arg === "--in-place") {
      opts.inPlace = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--out") {
      opts.out = argv[i + 1] ?? "";
      i += 1;
    } else if (arg.startsWith("--out=")) {
      opts.out = arg.slice("--out=".length);
    } else if (arg === "--target") {
      opts.target = argv[i + 1] ?? "";
      i += 1;
    } else if (arg.startsWith("--target=")) {
      opts.target = arg.slice("--target=".length);
    } else if (arg.startsWith("--")) {
      throw usageError(`Unsupported flag "${arg}".`);
    } else if (!opts.input) {
      opts.input = arg;
    } else {
      throw usageError(`Unexpected extra argument "${arg}".`);
    }
  }
  if (!opts.input) {
    throw usageError("Missing required chapter JSON path.");
  }
  if (!ALLOWED_RELEASE_TARGETS.has(opts.target)) {
    throw usageError(`Invalid --target "${opts.target}".`);
  }
  if (opts.apply && !opts.out && !opts.inPlace) {
    throw usageError("--apply requires either --out <dest.json> or --in-place.");
  }
  if (opts.out && opts.inPlace) {
    throw usageError("Choose either --out <dest.json> or --in-place, not both.");
  }
  if ((opts.out || opts.inPlace || opts.dryRun) && !opts.apply) {
    throw usageError("--out, --in-place, and --dry-run require --apply.");
  }
  return opts;
}

export function computeChapterSeals(chapter) {
  const editionTier = resolveEditionTier(chapter);
  const lineIastHashes = {};
  for (const verse of chapter.verses ?? []) {
    for (const line of verse.lines ?? []) {
      if (line.iast) {
        lineIastHashes[line.id] = computeSingleLineIastHash(line.id, line.iast);
      }
    }
  }

  const passageLayerHashes = {};
  for (const passage of chapter.passages ?? []) {
    for (const tr of passage.translations ?? []) {
      passageLayerHashes[`${passage.id}:translation:${tr.lang}`] = computePassageLayerHash(passage, tr);
    }
    for (const [idx, note] of (passage.notes ?? []).entries()) {
      passageLayerHashes[`${passage.id}:note:${idx}:${note.lang}`] = computePassageLayerHash(passage, note);
    }
  }

  const result = {
    chapter: chapter.chapter,
    editionTier,
    sourceSha256: computeSourceLinesHash(chapter),
    iastSha256: computeIastLinesHash(chapter),
    lineIastHashes,
    passageLayerHashes
  };

  if (editionTier === "ai-working") {
    result.ownerAuthorizationSha256 = computeOwnerAuthorizationHash(chapter);
  }
  return result;
}

function checkPreSealAuthorizationMetadata(chapter, target) {
  const errors = [];
  const tier = resolveEditionTier(chapter);

  if (chapter.status !== "published") {
    errors.push(`Cannot apply release seals while status="${chapter.status}" (expected "published").`);
  }

  if (tier === "ai-working") {
    if (chapter.review?.state !== "ai_reviewed_owner_authorized") {
      errors.push('Cannot apply seals: review.state must already be "ai_reviewed_owner_authorized".');
    }
    if (chapter.review?.humanVerified !== false) {
      errors.push("Cannot apply seals: review.humanVerified must already be explicitly false.");
    }
    if (chapter.review?.rightsCleared !== true) {
      errors.push("Cannot apply seals: review.rightsCleared must already be true.");
    }
    const disc = chapter.aiDisclosure;
    if (!disc || disc.disclosed !== true || !disc.summaryEn?.trim() || !disc.summaryHi?.trim()) {
      errors.push("Cannot apply seals: aiDisclosure (disclosed=true, summaryEn, summaryHi) must already be present.");
    }
    const auth = chapter.ownerAuthorization;
    if (!auth || typeof auth !== "object") {
      errors.push("Cannot apply seals: ownerAuthorization must already be populated by the owner.");
    } else {
      if (!auth.authorizedBy?.trim()) errors.push("Cannot apply seals: ownerAuthorization.authorizedBy is missing.");
      if (!ISO_DATE_RE.test(String(auth.authorizedAt ?? ""))) {
        errors.push("Cannot apply seals: ownerAuthorization.authorizedAt must be YYYY-MM-DD.");
      }
      if (!ALLOWED_DISTRIBUTION_SCOPES.has(auth.distributionScope)) {
        errors.push(
          `Cannot apply seals: ownerAuthorization.distributionScope must be one of ${[...ALLOWED_DISTRIBUTION_SCOPES].join(", ")}.`
        );
      } else {
        const scopeCheck = evaluateDistributionScopeForTarget(auth.distributionScope, target, chapter.chapter);
        if (!scopeCheck.allowed) errors.push(scopeCheck.error);
      }
      if (!isSafeEvidenceRef(auth.evidenceRef)) {
        errors.push("Cannot apply seals: ownerAuthorization.evidenceRef must be a short opaque ID.");
      }
      if (auth.sourceRightsCleared !== true) {
        errors.push("Cannot apply seals: ownerAuthorization.sourceRightsCleared must already be true.");
      }
      if (auth.providerTermsCleared !== true) {
        errors.push("Cannot apply seals: ownerAuthorization.providerTermsCleared must already be true.");
      }
      if (auth.aiDisclosureConfirmed !== true) {
        errors.push("Cannot apply seals: ownerAuthorization.aiDisclosureConfirmed must already be true.");
      }
    }

    for (const passage of chapter.passages ?? []) {
      for (const tr of passage.translations ?? []) {
        if (tr.reviewState !== "ai_reviewed" || tr.rightsCleared !== true) {
          errors.push(
            `Cannot apply seals: passage ${passage.id} translation (${tr.lang}) is not already marked ai_reviewed + rightsCleared=true.`
          );
        }
        if (!tr.authorizedBy?.trim() || !ISO_DATE_RE.test(String(tr.authorizedAt ?? ""))) {
          errors.push(
            `Cannot apply seals: passage ${passage.id} translation (${tr.lang}) requires authorizedBy and YYYY-MM-DD authorizedAt.`
          );
        }
      }
      for (const note of passage.notes ?? []) {
        if (note.reviewState !== "ai_reviewed" || note.rightsCleared !== true) {
          errors.push(
            `Cannot apply seals: passage ${passage.id} note (${note.lang}) is not already marked ai_reviewed + rightsCleared=true.`
          );
        }
        if (!note.authorizedBy?.trim() || !ISO_DATE_RE.test(String(note.authorizedAt ?? ""))) {
          errors.push(
            `Cannot apply seals: passage ${passage.id} note (${note.lang}) requires authorizedBy and YYYY-MM-DD authorizedAt.`
          );
        }
      }
    }
  } else {
    if (chapter.review?.state !== "approved" || chapter.review?.rightsCleared !== true) {
      errors.push('Cannot apply seals: human-reviewed chapter requires review.state="approved" and rightsCleared=true.');
    }
    if (!chapter.review?.reviewedBy?.trim() || !ISO_DATE_RE.test(String(chapter.review?.reviewedAt ?? ""))) {
      errors.push("Cannot apply seals: human-reviewed chapter requires reviewedBy and YYYY-MM-DD reviewedAt.");
    }
  }

  return errors;
}

export function applySealsToAuthorizedChapter(chapterData, edition, chapterMap, { target = "github-pages" } = {}) {
  const preErrors = checkPreSealAuthorizationMetadata(chapterData, target);
  if (preErrors.length > 0) {
    throw new Error(`Refusing to apply seals without genuine authorization metadata:\n${preErrors.join("\n")}`);
  }

  const sealed = structuredClone(chapterData);
  const tier = resolveEditionTier(sealed);

  // Map ONLY cryptographic hash fields; never set or flip rights, clearance, scope, disclosure, or review flags.
  sealed.review.sourceSha256 = computeSourceLinesHash(sealed);

  if (sealed.iastApproval?.state === "approved" && sealed.iastApproval?.rightsCleared === true) {
    sealed.iastApproval.iastSha256 = computeIastLinesHash(sealed);
  }
  for (const verse of sealed.verses ?? []) {
    for (const line of verse.lines ?? []) {
      if (line.iast && line.iastReview?.state === "approved" && line.iastReview?.rightsCleared === true) {
        line.iastReview.iastSha256 = computeSingleLineIastHash(line.id, line.iast);
      }
    }
  }

  for (const passage of sealed.passages ?? []) {
    for (const tr of passage.translations ?? []) {
      const eligibleLayer =
        tier === "ai-working"
          ? tr.reviewState === "ai_reviewed" && tr.rightsCleared === true
          : tr.reviewState === "approved" && tr.rightsCleared === true;
      if (eligibleLayer) {
        tr.approvalSha256 = computePassageLayerHash(passage, tr);
      }
    }
    for (const note of passage.notes ?? []) {
      const eligibleLayer =
        tier === "ai-working"
          ? note.reviewState === "ai_reviewed" && note.rightsCleared === true
          : note.reviewState === "approved" && note.rightsCleared === true;
      if (eligibleLayer) {
        note.approvalSha256 = computePassageLayerHash(passage, note);
      }
    }
  }

  if (tier === "ai-working") {
    sealed.ownerAuthorization.authorizationSha256 = computeOwnerAuthorizationHash(sealed);
  }

  const structCheck = validateChapter(sealed, edition, chapterMap, {
    fileLabel: `chapter-${sealed.chapter}`,
    enforceProductionNoTestOnly: true
  });
  if (!structCheck.valid) {
    throw new Error(`Sealed chapter failed validation:\n${structCheck.errors.join("\n")}`);
  }

  if (tier === "ai-working") {
    const compCheck = evaluateChapterCompleteness(sealed, {
      allowTestFixtures: false,
      enforceChapter9Bilingual: true
    });
    if (!compCheck.complete) {
      throw new Error(`Sealed ai-working chapter failed completeness check:\n${compCheck.errors.join("\n")}`);
    }
  }

  return {
    sealed,
    hashes: computeChapterSeals(sealed)
  };
}

function isInsideDraftsDir(repoRoot, filePath) {
  const draftsRoot = path.resolve(repoRoot, "drafts") + path.sep;
  return path.resolve(filePath).startsWith(draftsRoot);
}

function main() {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  const repoRoot = process.cwd();
  const fullInput = path.resolve(repoRoot, opts.input);
  if (!existsSync(fullInput)) {
    console.error(`Chapter file not found: ${opts.input}`);
    process.exit(1);
  }

  const chapter = JSON.parse(readFileSync(fullInput, "utf8"));

  if (!opts.apply) {
    const hashes = computeChapterSeals(chapter);
    console.log(JSON.stringify({ file: opts.input, ...hashes }, null, 2));
    return;
  }

  const destPath = opts.out ? path.resolve(repoRoot, opts.out) : fullInput;
  if (isInsideDraftsDir(repoRoot, destPath)) {
    console.error("Refusing to write sealed publication JSON inside private drafts/ directory.");
    process.exit(1);
  }

  const edition = JSON.parse(readFileSync(path.join(repoRoot, "content/edition.json"), "utf8"));
  const chapterMap = JSON.parse(readFileSync(path.join(repoRoot, "content/chapter-map.json"), "utf8"));

  let applied;
  try {
    applied = applySealsToAuthorizedChapter(chapter, edition, chapterMap, { target: opts.target });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  if (!opts.dryRun) {
    mkdirSync(path.dirname(destPath), { recursive: true });
    writeFileSync(destPath, `${JSON.stringify(applied.sealed, null, 2)}\n`, "utf8");
  }

  console.log(
    JSON.stringify(
      {
        mode: opts.dryRun ? "dry-run" : "applied",
        input: opts.input,
        output: path.relative(repoRoot, destPath) || destPath,
        target: opts.target,
        chapter: applied.hashes.chapter,
        editionTier: applied.hashes.editionTier,
        sourceSha256: applied.hashes.sourceSha256,
        ownerAuthorizationSha256: applied.hashes.ownerAuthorizationSha256 ?? null,
        sealedLayerCount: Object.keys(applied.hashes.passageLayerHashes).length
      },
      null,
      2
    )
  );
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isDirectRun) {
  main();
}
