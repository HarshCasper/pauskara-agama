import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync
} from "node:fs";
import path from "node:path";

const PROTECTED_TOP_DIRS = new Set([
  ".git",
  ".github",
  "content",
  "docs",
  "drafts",
  "fixtures",
  "node_modules",
  "scripts",
  "src",
  "tests"
]);

const NON_GENERATED_MARKERS = ["package.json", ".git", "eleventy.config.mjs"];

function isGeneratedDirName(name) {
  return name === "_site" || /^_site-[a-z0-9-]+$/i.test(name);
}

function isSubpath(parentDir, candidatePath) {
  const relative = path.relative(parentDir, candidatePath);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function checkAncestorsForSymlinks(rootDir, targetPath) {
  const rel = path.relative(rootDir, targetPath);
  const parts = rel.split(path.sep).filter(Boolean);
  let cursor = rootDir;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) {
      throw new Error(`Unsafe output path "${targetPath}": symlink component at "${cursor}".`);
    }
  }
}

function checkNoSourceMarkers(dirPath) {
  if (!existsSync(dirPath)) {
    return;
  }
  for (const marker of NON_GENERATED_MARKERS) {
    if (existsSync(path.join(dirPath, marker))) {
      throw new Error(
        `Refusing to replace "${dirPath}": contains non-generated project marker "${marker}".`
      );
    }
  }
}

export function resolveSafeOutputDir(repoRoot, rawTarget = "_site", { allowedRoot = repoRoot } = {}) {
  const realRoot = realpathSync(path.resolve(allowedRoot));
  const resolved = path.resolve(realRoot, rawTarget || "_site");

  if (resolved === realRoot || !isSubpath(realRoot, resolved)) {
    throw new Error(
      `Unsafe output directory "${rawTarget}": target must be a dedicated generated directory inside "${realRoot}".`
    );
  }

  checkAncestorsForSymlinks(realRoot, resolved);

  const relParts = path.relative(realRoot, resolved).split(path.sep).filter(Boolean);
  if (relParts.length === 0 || PROTECTED_TOP_DIRS.has(relParts[0])) {
    throw new Error(
      `Unsafe output directory "${rawTarget}": "${relParts[0]}" is a protected source directory.`
    );
  }

  const baseName = path.basename(resolved);
  const topName = relParts[0];
  if (!isGeneratedDirName(topName) && !isGeneratedDirName(baseName)) {
    throw new Error(
      `Unsafe output directory "${rawTarget}": must use "_site" or "_site-<name>".`
    );
  }

  checkNoSourceMarkers(resolved);
  return resolved;
}

export function createStagingDir(targetOutputDir) {
  const parentDir = path.dirname(targetOutputDir);
  mkdirSync(parentDir, { recursive: true });
  return mkdtempSync(path.join(parentDir, ".release-stage-"));
}

export function promoteStagingDir(stagingDir, targetOutputDir) {
  checkNoSourceMarkers(targetOutputDir);
  const backupDir = `${targetOutputDir}.old-${Date.now()}`;
  const hadExisting = existsSync(targetOutputDir);

  if (hadExisting) {
    renameSync(targetOutputDir, backupDir);
  }
  try {
    renameSync(stagingDir, targetOutputDir);
  } catch (error) {
    if (hadExisting && existsSync(backupDir) && !existsSync(targetOutputDir)) {
      renameSync(backupDir, targetOutputDir);
    }
    throw error;
  }
  if (hadExisting) {
    rmSync(backupDir, { recursive: true, force: true });
  }
}
