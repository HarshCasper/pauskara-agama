import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const ROUTES = [
  { name: "home", path: "/" },
  { name: "chapter-9", path: "/vidyapada/9/" },
  { name: "chapter-9-target", path: "/vidyapada/9/#v2" },
  { name: "chapter-10", path: "/vidyapada/10/" },
  { name: "search-results", path: "/search/?q=pramana" },
  { name: "about", path: "/about/" },
  { name: "sources", path: "/sources/" },
  { name: "not-found", path: "/missing-page/" }
];

for (const theme of ["light", "dark"]) {
  test.describe(`WCAG 2.2 AA accessibility (${theme} theme)`, () => {
    for (const route of ROUTES) {
      test(`${route.name} passes axe-core WCAG 2.2 AA`, async ({ page }) => {
        await page.addInitScript((chosenTheme) => {
          window.localStorage.setItem("pa:theme", chosenTheme);
        }, theme);

        await page.goto(route.path);
        if (route.name === "search-results") {
          await expect(page.locator("#search-results .search-result-item").first()).toBeVisible();
        }

        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();

        expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
      });
    }
  });
}
