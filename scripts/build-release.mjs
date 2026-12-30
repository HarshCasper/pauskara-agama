import { rmSync } from "node:fs";
import path from "node:path";
import { loadSiteData } from "./lib/content-loader.mjs";
import {
  createStagingDir,
  promoteStagingDir,
  resolveSafeOutputDir
} from "./lib/safe-output.mjs";
import { verifyReleaseOutput } from "./lib/release-verifier.mjs";
import { spawnEleventy } from "./lib/run-eleventy.mjs";

const repoRoot = process.cwd();

function main() {
  const env = { ...process.env, BUILD_MODE: "release" };
  let targetOutputDir;

  try {
    targetOutputDir = resolveSafeOutputDir(repoRoot, process.env.ELEVENTY_OUTPUT || "_site");
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  let siteData;
  try {
    siteData = loadSiteData({ repoRoot, env });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  const stagingDir = createStagingDir(targetOutputDir);

  try {
    const humanCount = siteData.readableChapters.filter((ch) => !ch.isAiWorking).length;
    const aiCount = siteData.readableChapters.filter((ch) => ch.isAiWorking).length;
    console.log(
      `Release validation passed (${humanCount} human-reviewed, ${aiCount} AI-assisted working edition chapter(s)). Building staged output...`
    );
    const result = spawnEleventy([`--output=${stagingDir}`], {
      repoRoot,
      env,
      stdio: "inherit"
    });
    if (result.status !== 0) {
      throw new Error(`Eleventy exited with status ${result.status ?? 1}.`);
    }

    verifyReleaseOutput(stagingDir, siteData);
    promoteStagingDir(stagingDir, targetOutputDir);
    console.log(`Release output verified and promoted to ${path.relative(repoRoot, targetOutputDir)}.`);
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    console.error(error.message);
    process.exit(1);
  }
}

main();
