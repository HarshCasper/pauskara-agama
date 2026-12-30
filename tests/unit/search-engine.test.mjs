import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { loadSiteData } from "../../scripts/lib/content-loader.mjs";
import { buildSearchIndexPayload } from "../../scripts/lib/search-index.mjs";
import { hydrateSearchIndex, runSearch } from "../../src/assets/js/search-core.js";

const repoRoot = path.resolve(process.cwd());
const siteData = loadSiteData({ repoRoot, env: { BUILD_MODE: "preview" } });
const index = hydrateSearchIndex(buildSearchIndexPayload(siteData));

test("exact reference formats 9.2, ९.२, 09:02, 9 2 resolve to verse 9.2", () => {
  for (const query of ["9.2", "९.२", "09:02", "9 2"]) {
    const out = runSearch(query, index);
    assert.equal(out.referenceError, null, `unexpected error for ${query}`);
    assert.equal(out.results.length, 1);
    assert.equal(out.results[0].url, "/vidyapada/9/#v2");
  }
});

test("exact line 9.3b resolves to #v3b and nonexistent 9.3z returns unavailable_line error", () => {
  const validLine = runSearch("9.3b", index);
  assert.equal(validLine.referenceError, null);
  assert.equal(validLine.results.length, 1);
  assert.equal(validLine.results[0].url, "/vidyapada/9/#v3b");
  assert.equal(validLine.results[0].citation, "9.3b");

  const missingLine = runSearch("9.3z", index);
  assert.equal(missingLine.results.length, 0);
  assert.equal(missingLine.referenceError?.code, "unavailable_line");
  assert.equal(missingLine.referenceError?.availableLines, "9.3a, 9.3b");
});

test("unavailable chapter and verse report errors without jumping silently", () => {
  const ch1 = runSearch("1.1", index);
  assert.equal(ch1.results.length, 0);
  assert.equal(ch1.referenceError?.code, "unavailable_chapter");
  assert.ok(ch1.referenceError?.availableChapters.includes("9"));

  const v99 = runSearch("9.99", index);
  assert.equal(v99.results.length, 0);
  assert.equal(v99.referenceError?.code, "unavailable_verse");
  assert.equal(v99.referenceError?.availableRange, "9.1–9.5");
});

test("pramana, pramāṇa, and प्रमाण match chapter 9 and verse 9.2 with concise labels", () => {
  for (const query of ["pramana", "pramāṇa", "प्रमाण"]) {
    const out = runSearch(query, index);
    assert.ok(out.results.length >= 2, `expected hits for ${query}`);
    assert.ok(out.results.some((r) => r.url === "/vidyapada/9/#v2"));
    assert.equal(
      out.results.some((r) => (r.matchLabel || "").includes("Heading match (")),
      false,
      "search labels should stay concise without repetitive diagnostic strings"
    );
  }
});

test("Poshkara resolves via curated alias table", () => {
  const out = runSearch("Poshkara", index);
  assert.ok(out.results.length >= 1);
  assert.ok(out.results.some((r) => r.matchLabel.includes("Pauṣkara")));
});

test("Devanagari माया remains strictly distinct from मय", () => {
  const mayaLong = runSearch("माया", index);
  assert.ok(mayaLong.results.some((r) => r.url === "/vidyapada/9/#v4"));
  assert.equal(mayaLong.results.some((r) => r.url === "/vidyapada/9/#v5"), false);

  const mayaShort = runSearch("मय", index);
  assert.ok(mayaShort.results.some((r) => r.url === "/vidyapada/9/#v5"));
  assert.equal(mayaShort.results.some((r) => r.url === "/vidyapada/9/#v4"), false);
});

test("empty result returns empty array cleanly", () => {
  const out = runSearch("zzzznonexistentterm", index);
  assert.equal(out.referenceError, null);
  assert.equal(out.results.length, 0);
});

test("distinct verses 9.1 and 9.10 keep non-colliding line anchors v1a and v10a in search", () => {
  const stressData = loadSiteData({ repoRoot, env: { BUILD_MODE: "stress" } });
  const stressIndex = hydrateSearchIndex(buildSearchIndexPayload(stressData));

  const line41 = runSearch("4.1a", stressIndex);
  assert.equal(line41.results.length, 1);
  assert.equal(line41.results[0].url, "/vidyapada/4/#v1a");

  const line410 = runSearch("4.10a", stressIndex);
  assert.equal(line410.results.length, 1);
  assert.equal(line410.results[0].url, "/vidyapada/4/#v10a");
});
