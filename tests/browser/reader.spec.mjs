import { test, expect } from "@playwright/test";

const VIEWPORTS = [
  { name: "320", width: 320, height: 640 },
  { name: "390", width: 390, height: 844 },
  { name: "768", width: 768, height: 1024 },
  { name: "1280", width: 1280, height: 800 },
  { name: "1440", width: 1440, height: 900 }
];

async function expectNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("Responsive reflow across widths 320 to 1440 and short screens", () => {
  for (const vp of VIEWPORTS) {
    test(`no horizontal overflow at ${vp.name}px on home, chapter 9, search, about, sources, 404`, async ({
      page
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const route of [
        "/",
        "/vidyapada/9/#v2",
        "/search/?q=pramana",
        "/about/",
        "/sources/",
        "/does-not-exist/"
      ]) {
        await page.goto(route);
        await expectNoHorizontalOverflow(page);
      }
    });
  }

  test("320px reflow on 170-entry stress fixture with long compounds", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/stress/vidyapada/4/#v50");
    await expect(page.locator("#v50")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("200% zoom simulation on chapter 9 keeps content readable without overflow", async ({
    page
  }) => {
    await page.setViewportSize({ width: 640, height: 400 });
    await page.goto("/vidyapada/9/#v2");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await expect(page.locator("#v2")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  for (const shortVp of [
    { name: "320x480", width: 320, height: 480 },
    { name: "667x375 landscape", width: 667, height: 375 }
  ]) {
    test(`short screen (${shortVp.name}) can scroll Display panel to Save place and close with Escape`, async ({
      page
    }) => {
      await page.setViewportSize({ width: shortVp.width, height: shortVp.height });
      await page.goto("/vidyapada/9/");
      await page.click("#display-toggle");

      const panel = page.locator("#display-panel");
      await expect(panel).toBeVisible();
      // Enable large text size to maximize panel height
      await page.locator('input[name="pref-size"][value="large"]').check();

      // Scroll inside display panel to reach Save place
      const saveBtn = page.locator("#save-place-btn");
      await saveBtn.scrollIntoViewIfNeeded();
      await expect(saveBtn).toBeInViewport();
      await saveBtn.click();
      await expect(page.locator("#save-place-status")).toContainText("Saved:");

      // Top bar stays visible at top of viewport
      await expect(page.locator(".site-header-inner")).toBeInViewport();

      // Escape closes panel and restores focus to Display button
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(page.locator("#display-toggle")).toBeFocused();
    });
  }
});

test.describe("Reader journeys, exact lines, split verses, jump, copy, preferences, and save place", () => {
  test("new visitor sees Roman section subtitle, partial range on Home, and unavailable chapter", async ({
    page
  }) => {
    await page.goto("/");
    await expect(page.locator("h1")).toHaveText("Pauṣkara Āgama");
    await expect(page.locator(".home-subtitle")).toHaveText("पौष्करागमः · विद्यापादः");
    await expect(page.locator(".home-section-roman")).toContainText(
      "Vidyāpāda · The knowledge section"
    );
    await expect(page.locator(".chapter-item")).toHaveCount(10);

    const ch1 = page.locator(".chapter-item").first();
    await expect(ch1).toContainText("In preparation");
    await expect(ch1.locator("a")).toHaveCount(0);

    const ch9Link = page.locator('a.chapter-row[href="/vidyapada/9/"]');
    await expect(ch9Link).toContainText("9.1–9.5");
    await ch9Link.click();
    await expect(page).toHaveURL(/\/vidyapada\/9\/$/);
    await expect(page.locator("h1")).toHaveText("How do we know what is true?");
  });

  test("deep-link #v2, split-verse #v3, and exact line #v3b highlight and backlink properly", async ({
    page
  }) => {
    await page.goto("/vidyapada/9/#v2");
    await expect(page.locator("#v2")).toHaveClass(/is-targeted/);
    await expect(page.locator("#v1")).not.toHaveClass(/is-targeted/);
    await expect(page.locator("#v2 .verse-citation")).toHaveAccessibleName("Verse 9.2");

    // Whole-verse #v3 highlights both halves
    await page.goto("/vidyapada/9/#v3");
    const v3Segments = page.locator('.verse-segment[data-anchor="v3"]');
    await expect(v3Segments).toHaveCount(2);
    await expect(v3Segments.nth(0)).toHaveClass(/is-targeted/);
    await expect(v3Segments.nth(1)).toHaveClass(/is-targeted/);

    // Exact line #v3b highlights line 9.3b (Śiva's reply) and reply backlink targets #v3b
    await expect(
      page.locator('[data-passage-id="9-reply-demo"] .passage-back-link')
    ).toHaveAttribute("href", "#v3b");
    await page.goto("/vidyapada/9/#v3b");
    await expect(page.locator("#v3b")).toHaveClass(/is-targeted-line/);
    await expect(v3Segments.nth(1)).toHaveClass(/is-targeted/);
  });

  test("Jump handles exact line 9.3b, rejects 9.3z, clears stale input before dropdown jump, and restores Back", async ({
    page
  }) => {
    await page.goto("/vidyapada/9/#v1");
    await page.locator("#jump-disclosure summary").click();

    // Nonexistent line suffix 9.3z rejected without jumping
    await page.fill("#jump-ref-input", "9.3z");
    await page.click('#jump-form button[type="submit"]');
    await expect(page.locator("#jump-feedback")).toContainText("9.3a, 9.3b");
    await expect(page).toHaveURL(/#v1$/);

    // Unavailable chapter rejected
    await page.fill("#jump-ref-input", "1.1");
    await page.click('#jump-form button[type="submit"]');
    await expect(page.locator("#jump-feedback")).toContainText("Readable chapters: 9, 10");

    // Exact line 9.3b jumps to #v3b
    await page.fill("#jump-ref-input", "9.3b");
    await page.click('#jump-form button[type="submit"]');
    await expect(page).toHaveURL(/#v3b$/);

    // Type 9.3, submit, reopen Jump, select 9.4 in dropdown, submit -> must jump to #v4 (not stale 9.3)
    await page.locator("#jump-disclosure summary").click();
    await page.fill("#jump-ref-input", "9.3");
    await page.click('#jump-form button[type="submit"]');
    await expect(page).toHaveURL(/#v3$/);

    await page.locator("#jump-disclosure summary").click();
    await page.selectOption("#jump-verse-select", "v4");
    await page.click('#jump-form button[type="submit"]');
    await expect(page).toHaveURL(/#v4$/);
    await expect(page.locator("#v4")).toHaveClass(/is-targeted/);

    await page.goBack();
    await expect(page).toHaveURL(/#v3$/);
  });

  test("scrolling from #v3 to 9.5 and using footer Save place saves 9.5 (not stale #v3)", async ({
    page
  }) => {
    await page.setViewportSize({ width: 390, height: 640 });
    await page.goto("/vidyapada/9/#v3");

    await page.locator("#v5").scrollIntoViewIfNeeded();
    await page.locator("[data-save-place-trigger]").scrollIntoViewIfNeeded();
    await page.click("[data-save-place-trigger]");

    await expect(page.locator("#footer-save-status")).toHaveText("Saved: 9.5");

    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);
    const banner = page.locator("#saved-place-banner");
    await expect(banner).toBeVisible();
    await expect(banner.locator("#saved-place-link")).toContainText("Continue reading · 9.5");
    await expect(banner.locator("#saved-place-link")).toHaveAttribute("href", "/vidyapada/9/#v5");

    await page.click("#saved-place-clear");
    await expect(banner).toBeHidden();
  });

  test("last chapter boundary and previous/next navigation work cleanly", async ({ page }) => {
    await page.goto("/vidyapada/9/");
    await page.locator(".pagination-next a").click();
    await expect(page).toHaveURL(/\/vidyapada\/10\/$/);
    await expect(page.locator("h1")).toHaveText("Revelation of the Āgamas");
    await expect(page.locator(".pagination-next")).toContainText("End of available chapters");
    await expect(page.locator(".pagination-prev a")).toHaveAttribute("href", "/vidyapada/9/");
  });

  test("copy link announces without moving focus and shows selectable fallback when clipboard fails", async ({
    page
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: () => Promise.reject(new Error("Clipboard blocked")) },
        configurable: true
      });
    });

    await page.goto("/vidyapada/9/#v2");
    const copyBtn = page.locator("#v2 .copy-link-btn");
    await copyBtn.focus();
    await copyBtn.click();

    await expect(copyBtn).toBeFocused();
    const fallbackBox = page.locator('[data-copy-fallback="v2"]');
    await expect(fallbackBox).toBeVisible();
    await expect(fallbackBox.locator("input")).toHaveValue(/\/vidyapada\/9\/#v2$/);
    await expect(page.locator("#live-status")).toContainText("9.2");
  });

  test("multilingual preferences, missing Hindi notice, text size, and theme persist across reload", async ({
    page
  }) => {
    await page.goto("/vidyapada/9/");
    await expect(page.locator("#v1 .sanskrit-line").first()).toBeVisible();
    await expect(page.locator("#v1 .layer-iast")).toBeHidden();

    await page.click("#display-toggle");
    await page.check("#pref-iast");
    await expect(page.locator("#v1 .layer-iast")).toBeVisible();

    await page.locator('input[name="pref-translation"][value="hi"]').check();
    await expect(page.locator('[data-passage-id="9-opening-demo"] .layer-trans-hi')).toBeVisible();
    await expect(page.locator('[data-passage-id="9-reply-demo"] .layer-trans-en')).toBeHidden();
    await expect(page.locator('[data-passage-id="9-reply-demo"] .layer-missing-hi')).toBeVisible();

    await page.locator('input[name="pref-theme"][value="dark"]').check();
    await page.locator('input[name="pref-size"][value="large"]').check();

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("html")).toHaveAttribute("data-iast", "on");
    await expect(page.locator("html")).toHaveAttribute("data-translation", "hi");
    await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
  });

  test("keyboard navigation reaches skip link, display disclosure, and closes cleanly on Escape", async ({
    page
  }) => {
    await page.goto("/vidyapada/9/");
    await page.keyboard.press("Tab");
    await expect(page.locator(".skip-link")).toBeFocused();

    await page.locator("#display-toggle").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#display-panel")).toBeVisible();
    await page.locator("#display-close").focus();
    await page.keyboard.press("Escape");
    await expect(page.locator("#display-panel")).toBeHidden();
    await expect(page.locator("#display-toggle")).toBeFocused();
  });
});

test.describe("Search: exact lines, stale response guard, Back state, layer reveal, and safety", () => {
  test("all required queries, line 9.3b, rejected 9.3z, clickable citations, and XSS escaping pass", async ({
    page
  }) => {
    await page.goto("/search/");

    for (const refQuery of ["9.2", "९.२", "09:02"]) {
      await page.fill("#search-input", refQuery);
      await page.click('#search-form button[type="submit"]');
      await expect(page.locator("#search-results .result-link").first()).toHaveAttribute(
        "href",
        "/vidyapada/9/#v2"
      );
      await expect(page.locator("#search-results .result-citation-link").first()).toHaveAttribute(
        "href",
        "/vidyapada/9/#v2"
      );
    }

    // Exact line 9.3b and nonexistent 9.3z
    await page.fill("#search-input", "9.3b");
    await page.click('#search-form button[type="submit"]');
    await expect(page.locator("#search-results .result-link").first()).toHaveAttribute(
      "href",
      "/vidyapada/9/#v3b"
    );

    await page.fill("#search-input", "9.3z");
    await page.click('#search-form button[type="submit"]');
    await expect(page.locator("#search-status")).toContainText("9.3a, 9.3b");

    // Text, diacritics, Devanagari, and alias queries
    for (const term of ["pramana", "pramāṇa", "प्रमाण"]) {
      await page.fill("#search-input", term);
      await page.click('#search-form button[type="submit"]');
      await expect(page.locator("#search-results")).toContainText("9.2");
    }

    await page.fill("#search-input", "Poshkara");
    await page.click('#search-form button[type="submit"]');
    await expect(page.locator("#search-results")).toContainText("Pauṣkara");

    // माया stays distinct from मय
    await page.fill("#search-input", "माया");
    await page.click('#search-form button[type="submit"]');
    await expect(page.locator("#search-results")).toContainText("9.4");
    await expect(page.locator("#search-results")).not.toContainText("9.5");

    // Empty result & XSS safety
    await page.fill("#search-input", "zzzznotfound");
    await page.click('#search-form button[type="submit"]');
    await expect(page.locator("#search-status")).toContainText("No matches found");

    await page.fill("#search-input", '<img src=x onerror="window.__xss=1">');
    await page.click('#search-form button[type="submit"]');
    expect(await page.evaluate(() => window.__xss || false)).toBe(false);
    await expect(page.locator("#search-status")).toContainText("<img");
  });

  test("slow index load ignores stale responses after clearing search input", async ({ page }) => {
    await page.route("**/search-index.json", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 650));
      await route.continue();
    });

    await page.goto("/search/");
    await page.fill("#search-input", "pramana");
    await page.waitForTimeout(100);
    await page.click("#search-clear");
    await page.waitForTimeout(800);

    await expect(page.locator("#search-input")).toHaveValue("");
    await expect(page.locator("#search-results .search-result-item")).toHaveCount(0);
  });

  test("clicking a live result without pressing Enter restores query and results on Back", async ({
    page
  }) => {
    await page.goto("/search/");
    await page.fill("#search-input", "9.2");
    await expect(page.locator("#search-results .result-link").first()).toHaveAttribute(
      "href",
      "/vidyapada/9/#v2"
    );

    await page.locator("#search-results .result-link").first().click();
    await expect(page).toHaveURL(/\/vidyapada\/9\/#v2$/);

    await page.goBack();
    await expect(page).toHaveURL(/\/search\/\?q=9\.2$/);
    await expect(page.locator("#search-input")).toHaveValue("9.2");
    await expect(page.locator("#search-results .search-result-item")).toHaveCount(1);
  });

  test("clicking an IAST or Hindi search match reveals that layer for the visit without altering saved preference", async ({
    page
  }) => {
    await page.goto("/search/?q=pramāṇāni");
    const hitLink = page.locator('#search-results a[href="/vidyapada/9/#v2"]').first();
    await expect(hitLink).toBeVisible();
    await hitLink.click();

    await expect(page).toHaveURL(/\/vidyapada\/9\/#v2$/);
    await expect(page.locator("#v2 .layer-iast")).toBeVisible();
    await expect(page.locator("#reveal-layer-banner")).toBeVisible();
    const savedIast = await page.evaluate(() => window.localStorage.getItem("pa:iast"));
    expect(savedIast).toBeNull();

    // Reload restores default hidden IAST because saved preference was untouched
    await page.reload();
    await expect(page.locator("#v2 .layer-iast")).toBeHidden();

    // Hindi result reveal when user default is English
    await page.goto("/search/?q=देवनागरी");
    const hiHit = page.locator('#search-results a[href="/vidyapada/9/#v1"]').first();
    await expect(hiHit).toBeVisible();
    await hiHit.click();
    await expect(page.locator('[data-passage-id="9-opening-demo"] .layer-trans-hi')).toBeVisible();
    await expect(page.locator("#reveal-layer-banner")).toBeVisible();
  });

  test("failed search index shows Retry and Browse chapters", async ({ page }) => {
    let shouldFail = true;
    await page.route("**/search-index.json", (route) => {
      if (shouldFail) route.abort("failed");
      else route.continue();
    });

    await page.goto("/search/?q=pramana");
    await expect(page.locator("#search-error")).toBeVisible();
    await expect(page.locator('#search-error a[href="/"]')).toBeVisible();

    shouldFail = false;
    await page.click("#search-retry");
    await expect(page.locator("#search-error")).toBeHidden();
    await expect(page.locator("#search-results")).toContainText("9.2");
  });

  test("stress fixture limits initial results to 20 and reveals more on Show more", async ({
    page
  }) => {
    await page.goto("/stress/search/?q=pramana");
    await expect(page.locator("#search-results .search-result-item")).toHaveCount(20);
    await page.click("#search-more-btn");
    await expect(page.locator("#search-results .search-result-item")).toHaveCount(40);
  });

  test("Indic IME composition defers matching until compositionend", async ({ page }) => {
    await page.goto("/search/");
    const input = page.locator("#search-input");
    await input.focus();

    await input.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent("compositionstart", { data: "प" }));
      el.value = "प्रम";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(page.locator("#search-results .search-result-item")).toHaveCount(0);

    await input.evaluate((el) => {
      el.value = "प्रमाण";
      el.dispatchEvent(new CompositionEvent("compositionend", { data: "प्रमाण" }));
    });
    await expect(page.locator("#search-results")).toContainText("9.2");
  });

  test("warm query latency stays under 150ms on 4x CPU-throttled mobile browser", async ({
    page,
    browserName
  }) => {
    test.skip(browserName !== "chromium", "CDP CPU throttling applies to Chromium");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/stress/search/?q=9.2");
    await expect(page.locator("#search-results .search-result-item")).toHaveCount(1);

    const elapsedMs = await page.evaluate(async () => {
      const input = document.getElementById("search-input");
      const start = performance.now();
      input.value = "pramana";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return performance.now() - start;
    });

    expect(elapsedMs).toBeLessThan(150);
  });
});

test.describe("Resilience: JS disabled, blocked storage, blocked fonts, reduced motion, print, subpath", () => {
  test("JavaScript disabled: direct #v2, split #v3, exact line #v3b, and search fallback work", async ({
    browser
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();

    await page.goto("/vidyapada/9/#v2");
    await expect(page.locator("h1")).toHaveText("How do we know what is true?");
    const bgV2 = await page.locator("#v2").evaluate((el) => getComputedStyle(el).backgroundColor);
    const bgV1 = await page.locator("#v1").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bgV2).not.toBe(bgV1);

    // Split verse #v3 highlights continuation segment via pure CSS without JS
    await page.goto("/vidyapada/9/#v3");
    const contBg = await page
      .locator('.verse-segment--continuation[data-anchor="v3"]')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(contBg).toBe(bgV2);

    // Exact line #v3b highlights line and segment via pure CSS without JS
    await page.goto("/vidyapada/9/#v3b");
    const lineBg = await page.locator("#v3b").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(lineBg).not.toBe("rgba(0, 0, 0, 0)");

    await page.goto("/search/");
    await expect(page.locator("noscript")).toBeAttached();
    await expect(page.locator('.search-fallback-chapters a[href="/vidyapada/9/"]')).toBeVisible();
    await context.close();
  });

  test("blocked storage causes zero errors and displays storage notice", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("Blocked", "SecurityError");
        }
      });
    });

    await page.goto("/vidyapada/9/");
    await page.click("#display-toggle");
    await expect(page.locator("#storage-notice")).toBeVisible();
    await page.locator('input[name="pref-theme"][value="dark"]').check();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(errors).toEqual([]);
  });

  test("unavailable web fonts fall back cleanly without errors", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.route("**/*.woff2", (route) => route.abort());

    await page.goto("/vidyapada/9/#v2");
    await expect(page.locator("#v2 .sanskrit-line").first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("print mode hides navigation/controls and forces dark text on white", async ({ page }) => {
    await page.goto("/vidyapada/9/");
    await page.locator("#theme-toggle").click();
    await page.emulateMedia({ media: "print" });

    await expect(page.locator(".site-header")).toBeHidden();
    await expect(page.locator(".preview-banner")).toBeHidden();
    await expect(page.locator("#v2")).toBeVisible();

    const colors = await page.evaluate(() => {
      const style = getComputedStyle(document.body);
      return { bg: style.backgroundColor, color: style.color };
    });
    expect(colors.bg).toBe("rgb(255, 255, 255)");
    expect(colors.color).toBe("rgb(17, 17, 17)");
  });

  test("reduced motion disables transitions cleanly", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/vidyapada/9/#v2");
    const duration = await page
      .locator("#v2")
      .evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(parseFloat(duration)).toBeLessThanOrEqual(0.001);
  });

  test("subpath /pauskara-agama/ supports deep links, line 9.3b, माया vs मय, and nested 404 recovery", async ({
    page
  }) => {
    await page.goto("/pauskara-agama/");
    await page.locator('a.chapter-row[href="/pauskara-agama/vidyapada/9/"]').click();
    await expect(page).toHaveURL(/\/pauskara-agama\/vidyapada\/9\/$/);

    await page.goto("/pauskara-agama/search/?q=9.3b");
    await expect(page.locator("#search-results .result-link").first()).toHaveAttribute(
      "href",
      "/pauskara-agama/vidyapada/9/#v3b"
    );

    await page.fill("#search-input", "माया");
    await page.click('#search-form button[type="submit"]');
    await expect(page.locator("#search-results")).toContainText("9.4");
    await expect(page.locator("#search-results")).not.toContainText("9.5");

    const response = await page.goto("/pauskara-agama/vidyapada/99/missing");
    expect(response.status()).toBe(404);
    await expect(page.locator("h1")).toHaveText("Page not found");
    await expect(page.locator('a[href="/pauskara-agama/vidyapada/9/"]')).toBeVisible();
    await expect(page.locator('a[href="/pauskara-agama/search/"]').first()).toBeVisible();
  });
});
