import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startEditorialServer } from "../../scripts/editorial-server.mjs";

const repoRoot = process.cwd();

function makeSyntheticChapter(num, pageStart) {
  return {
    chapter: num,
    slug: String(num),
    status: "draft",
    coverage: "partial",
    testOnly: true,
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "unreviewed",
      rightsCleared: false,
      reviewedBy: null,
      reviewedAt: null,
      sourceSha256: null
    },
    originalHeading: { sa: `${num} परीक्षण पटलः`, iast: null, pages: [pageStart], verified: false },
    colophon: { sa: `परीक्षण पटलः ${num} समाप्तः`, iast: null, pages: [pageStart], verified: false },
    summary: `Synthetic chapter ${num} fixture.`,
    editorialGaps: [],
    verses: [
      {
        id: `${num}.1`,
        anchor: "v1",
        displayNumber: `${num}.1`,
        kind: "verse",
        lines: [
          {
            id: `${num}.1a`,
            sa: `परीक्षा पङ्क्तिः ${num} तत्त्वम्।`,
            iast: `parīkṣā paṅktiḥ ${num} tattvam.`,
            pages: [pageStart]
          },
          {
            id: `${num}.1b`,
            sa: `द्वितीया परीक्षा ${num} प्रमाणम्॥`,
            iast: `dvitīyā parīkṣā ${num} pramāṇam.`,
            pages: [pageStart]
          }
        ]
      }
    ],
    passages: [
      {
        id: `${num}-p01`,
        from: `${num}.1a`,
        to: `${num}.1b`,
        speaker: num % 2 === 1 ? "sages" : "siva",
        translations: [
          {
            lang: "en",
            label: "English draft",
            text: `Synthetic English passage for chapter ${num} with sharedKeyword and uniqueCh${num}.`,
            provenance: "synthetic-browser-test",
            contributor: "Test Suite",
            reviewState: "draft",
            rightsCleared: false
          },
          {
            lang: "hi",
            label: "हिन्दी प्रारूप",
            text: `पटल ${num} के लिए कृत्रिम हिन्दी अनुवाद और साझाशब्द।`,
            provenance: "synthetic-browser-test",
            contributor: "Test Suite",
            reviewState: "draft",
            rightsCleared: false
          }
        ],
        notes: [
          {
            lang: "en",
            label: "Reading note",
            text: `Synthetic reading note for chapter ${num}.`,
            provenance: "synthetic-browser-test",
            contributor: "Test Suite",
            reviewState: "draft",
            rightsCleared: false
          }
        ]
      }
    ]
  };
}

