import { rmSync } from "node:fs";
import path from "node:path";
import {
  createStagingDir,
  promoteStagingDir,
  resolveSafeOutputDir
} from "./lib/safe-output.mjs";
import { spawnEleventy } from "./lib/run-eleventy.mjs";

export function runEditorialBuild({
  repoRoot = process.cwd(),
  rawOutput = process.env.ELEVENTY_OUTPUT || "_site-editorial",
  allowedRoot = repoRoot,
  env = process.env,
  quiet = false
} = {}) {
  const targetOutputDir = resolveSafeOutputDir(repoRoot, rawOutput, { allowedRoot });
  const stagingDir = createStagingDir(targetOutputDir);
  const buildEnv = { ...env, BUILD_MODE: "editorial" };

  try {
    const res = spawnEleventy([`--output=${stagingDir}`], {
      repoRoot,
      env: buildEnv,
      encoding: "utf8",
      stdio: quiet ? "pipe" : "inherit"
    });
    if (res.status !== 0) {
      const detail = [res.stderr, res.stdout].filter(Boolean).join("\n").trim();
      throw new Error(detail || `Editorial Eleventy build failed with exit code ${res.status ?? 1}.`);
    }
    promoteStagingDir(stagingDir, targetOutputDir);
    return { outputDir: targetOutputDir };
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const { outputDir } = runEditorialBuild();
    console.log(`Editorial build completed cleanly in ${path.relative(process.cwd(), outputDir)}.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
