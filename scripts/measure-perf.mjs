import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { performance } from "node:perf_hooks";
import { hydrateSearchIndex, runSearch } from "../src/assets/js/search-core.js";

const repoRoot = process.cwd();

function measureFile(relPath) {
  const absPath = path.join(repoRoot, relPath);
  const raw = readFileSync(absPath);
  const gz = gzipSync(raw);
  return { file: relPath, rawBytes: raw.length, gzipBytes: gz.length };
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

function benchmarkQueries(indexPath, queries, runs = 30) {
  const payload = JSON.parse(readFileSync(path.join(repoRoot, indexPath), "utf8"));
  const hydrateStart = performance.now();
  const hydrated = hydrateSearchIndex(payload);
  const hydrateMs = performance.now() - hydrateStart;

  // Warm up JIT
  for (const q of queries) {
    runSearch(q, hydrated);
  }

  const timings = {};
  for (const q of queries) {
    const start = performance.now();
    let count = 0;
    for (let i = 0; i < runs; i += 1) {
      count = runSearch(q, hydrated).results.length;
    }
    const avgMs = (performance.now() - start) / runs;
    timings[q] = { avgMs: Number(avgMs.toFixed(3)), matches: count };
  }

  return { entryCount: payload.entries.length, hydrateMs: Number(hydrateMs.toFixed(2)), timings };
}

function buildSynthetic976Index(stressPayload) {
  const baseEntries = stressPayload.entries;
  const entries = [];
  for (let rep = 0; rep < 6; rep += 1) {
    for (const entry of baseEntries) {
      entries.push({
        ...entry,
        g: `${entry.g}-r${rep}`,
        v: entry.v ? `${rep + 1}.${entry.v.split(".")[1] || 1}` : undefined,
        o: entry.o + rep * 1000000
      });
    }
  }
  return { ...stressPayload, entries: entries.slice(0, 1960) };
}

function main() {
  const assets = [
    measureFile("_site-preview/assets/css/main.css"),
    measureFile("_site-preview/assets/js/reader.js"),
    measureFile("_site-preview/assets/js/text-utils.js"),
    measureFile("_site-preview/assets/js/search.js"),
    measureFile("_site-preview/assets/js/search-core.js"),
    measureFile("_site-preview/assets/fonts/noto-serif-devanagari-regular.woff2"),
    measureFile("_site-preview/search-index.json"),
    measureFile("_site-stress/search-index.json")
  ];

  console.log("=== Asset Sizes ===");
  for (const a of assets) {
    console.log(
      `${a.file.padEnd(64)} raw=${formatKb(a.rawBytes).padStart(9)}  gzip=${formatKb(a.gzipBytes).padStart(9)}`
    );
  }

  const cssGzip = assets[0].gzipBytes;
  const readerJsGzip = assets[1].gzipBytes + assets[2].gzipBytes;
  const searchJsGzip = assets[3].gzipBytes + assets[4].gzipBytes;
  const stressIndexGzip = assets[7].gzipBytes;

  console.log("\n=== Budget Summary ===");
  console.log(`Initial reading CSS (gzip):     ${formatKb(cssGzip)} / 20.00 KB budget`);
  console.log(`Initial reading JS (gzip):      ${formatKb(readerJsGzip)} / 15.00 KB budget`);
  console.log(`Deferred search JS (gzip):      ${formatKb(searchJsGzip)}`);
  console.log(`Stress search index (gzip):     ${formatKb(stressIndexGzip)} / 200.00 KB budget`);

  const stressPayload = JSON.parse(readFileSync(path.join(repoRoot, "_site-stress/search-index.json"), "utf8"));
  const projected976 = buildSynthetic976Index(stressPayload);
  const projectedRaw = Buffer.from(JSON.stringify(projected976), "utf8");
  const projectedGz = gzipSync(projectedRaw);
  console.log(
    `Projected ~976-verse index:     raw=${formatKb(projectedRaw.length)}  gzip=${formatKb(projectedGz.length)} / 200.00 KB budget`
  );

  const queries = ["9.2", "९.२", "pramana", "प्रमाण", "Poshkara", "माया"];
  console.log("\n=== Warm Search Query Latency (Node, stress fixture 170+ verses) ===");
  const stressBench = benchmarkQueries("_site-stress/search-index.json", queries);
  console.log(`Entries: ${stressBench.entryCount}, one-time hydrate: ${stressBench.hydrateMs} ms`);
  for (const [q, info] of Object.entries(stressBench.timings)) {
    console.log(`  "${q}": ${info.avgMs} ms avg (${info.matches} hits)`);
  }

  const hydrated976 = hydrateSearchIndex(projected976);
  const start976 = performance.now();
  const hits976 = runSearch("pramana", hydrated976).results.length;
  const ms976 = (performance.now() - start976).toFixed(2);
  console.log(`\nProjected ~976-verse warm query "pramana": ${ms976} ms (${hits976} hits)`);
}

main();