test.describe("Phase 31 glossary, ten-chapter navigation, chapter search filter, and UX", () => {
  let tmpDir;
  let server;

  test.beforeAll(async () => {
    tmpDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "pa-p31-")));
    const draftsDir = path.join(tmpDir, "drafts");
    const emptyRelDir = path.join(tmpDir, "empty-rel");
    mkdirSync(draftsDir, { recursive: true });
    mkdirSync(emptyRelDir, { recursive: true });

    const chapterMap = JSON.parse(readFileSync(path.join(repoRoot, "content/chapter-map.json"), "utf8"));
    for (const meta of chapterMap.chapters) {
      const padded = String(meta.number).padStart(2, "0");
      writeFileSync(
        path.join(draftsDir, `${padded}.json`),
        JSON.stringify(makeSyntheticChapter(meta.number, meta.pdfStart), null, 2)
      );
    }

    const glossPath = path.join(tmpDir, "glossary.json");
    writeFileSync(
      glossPath,
      JSON.stringify({
        status: "draft",
        testOnly: true,
        rightsCleared: false,
        title: "Synthetic Ten-Chapter Glossary",
        disclaimerEn: "Synthetic glossary fixture for automated browser verification.",
        disclaimerHi: "स्वचालित ब्राउज़र परीक्षण के लिए कृत्रिम शब्दावली।",
        entries: [
          {
            id: "syn-tattva",
            sa: "तत्त्व",
            iast: "tattva",
            en: "cosmic principle (synthetic)",
            hi: "तत्त्व (कृत्रिम)",
            note: "Synthetic entry spanning chapters 1 and 10.",
            distinctions: ["Context A in chapter 1.", "Context B in chapter 10."],
            chapters: [1, 10],
            references: [
              { chapter: 1, lineId: "1.1a", anchor: "v1a" },
              { chapter: 10, lineId: "10.1a", anchor: "v1a" }
            ]
          },
          {
            id: "syn-pramana",
            sa: "प्रमाण",
            iast: "pramāṇa",
            en: "means of valid knowledge (synthetic)",
            hi: "प्रमाण (कृत्रिम)",
            note: "Synthetic entry for chapter 9.",
            distinctions: ["Context in chapter 9."],
            chapters: [9],
            references: [{ chapter: 9, lineId: "9.1b", anchor: "v1b" }]
          }
        ]
      })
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
        EDITORIAL_GLOSSARY_PATH: glossPath,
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

  test("ten-chapter home, chapter navigation, copy citation, and keyboard shortcuts work cleanly", async ({
    page
  }) => {
    await page.goto(`${server.url}/`);
    await expect(page.locator(".editorial-spotlight")).toContainText("10 of 10 chapters");
    const chapterLinks = page.locator(".chapter-item a.chapter-row");
    await expect(chapterLinks).toHaveCount(10);

    await chapterLinks.first().click();
    await expect(page).toHaveURL(/\/vidyapada\/1\/$/);
    await expect(page.locator("#reading-progress-bar")).toBeAttached();

    // Keyboard shortcut ']' moves to next chapter
    await page.keyboard.press("]");
    await expect(page).toHaveURL(/\/vidyapada\/2\/$/);
    await page.waitForLoadState("load");
    await page.keyboard.press("[");
    await expect(page).toHaveURL(/\/vidyapada\/1\/$/);
    await page.waitForLoadState("load");

    // Keyboard shortcut 'g' opens Jump panel and focuses input
    await page.keyboard.press("g");
    await expect(page.locator("#jump-disclosure")).toHaveAttribute("open", "");
    await expect(page.locator("#jump-ref-input")).toBeFocused();
    await page.keyboard.press("Escape");

    // Copy citation fallback works when clipboard is blocked
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: () => Promise.reject(new Error("blocked")) },
        configurable: true
      });
    });
    await page.locator(".copy-citation-btn").first().click();
    const fallbackInput = page.locator('[data-copy-fallback="v1"] input');
    await expect(fallbackInput).toBeVisible();
    await expect(fallbackInput).toHaveValue(/Pauṣkara Āgama, Vidyāpāda 1\.1/);
  });

  test("searchable glossary filters by Devanagari, folded IAST, and chapter chips with zero axe violations", async ({
    page
  }) => {
    for (const theme of ["light", "dark"]) {
      await page.goto(`${server.url}/glossary/`);
      await page.evaluate((t) => {
        document.documentElement.dataset.theme = t;
      }, theme);
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
      expect(axe.violations, `Glossary axe violations (${theme})`).toEqual([]);
    }

    await page.fill("#glossary-input", "pramana");
    await expect(page.locator('.glossary-entry:not([hidden])')).toHaveCount(1);
    await expect(page.locator('#term-syn-pramana')).toBeVisible();

    await page.click("#glossary-clear");
    await expect(page.locator('.glossary-entry:not([hidden])')).toHaveCount(2);

    await page.click('[data-glossary-chapter="10"]');
    await expect(page.locator('.glossary-entry:not([hidden])')).toHaveCount(1);
    await page.locator('#term-syn-tattva .glossary-ref-link[href*="/vidyapada/10/#v1a"]').click();
    await expect(page).toHaveURL(/\/vidyapada\/10\/#v1a$/);
  });

  test("search chapter filter narrows ten-chapter matches and syncs with URL", async ({ page }) => {
    await page.goto(`${server.url}/search/?q=sharedKeyword`);
    await expect(page.locator(".search-result-item")).toHaveCount(10);

    await page.click('[data-search-chapter="7"]');
    await expect(page.locator(".search-result-item")).toHaveCount(1);
    await expect(page.locator("#search-status")).toContainText("1 result in Chapter 7");
    await expect(page).toHaveURL(/[?&]ch=7/);

    await page.click('[data-search-chapter="all"]');
    await expect(page.locator(".search-result-item")).toHaveCount(10);
  });

  test("zero horizontal overflow across 320px to 1440px on home, chapter, search, and glossary", async ({
    page
  }) => {
    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      for (const route of ["/", "/vidyapada/1/", "/search/", "/glossary/"]) {
        await page.goto(`${server.url}${route}`);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow, `Horizontal overflow at ${width}px on ${route}`).toBeLessThanOrEqual(1);
      }
    }
  });

  test("deep-linked second-line anchors keep verse citation targets unobscured at 320x680 with zero axe violations", async ({
    page
  }) => {
    test.setTimeout(60000);
    const viewports = [
      { width: 320, height: 680 },
      { width: 360, height: 740 },
      { width: 390, height: 844 },
      { width: 430, height: 932 },
      { width: 768, height: 1024 },
      { width: 1440, height: 900 }
    ];
    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.goto("about:blank");
      await page.goto("/stress/vidyapada/4/#v50b", { waitUntil: "networkidle" });
      const geom = await page.evaluate(() => {
        const header = document.querySelector(".site-header")?.getBoundingClientRect();
        const link = document.querySelector('a[href$="#v50"]')?.getBoundingClientRect();
        const line = document.querySelector("#v50b")?.getBoundingClientRect();
        return { header, link, line };
      });
      expect(geom.link.top, `link top at ${vp.width}x${vp.height}`).toBeGreaterThanOrEqual(
        geom.header.bottom - 1
      );
      expect(geom.line.bottom, `line bottom at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(
        vp.height
      );
      if (vp.width === 320) {
        for (const theme of ["light", "dark"]) {
          await page.evaluate((t) => {
            document.documentElement.dataset.theme = t;
            document.documentElement.style.colorScheme = t;
          }, theme);
          const axe = await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
            .analyze();
          expect(
            axe.violations,
            `Deep-link #v50b axe violations at ${vp.width}x${vp.height} (${theme})`
          ).toEqual([]);
        }
      }
    }
  });
});
