import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { computeSourceLinesHash } from "../../scripts/lib/approval-hash.mjs";
import { runEditorialBuild } from "../../scripts/build-editorial.mjs";
import { startEditorialServer } from "../../scripts/editorial-server.mjs";

const repoRoot = path.resolve(process.cwd());

function makeDraftChapter9({ summary, sa, iast }) {
  return {
    chapter: 9,
    slug: "9",
    status: "draft",
    coverage: "partial",
    sourceId: "pauskara-vidya-local-v2",
    review: { state: "unreviewed", rightsCleared: false, reviewedBy: null, reviewedAt: null },
    originalHeading: { sa: null, iast: null, verified: false },
    summary,
    editorialGaps: [],
    verses: [
      {
        id: "9.1",
        anchor: "v1",
        displayNumber: "9.1",
        kind: "verse",
        lines: [{ id: "9.1a", sa, iast, pages: [228] }]
      }
    ],
    passages: []
  };
}

function makeApprovedChapter9(sa) {
  const ch = {
    chapter: 9,
    slug: "9",
    status: "published",
    coverage: "partial",
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "approved",
      rightsCleared: true,
      reviewedBy: "Pilot Editor",
      reviewedAt: "2026-01-15",
      sourceSha256: ""
    },
    originalHeading: { sa: null, iast: null, verified: false },
    summary: "Approved canonical snapshot summary.",
    editorialGaps: [],
    verses: [
      {
        id: "9.1",
        anchor: "v1",
        displayNumber: "9.1",
        kind: "verse",
        lines: [{ id: "9.1a", sa, iast: null, pages: [228] }]
      }
    ],
    passages: []
  };
  ch.review.sourceSha256 = computeSourceLinesHash(ch);
  return ch;
}

async function waitForCondition(checkFn, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await checkFn()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error("Timed out waiting for editorial server update.");
}

test("editorial server refuses non-loopback host bindings", async () => {
  await assert.rejects(
    () => startEditorialServer({ repoRoot, host: "0.0.0.0", port: 0, quiet: true }),
    /Refusing to bind editorial server to non-loopback host/
  );
});

