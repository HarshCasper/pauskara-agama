import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  evaluateOwnerAuthorizationDecision,
  resolveEditionTier
} from "./lib/approval-hash.mjs";
import {
  evaluateChapterCompleteness,
  evaluateDistributionScopeForTarget,
  resolveReleaseTarget
} from "./lib/release-policy.mjs";
import { validateChapter, validateChapterFileSet, validateChapterMap } from "./lib/validator.mjs";
import { validateGlossaryPayload } from "./lib/glossary-loader.mjs";

const STRAY_SITE_DIR_IGNORE = new Set([
  "_site",
  "_site-preview",
  "_site-stress",
  "_site-editorial",
  "_site-verify"
]);

function parseArgs(argv) {
  const opts = {
    chaptersDir: null,
    target: null,
    json: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--chapters-dir") {
      opts.chaptersDir = argv[i + 1] ?? "";
      i += 1;
    } else if (arg.startsWith("--chapters-dir=")) {
      opts.chaptersDir = arg.slice("--chapters-dir=".length);
    } else if (arg === "--target") {
      opts.target = argv[i + 1] ?? "";
      i += 1;
    } else if (arg.startsWith("--target=")) {
      opts.target = arg.slice("--target=".length);
    } else {
      throw new Error(
        `Unknown option "${arg}". Usage: node scripts/check-public-repo.mjs [--chapters-dir <dir>] [--target github-pages|website-only|custom-verified-host] [--json]`
      );
    }
  }
  return opts;
}

export function auditPublicRepositoryPayload({
  repoRoot = process.cwd(),
  chaptersDir = null,
  glossaryPath = null,
  env = process.env,
  targetOverride = null
} = {}) {
  const effectiveEnv = targetOverride ? { ...env, RELEASE_TARGET: targetOverride } : env;
  const target = resolveReleaseTarget(effectiveEnv);
  const errors = [];
  const checkedChapters = [];

  const edition = JSON.parse(readFileSync(path.join(repoRoot, "content/edition.json"), "utf8"));
  const chapterMap = JSON.parse(readFileSync(path.join(repoRoot, "content/chapter-map.json"), "utf8"));
  const mapCheck = validateChapterMap(chapterMap, edition);
  errors.push(...mapCheck.errors);

  const absChaptersDir = chaptersDir
    ? path.resolve(repoRoot, chaptersDir)
    : path.join(repoRoot, "content/chapters");

  const chapterFiles = existsSync(absChaptersDir)
    ? readdirSync(absChaptersDir)
        .filter((name) => name.endsWith(".json"))
        .sort()
        .map((name) => path.join(absChaptersDir, name))
    : [];

  const records = chapterFiles.map((filePath) => ({
    filePath,
    fileLabel: path.relative(repoRoot, filePath) || path.basename(filePath),
    data: JSON.parse(readFileSync(filePath, "utf8"))
  }));

  const setCheck = validateChapterFileSet(records, { requireCanonicalFilename: true });
  errors.push(...setCheck.errors);

  // Every chapter JSON inside content/chapters/ becomes public upon push, even if excluded from HTML.
  for (const rec of records) {
    const { data, fileLabel } = rec;
    const tier = resolveEditionTier(data);
    checkedChapters.push({ file: fileLabel, chapter: data.chapter, status: data.status, editionTier: tier });

    const structCheck = validateChapter(data, edition, chapterMap, {
      fileLabel,
      enforceProductionNoTestOnly: true
    });
    errors.push(...structCheck.errors);

    if (data.status !== "published") {
      errors.push(
        `${fileLabel}: status="${data.status}" cannot be placed in public repository chapters directory; keep drafts in ignored drafts/chapters/.`
      );
      continue;
    }

    if (tier === "ai-working") {
      const authCheck = evaluateOwnerAuthorizationDecision(data);
      for (const err of authCheck.errors) {
        errors.push(`${fileLabel}: ${err}`);
      }
      const scopeCheck = evaluateDistributionScopeForTarget(
        data.ownerAuthorization?.distributionScope,
        target,
        data.chapter
      );
      if (!scopeCheck.allowed) {
        errors.push(`${fileLabel}: ${scopeCheck.error}`);
      }
      const compCheck = evaluateChapterCompleteness(data, {
        allowTestFixtures: false,
        enforceChapter9Bilingual: true
      });
      for (const err of compCheck.errors) {
        errors.push(`${fileLabel}: ${err}`);
      }
    } else if (data.review?.state !== "approved" || data.review?.rightsCleared !== true) {
      errors.push(
        `${fileLabel}: human-reviewed chapter in public chapters directory must have review.state="approved" and rightsCleared=true.`
      );
    }
  }

  // Audit public glossary payload (canonical content/glossary.json or explicit RELEASE_GLOSSARY_PATH)
  const resolvedGlossaryPath = glossaryPath
    ? path.resolve(repoRoot, glossaryPath)
    : env.RELEASE_GLOSSARY_PATH
      ? path.resolve(repoRoot, env.RELEASE_GLOSSARY_PATH)
      : path.join(repoRoot, "content/glossary.json");
  if (existsSync(resolvedGlossaryPath)) {
    const fileLabel = path.relative(repoRoot, resolvedGlossaryPath) || path.basename(resolvedGlossaryPath);
    const gCheck = validateGlossaryPayload(JSON.parse(readFileSync(resolvedGlossaryPath, "utf8")), {
      fileLabel,
      enforceReleaseSafety: true,
      target,
      allowAiWorking: true,
      requireAiOptIn: false,
      allowTestFixtures: false
    });
    errors.push(...gCheck.errors);
  } else if (glossaryPath || env.RELEASE_GLOSSARY_PATH) {
    errors.push(`Configured glossary path does not exist: ${glossaryPath || env.RELEASE_GLOSSARY_PATH}`);
  }

  // Flag stray unignored _site-* build directories at repository root before staging
  if (existsSync(repoRoot)) {
    for (const entry of readdirSync(repoRoot)) {
      if (entry.startsWith("_site") && !STRAY_SITE_DIR_IGNORE.has(entry)) {
        errors.push(
          `Stray generated directory "${entry}" exists at repository root outside .gitignore; remove it before staging.`
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    target,
    chaptersDir: path.relative(repoRoot, absChaptersDir) || ".",
    checkedChapters,
    errors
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

  let report;
  try {
    report = auditPublicRepositoryPayload({
      repoRoot: process.cwd(),
      chaptersDir: opts.chaptersDir,
      targetOverride: opts.target
    });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.ok) {
    console.log(
      `Pre-push payload check passed (target=${report.target}, ${report.checkedChapters.length} chapter file(s) in ${report.chaptersDir}).`
    );
  } else {
    console.error(`Pre-push payload check FAILED (target=${report.target}):`);
    for (const err of report.errors) {
      console.error(`  - ${err}`);
    }
  }

  if (!report.ok) {
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isDirectRun) {
  main();
}
