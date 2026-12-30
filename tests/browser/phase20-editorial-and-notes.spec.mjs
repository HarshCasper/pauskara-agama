import { test, expect } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startEditorialServer } from "../../scripts/editorial-server.mjs";

const repoRoot = process.cwd();

function makeBilingualEditorialFixture() {
  return {
    chapter: 9,
    slug: "9",
    status: "draft",
    coverage: "partial",
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "unreviewed",
      rightsCleared: false,
      reviewedBy: null,
      reviewedAt: null,
      sourceSha256: null
    },
    originalHeading: { sa: "९ प्रमाण पटलः", iast: null, pages: [228], verified: false },
    colophon: { sa: "प्रमाण पटलः समाप्तः", iast: null, pages: [244], verified: false },
    summary: "Synthetic bilingual editorial regression fixture.",
    editorialGaps: [],
    verses: [
      {
        id: "9.1",
        anchor: "v1",
        displayNumber: "9.1",
        kind: "verse",
        lines: [
          { id: "9.1a", sa: "प्रथम पङ्क्तिः ९.१अ।", iast: null, pages: [228] },
          { id: "9.1b", sa: "द्वितीय पङ्क्तिः ९.१ब॥", iast: null, pages: [228] }
        ]
      }
    ],
    passages: [
      {
        id: "9-p01",
        from: "9.1a",
        to: "9.1b",
        speaker: "sages",
        sections: [
          { id: "9-p01__1", from: "9.1a", to: "9.1a" },
          { id: "9-p01__2", from: "9.1b", to: "9.1b" }
        ],
        translations: [
          {
            lang: "en",
            label: "English draft",
            text: "English section one.\n\nEnglish section two.",
            provenance: "phase20-browser-test",
            contributor: "Test Suite",
            reviewState: "draft",
            rightsCleared: false
          },
          {
            lang: "hi",
            label: "हिन्दी प्रारूप",
            text: "हिन्दी अनुभाग एक।\n\nहिन्दी अनुभाग दो।",
            provenance: "phase20-browser-test",
            contributor: "Test Suite",
            reviewState: "draft",
            rightsCleared: false
          }
        ],
        notes: [
          {
            lang: "en",
            label: "Editorial note (English)",
            text: "UniqueEnglishNoteKeyword for search reveal check.",
            provenance: "phase20-browser-test",
            contributor: "Test Suite",
            reviewState: "draft",
            rightsCleared: false
          },
          {
            lang: "hi",
            label: "संपादकीय टिप्पणी (हिन्दी)",
            text: "अद्वितीयहिन्दीटिप्पणी खोज परीक्षण के लिए।",
            provenance: "phase20-browser-test",
            contributor: "Test Suite",
            reviewState: "draft",
            rightsCleared: false
          }
        ]
      }
    ]
  };
}

async function countVisibleLayers(page) {
  return page.evaluate(() => {
    const visible = (sel) =>
      [...document.querySelectorAll(sel)].filter((el) => el.offsetHeight > 0).length;
    const ariaHiddenCount = (sel) =>
      [...document.querySelectorAll(sel)].filter((el) => el.getAttribute("aria-hidden") === "true").length;
    return {
      enTrans: visible(".layer-translation.layer-trans-en"),
      hiTrans: visible(".layer-translation.layer-trans-hi"),
      enNotes: visible(".reading-note.layer-note-en"),
      hiNotes: visible(".reading-note.layer-note-hi"),
      enNotesAriaHidden: ariaHiddenCount(".reading-note.layer-note-en"),
      hiNotesAriaHidden: ariaHiddenCount(".reading-note.layer-note-hi"),
      sanskritLines: visible(".sanskrit-line")
    };
  });
}

