import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { auditPublicRepositoryPayload } from "./check-public-repo.mjs";
import { loadSiteData } from "./lib/content-loader.mjs";
import { resolveReleaseTarget } from "./lib/release-policy.mjs";
import { verifyReleaseOutput } from "./lib/release-verifier.mjs";
import { spawnEleventy } from "./lib/run-eleventy.mjs";

function main() {
  const repoRoot = process.cwd();
  const env = { ...process.env, BUILD_MODE: "release" };

  let target;
  try {
    target = resolveReleaseTarget(env);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  const payloadReport = auditPublicRepositoryPayload({
    repoRoot,
    chaptersDir: env.RELEASE_CHAPTERS_DIR || null,
    glossaryPath: env.RELEASE_GLOSSARY_PATH || null,
    env
  });
  if (!payloadReport.ok) {
    console.error(`Release dry-run blocked during payload audit (target=${target}):`);
    for (const err of payloadReport.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  let siteData;
  try {
    siteData = loadSiteData({ repoRoot, env });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-release-dryrun-"));
  const outDir = path.join(tmpRoot, "_site-dryrun");

  try {
    const res = spawnEleventy([`--output=${outDir}`], {
      repoRoot,
      env,
      encoding: "utf8",
      stdio: "pipe"
    });
    if (res.status !== 0) {
      throw new Error(`Eleventy dry-run failed (exit ${res.status}):\n${res.stdout}\n${res.stderr}`);
    }

    verifyReleaseOutput(outDir, siteData);

    const summary = {
      dryRun: "PASS",
      target,
      origin: siteData.origin,
      pathPrefix: siteData.pathPrefix,
      allowAiWorking: siteData.allowAiWorking,
      chapters: siteData.readableChapters.map((ch) => ({
        chapter: ch.number,
        editionTier: ch.editionTier,
        coverage: ch.coverage,
        verses: ch.verseCount,
        lines: ch.lineJumpItems.length,
        translations: ch.capabilities.availableTranslations,
        canonicalUrl: ch.canonicalUrl
      })),
      sitemapUrlCount: siteData.sitemapUrls.length,
      outputWrittenToWorkspace: false
    };
    console.log(JSON.stringify(summary, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main();
