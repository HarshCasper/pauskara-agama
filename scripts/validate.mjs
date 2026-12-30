import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import {
  validateChapter,
  validateChapterFileSet,
  validateChapterMap
} from "./lib/validator.mjs";

const repoRoot = process.cwd();

function readJson(relPath) {
  return JSON.parse(readFileSync(path.join(repoRoot, relPath), "utf8"));
}

function validateDirectory(relDir, edition, chapterMap, { enforceProductionNoTestOnly = false } = {}) {
  const absDir = path.join(repoRoot, relDir);
  if (!existsSync(absDir)) {
    return { count: 0, errors: [], warnings: [] };
  }
  const files = readdirSync(absDir)
    .filter((name) => name.endsWith(".json"))
    .sort();

  const records = files.map((file) => ({
    filePath: path.join(absDir, file),
    fileLabel: `${relDir}/${file}`,
    data: JSON.parse(readFileSync(path.join(absDir, file), "utf8"))
  }));

  const errors = [];
  const warnings = [];

  const setCheck = validateChapterFileSet(records, { requireCanonicalFilename: true });
  errors.push(...setCheck.errors);

  for (const record of records) {
    const result = validateChapter(record.data, edition, chapterMap, {
      fileLabel: record.fileLabel,
      enforceProductionNoTestOnly
    });
    errors.push(...result.errors);
    warnings.push(...result.warnings);
  }

  return { count: files.length, errors, warnings };
}

function main() {
  const edition = readJson("content/edition.json");
  const chapterMap = readJson("content/chapter-map.json");
  const mapResult = validateChapterMap(chapterMap, edition);

  const allErrors = [...mapResult.errors];
  const allWarnings = [];
  const directories = [
    { dir: "content/chapters", enforceProductionNoTestOnly: true },
    { dir: "drafts/chapters", enforceProductionNoTestOnly: false },
    { dir: "fixtures/preview/chapters", enforceProductionNoTestOnly: false },
    { dir: "fixtures/stress/chapters", enforceProductionNoTestOnly: false },
    { dir: "fixtures/release-test/chapters", enforceProductionNoTestOnly: false }
  ];

  const counts = {};
  for (const item of directories) {
    const result = validateDirectory(item.dir, edition, chapterMap, {
      enforceProductionNoTestOnly: item.enforceProductionNoTestOnly
    });
    counts[item.dir] = result.count;
    allErrors.push(...result.errors);
    allWarnings.push(...result.warnings);
  }

  for (const warn of allWarnings) {
    console.warn(`WARN: ${warn}`);
  }

  if (allErrors.length > 0) {
    console.error("Validation failed:");
    for (const err of allErrors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log("Content validation passed.");
  for (const [dir, count] of Object.entries(counts)) {
    console.log(`  ${dir}: ${count} chapter file(s)`);
  }
}

main();