test.describe("Phase 20 editorial language-note filtering, heading/colophon, and search reveal", () => {
  let tmpDir;
  let server;

  test.beforeAll(async () => {
    tmpDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "pa-p20-ed-")));
    const draftsDir = path.join(tmpDir, "drafts");
    const emptyRelDir = path.join(tmpDir, "empty-release");
    mkdirSync(draftsDir, { recursive: true });
    mkdirSync(emptyRelDir, { recursive: true });
    writeFileSync(
      path.join(draftsDir, "09.json"),
      JSON.stringify(makeBilingualEditorialFixture(), null, 2)
    );
    server = await startEditorialServer({
      repoRoot,
      host: "127.0.0.1",
      port: 0,
      rawOutput: path.join(tmpDir, "_site-editorial"),
      allowedRoot: tmpDir,
      env: {
        ...process.env,
        EDITORIAL_CHAPTERS_DIR: draftsDir,
        RELEASE_CHAPTERS_DIR: emptyRelDir
      },
      quiet: true
    });
  });

  test.afterAll(async () => {
    if (server) {
      await server.close();
    }
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("filters editorial notes across all four display modes, updates aria-hidden, and persists preference", async ({
    page
  }) => {
    await page.goto(`${server.url}/vidyapada/9/`);

    // Heading & colophon present with dynamic metadata page citations
    await expect(page.locator(".chapter-original-heading")).toContainText("९ प्रमाण पटलः");
    await expect(page.locator(".chapter-original-heading")).toContainText("PDF p. 228");
    await expect(page.locator(".chapter-colophon")).toContainText("प्रमाण पटलः समाप्तः");
    await expect(page.locator(".chapter-colophon")).toContainText("PDF p. 244");

    // Default mode: English only
    let counts = await countVisibleLayers(page);
    expect(counts.enTrans).toBe(1);
    expect(counts.hiTrans).toBe(0);
    expect(counts.enNotes).toBe(1);
    expect(counts.hiNotes).toBe(0);
    expect(counts.enNotesAriaHidden).toBe(0);
    expect(counts.hiNotesAriaHidden).toBe(1);
    expect(counts.sanskritLines).toBe(2);

    // Switch to Hindi mode
    await page.click("#display-toggle");
    await page.locator('input[name="pref-translation"][value="hi"]').check();
    counts = await countVisibleLayers(page);
    expect(counts.enTrans).toBe(0);
    expect(counts.hiTrans).toBe(1);
    expect(counts.enNotes).toBe(0);
    expect(counts.hiNotes).toBe(1);
    expect(counts.enNotesAriaHidden).toBe(1);
    expect(counts.hiNotesAriaHidden).toBe(0);

    // Switch to Both mode
    await page.locator('input[name="pref-translation"][value="both"]').check();
    counts = await countVisibleLayers(page);
    expect(counts.enTrans).toBe(1);
    expect(counts.hiTrans).toBe(1);
    expect(counts.enNotes).toBe(1);
    expect(counts.hiNotes).toBe(1);
    expect(counts.enNotesAriaHidden).toBe(0);
    expect(counts.hiNotesAriaHidden).toBe(0);

    // Switch to Sanskrit only (none)
    await page.locator('input[name="pref-translation"][value="none"]').check();
    counts = await countVisibleLayers(page);
    expect(counts.enTrans).toBe(0);
    expect(counts.hiTrans).toBe(0);
    expect(counts.enNotes).toBe(0);
    expect(counts.hiNotes).toBe(0);
    expect(counts.enNotesAriaHidden).toBe(1);
    expect(counts.hiNotesAriaHidden).toBe(1);
    expect(counts.sanskritLines).toBe(2);

    // Preference survives reload
    await page.reload();
    counts = await countVisibleLayers(page);
    expect(counts.enTrans).toBe(0);
    expect(counts.hiTrans).toBe(0);
    expect(counts.enNotes).toBe(0);
    expect(counts.hiNotes).toBe(0);
  });

  test("search match inside hidden Hindi editorial note reveals Hindi layer on navigation", async ({
    page
  }) => {
    await page.goto(`${server.url}/vidyapada/9/`);
    // Ensure English-only preference is active
    await page.click("#display-toggle");
    await page.locator('input[name="pref-translation"][value="en"]').check();

    await page.goto(`${server.url}/search/?q=${encodeURIComponent("अद्वितीयहिन्दीटिप्पणी")}`);
    const firstResult = page.locator(".result-link").first();
    await expect(firstResult).toBeVisible();
    await firstResult.click();

    await page.waitForURL(/\/vidyapada\/9\//);
    await expect(page.locator("#reveal-layer-banner")).toBeVisible();
    const counts = await countVisibleLayers(page);
    expect(counts.hiNotes).toBe(1);
    expect(counts.hiTrans).toBe(1);
  });

  test("homepage spotlight announces draft chapter cleanly with no demo content", async ({ page }) => {
    await page.goto(`${server.url}/`);
    await expect(page.locator(".editorial-spotlight")).toBeVisible();
    await expect(page.locator(".editorial-spotlight")).toContainText("Pramāṇa");
    await expect(page.locator(".editorial-spotlight")).toContainText("९ प्रमाण पटलः");
    await expect(page.locator(".editorial-spotlight")).toContainText("Start reading Chapter 9");
    const bodyText = await page.locator("body").innerText();
    expect(bodyText).not.toContain("प्रदर्शन नमूना");
  });
});

const realDraftPath = path.join(repoRoot, "drafts/chapters/09.json");

test.describe("Phase 20 integrated Chapter 9 private draft verification", () => {
  test.skip(!existsSync(realDraftPath), "Private drafts/chapters/09.json not present in this checkout");

  let tmpOutRoot;
  let realServer;

  test.beforeAll(async () => {
    tmpOutRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "pa-p20-real-")));
    realServer = await startEditorialServer({
      repoRoot,
      host: "127.0.0.1",
      port: 0,
      rawOutput: path.join(tmpOutRoot, "_site-editorial"),
      allowedRoot: tmpOutRoot,
      quiet: true
    });
  });

  test.afterAll(async () => {
    if (realServer) {
      await realServer.close();
    }
    if (tmpOutRoot) {
      rmSync(tmpOutRoot, { recursive: true, force: true });
    }
  });

  test("renders all 89 verse groups, 177 Sanskrit lines, 16 passages, and dynamic note filtering across 4 modes", async ({
    page
  }) => {
    await page.goto(`${realServer.url}/vidyapada/9/`);

    const totals = await page.evaluate(() => ({
      lines: document.querySelectorAll(".sanskrit-line").length,
      passages: document.querySelectorAll(".passage-block").length,
      enTotal: document.querySelectorAll(".layer-translation.layer-trans-en").length,
      hiTotal: document.querySelectorAll(".layer-translation.layer-trans-hi").length,
      enNotesTotal: document.querySelectorAll(".reading-note.layer-note-en").length,
      hiNotesTotal: document.querySelectorAll(".reading-note.layer-note-hi").length
    }));
    expect(totals.lines).toBe(177);
    expect(totals.passages).toBe(16);
    expect(totals.enTotal).toBe(16);
    expect(totals.hiTotal).toBe(16);
    expect(totals.enNotesTotal).toBeGreaterThanOrEqual(15);
    expect(totals.hiNotesTotal).toBeGreaterThanOrEqual(15);

    const expectedByMode = {
      en: { enTrans: 16, hiTrans: 0, enNotes: totals.enNotesTotal, hiNotes: 0 },
      hi: { enTrans: 0, hiTrans: 16, enNotes: 0, hiNotes: totals.hiNotesTotal },
      both: { enTrans: 16, hiTrans: 16, enNotes: totals.enNotesTotal, hiNotes: totals.hiNotesTotal },
      none: { enTrans: 0, hiTrans: 0, enNotes: 0, hiNotes: 0 }
    };

    await page.click("#display-toggle");
    for (const [mode, exp] of Object.entries(expectedByMode)) {
      await page.locator(`input[name="pref-translation"][value="${mode}"]`).check();
      const got = await countVisibleLayers(page);
      expect(got.enTrans).toBe(exp.enTrans);
      expect(got.hiTrans).toBe(exp.hiTrans);
      expect(got.enNotes).toBe(exp.enNotes);
      expect(got.hiNotes).toBe(exp.hiNotes);
      expect(got.sanskritLines).toBe(177);
    }

    // Long passage 9-p11 has Jump to translation link and 7 subsection jump links
    await page.locator('input[name="pref-translation"][value="en"]').check();
    await expect(page.locator('#trans-9-p11 .subsection-nav-link')).toHaveCount(7);
    await expect(page.locator('a[href="#trans-9-p11"]')).toBeVisible();

    // Structural integrity: no internal milestone labels or demonstration fallback strings
    const fullText = await page.locator("body").innerText();
    expect(fullText).not.toContain("Phase 20");
    expect(fullText).not.toContain("प्रदर्शन नमूना");
    await expect(page.locator("#v13a")).toBeVisible();
    await expect(page.locator("#v47b")).toBeVisible();
    await expect(page.locator(".chapter-original-heading")).toBeVisible();
    await expect(page.locator(".chapter-colophon")).toBeVisible();

    // Hindi mode renders all 16 Hindi translations and notes without demo markers
    await page.locator('input[name="pref-translation"][value="hi"]').check();
    const hiText = await page.locator("body").innerText();
    expect(hiText).not.toContain("प्रदर्शन नमूना");

    // Verify search index loads cleanly on private preview and links to chapter anchors
    await page.goto(`${realServer.url}/search/?q=9.47b`);
    const firstHref = await page.locator(".result-link").first().getAttribute("href");
    expect(firstHref).toBe("/vidyapada/9/#v47b");
  });
});