test("editorial server binds loopback only and handles create, edit, atomic replace, error stale banner, and deletion", async () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-ed-srv-"));
  const draftsDir = path.join(tmpRoot, "drafts");
  const canonicalDir = path.join(tmpRoot, "canonical");
  mkdirSync(draftsDir, { recursive: true });
  mkdirSync(canonicalDir, { recursive: true });

  const env = {
    ...process.env,
    EDITORIAL_CHAPTERS_DIR: draftsDir,
    RELEASE_CHAPTERS_DIR: canonicalDir,
    SITE_ORIGIN: "http://127.0.0.1",
    SITE_PATH_PREFIX: "/"
  };

  const server = await startEditorialServer({
    repoRoot,
    host: "127.0.0.1",
    port: 0,
    rawOutput: "_site-editorial",
    allowedRoot: tmpRoot,
    env,
    pollMs: 120,
    quiet: true
  });

  try {
    assert.equal(server.host, "127.0.0.1");

    // Static assets and noindex header load cleanly over 127.0.0.1
    const homeRes = await fetch(`${server.url}/`);
    assert.equal(homeRes.status, 200);
    assert.equal(homeRes.headers.get("x-robots-tag"), "noindex, nofollow");
    const cssRes = await fetch(`${server.url}/assets/css/main.css`);
    assert.equal(cssRes.status, 200);
    const fontRes = await fetch(`${server.url}/assets/fonts/noto-serif-devanagari-regular.woff2`);
    assert.equal(fontRes.status, 200);

    // Chapter 9 initially 404
    const initialCh9 = await fetch(`${server.url}/vidyapada/9/`);
    assert.equal(initialCh9.status, 404);

    // 1. Create draft 09.json (unmarked lines default to Draft line badge)
    const draftFile = path.join(draftsDir, "09.json");
    writeFileSync(
      draftFile,
      JSON.stringify(
        makeDraftChapter9({
          summary: "SUMMARY_ALPHA",
          sa: "मसौदा पङ्क्तिः प्रथम।",
          iast: "IAST_ALPHA"
        })
      )
    );

    await waitForCondition(async () => {
      const res = await fetch(`${server.url}/vidyapada/9/`);
      return res.status === 200;
    });

    const createdHtml = await (await fetch(`${server.url}/vidyapada/9/`)).text();
    assert.ok(createdHtml.includes("SUMMARY_ALPHA"));
    assert.ok(createdHtml.includes("IAST_ALPHA"));
    assert.ok(createdHtml.includes("Draft line"), "unmarked lines in draft chapter must get Draft line badge");
    const createdSearch = await (await fetch(`${server.url}/search-index.json`)).text();
    assert.ok(createdSearch.includes("IAST_ALPHA"));

    // 2. Edit line & IAST in place
    writeFileSync(
      draftFile,
      JSON.stringify(
        makeDraftChapter9({
          summary: "SUMMARY_ALPHA",
          sa: "मसौदा पङ्क्तिः द्वितीय।",
          iast: "IAST_BETA"
        })
      )
    );
    await waitForCondition(async () => {
      const text = await (await fetch(`${server.url}/vidyapada/9/`)).text();
      return text.includes("IAST_BETA");
    });
    assert.ok((await (await fetch(`${server.url}/search-index.json`)).text()).includes("IAST_BETA"));

    // 3. Atomic file replacement changing summary to SUMMARY_BETA
    const tmpSwap = path.join(draftsDir, ".09.json.tmp");
    writeFileSync(
      tmpSwap,
      JSON.stringify(
        makeDraftChapter9({
          summary: "SUMMARY_BETA",
          sa: "मसौदा पङ्क्तिः द्वितीय।",
          iast: "IAST_BETA"
        })
      )
    );
    renameSync(tmpSwap, draftFile);
    await waitForCondition(async () => {
      const text = await (await fetch(`${server.url}/vidyapada/9/`)).text();
      return text.includes("SUMMARY_BETA");
    });

    // 4. Write broken JSON -> server must visibly warn that output is stale
    writeFileSync(draftFile, "{ invalid json");
    await waitForCondition(() => server.getLastError() !== null);
    const staleRes = await fetch(`${server.url}/vidyapada/9/`);
    assert.equal(staleRes.headers.get("x-editorial-build-state"), "stale-error");
    const staleHtml = await staleRes.text();
    assert.ok(staleHtml.includes("editorial-stale-alert"));

    // 5. Delete broken draft -> rebuild succeeds cleanly and /vidyapada/9/ returns 404
    rmSync(draftFile);
    await waitForCondition(async () => {
      const res = await fetch(`${server.url}/vidyapada/9/`);
      return res.status === 404 && res.headers.get("x-editorial-build-state") === "fresh";
    });
    const afterDeleteSearch = await (await fetch(`${server.url}/search-index.json`)).text();
    assert.equal(afterDeleteSearch.includes("IAST_BETA"), false);

    // 6. With canonical approved snapshot present, deleting draft overlay reverts cleanly to approved snapshot
    writeFileSync(
      path.join(canonicalDir, "09.json"),
      JSON.stringify(makeApprovedChapter9("स्वीकृत मूल पङ्क्तिः।"))
    );
    writeFileSync(
      draftFile,
      JSON.stringify(
        makeDraftChapter9({
          summary: "OVERLAY_SUMMARY",
          sa: "अस्थायी मसौदा पङ्क्तिः।",
          iast: "OVERLAY_IAST"
        })
      )
    );
    await waitForCondition(async () => {
      const html = await (await fetch(`${server.url}/vidyapada/9/`)).text();
      return html.includes("OVERLAY_IAST");
    });

    rmSync(draftFile);
    await waitForCondition(async () => {
      const html = await (await fetch(`${server.url}/vidyapada/9/`)).text();
      return html.includes("स्वीकृत मूल पङ्क्तिः।") && !html.includes("OVERLAY_IAST");
    });
  } finally {
    await server.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("one-shot runEditorialBuild clears deleted draft HTML cleanly", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pa-ed-oneshot-"));
  const draftsDir = path.join(tmpRoot, "drafts");
  const emptyCanonical = path.join(tmpRoot, "canonical");
  mkdirSync(draftsDir, { recursive: true });
  mkdirSync(emptyCanonical, { recursive: true });

  const env = {
    ...process.env,
    EDITORIAL_CHAPTERS_DIR: draftsDir,
    RELEASE_CHAPTERS_DIR: emptyCanonical
  };

  try {
    const draftPath = path.join(draftsDir, "09.json");
    writeFileSync(
      draftPath,
      JSON.stringify(makeDraftChapter9({ summary: "One-shot", sa: "परीक्षण।", iast: "pariksan" }))
    );

    const first = runEditorialBuild({
      repoRoot,
      rawOutput: "_site-editorial",
      allowedRoot: tmpRoot,
      env,
      quiet: true
    });
    assert.equal(existsSync(path.join(first.outputDir, "vidyapada/9/index.html")), true);

    rmSync(draftPath);
    const second = runEditorialBuild({
      repoRoot,
      rawOutput: "_site-editorial",
      allowedRoot: tmpRoot,
      env,
      quiet: true
    });
    assert.equal(existsSync(path.join(second.outputDir, "vidyapada/9/index.html")), false);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
