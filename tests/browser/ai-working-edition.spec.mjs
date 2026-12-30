import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import http from "node:http";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadSiteData } from "../../scripts/lib/content-loader.mjs";
import { verifyReleaseOutput } from "../../scripts/lib/release-verifier.mjs";
import { spawnEleventy } from "../../scripts/lib/run-eleventy.mjs";
import { makeSyntheticFullChapter9Ai } from "../helpers/synthetic-ai-chapter.mjs";

const repoRoot = process.cwd();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2"
};

function serveDirectory(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanPath = decodeURIComponent((req.url || "/").split("?")[0]);
      let filePath = path.join(rootDir, cleanPath.endsWith("/") ? `${cleanPath}index.html` : cleanPath);
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        const indexAlt = path.join(filePath, "index.html");
        if (existsSync(indexAlt)) {
          filePath = indexAlt;
        } else {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      res.end(readFileSync(filePath));
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

test.describe("Model B AI-assisted working edition release disclosures, search, print, and accessibility", () => {
  let tmpRoot;
  let server;

  test.beforeAll(async () => {
    tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "pa-p21-e2e-")));
    const chaptersDir = path.join(tmpRoot, "chapters");
    const outDir = path.join(tmpRoot, "_site-ai");
    mkdirSync(chaptersDir, { recursive: true });
    writeFileSync(
      path.join(chaptersDir, "09.json"),
      JSON.stringify(
        makeSyntheticFullChapter9Ai({
          evidenceRef: "ev-browser-synthetic-001",
          authorizedBy: "Synthetic Browser Owner"
        }),
        null,
        2
      )
    );

    const env = {
      ...process.env,
      BUILD_MODE: "release",
      RELEASE_TARGET: "github-pages",
      ALLOW_AI_WORKING_EDITION: "1",
      REQUIRE_CHAPTERS: "9",
      RELEASE_CHAPTERS_DIR: chaptersDir,
      SITE_ORIGIN: "https://harshcasper.github.io",
      SITE_PATH_PREFIX: "/"
    };
    const build = spawnEleventy([`--output=${outDir}`], {
      repoRoot,
      env,
      encoding: "utf8",
      stdio: "pipe"
    });
    if (build.status !== 0) {
      throw new Error(`Synthetic AI-working build failed:\n${build.stderr}`);
    }
    const siteData = loadSiteData({ repoRoot, env });
    verifyReleaseOutput(outDir, siteData);
    server = await serveDirectory(outDir);
  });

  test.afterAll(async () => {
    if (server) await server.close();
    if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
  });

  test("shows prominent English and Hindi AI disclosures on home, direct verse visit, About, Sources, search results, and print with zero axe violations", async ({
    page
  }) => {
    // 1. Home, About, Sources
    for (const route of ["/", "/about/", "/sources/"]) {
      await page.goto(`${server.url}${route}`);
      await expect(page.locator(".ai-working-sticky-bar")).toBeVisible();
      await expect(page.locator(".ai-working-notice").first()).toContainText("AI-assisted working edition");
      await expect(page.locator(".ai-working-notice").first()).toContainText("एआई-सहायता प्राप्त कार्यशील संस्करण");
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      expect(axe.violations).toEqual([]);
    }

    // 2. Direct verse visit #v47b keeps sticky notice visible and renders all 177 lines; Hindi/Both modes reveal Hindi disclosure
    await page.goto(`${server.url}/vidyapada/9/#v47b`);
    await expect(page.locator(".sanskrit-line")).toHaveCount(177);
    await expect(page.locator(".ai-working-sticky-bar")).toBeVisible();
    await expect(page.locator(".ai-working-sticky-bar .ai-working-en")).toBeVisible();
    await expect(page.locator(".ai-working-sticky-bar .ai-working-hi")).toBeHidden();

    await page.click("#display-toggle");
    await page.locator('input[name="pref-translation"][value="hi"]').check();
    await expect(page.locator(".ai-working-sticky-bar .ai-working-hi")).toBeVisible();
    await expect(page.locator(".ai-working-notice .ai-working-notice-hi")).toBeVisible();

    await page.locator('input[name="pref-translation"][value="both"]').check();
    await expect(page.locator(".ai-working-sticky-bar .ai-working-hi")).toBeVisible();

    // Dark theme accessibility check
    await page.locator('input[name="pref-theme"][value="dark"]').check();
    const axeDark = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(axeDark.violations).toEqual([]);

    // Print emulation keeps .ai-working-notice visible in both English and Hindi
    await page.emulateMedia({ media: "print" });
    await expect(page.locator(".ai-working-notice")).toBeVisible();
    await expect(page.locator(".ai-working-notice .ai-working-notice-hi")).toBeVisible();
    await page.emulateMedia({ media: "screen" });

    // 3. Search page & search results tag AI-working matches and target subsection #v47b
    await page.goto(`${server.url}/search/?q=hearthsmoke`);
    await expect(page.locator(".ai-working-notice")).toBeVisible();
    const firstResult = page.locator(".search-result-item").first();
    await expect(firstResult).toContainText("AI-assisted working edition");
    await expect(firstResult.locator(".result-link")).toHaveAttribute("href", "/vidyapada/9/#v47b");

    await page.goto(`${server.url}/search/?q=${encodeURIComponent("चूल्हा")}`);
    await expect(page.locator(".search-result-item").first()).toContainText("एआई-सहायता प्राप्त कार्यशील संस्करण");

    // 4. Private evidenceRef never appears anywhere on chapter page
    await page.goto(`${server.url}/vidyapada/9/`);
    expect(await page.content()).not.toContain("ev-browser-synthetic-001");
  });
});
