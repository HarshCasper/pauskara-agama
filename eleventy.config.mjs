import path from "node:path";
import { EleventyHtmlBasePlugin } from "@11ty/eleventy";
import { toDevanagariDigits } from "./src/assets/js/text-utils.js";
import { resolveSiteConfig } from "./scripts/lib/site-config.mjs";

export default function (eleventyConfig) {
  const { pathPrefix } = resolveSiteConfig(path.resolve(process.cwd()), process.env);

  eleventyConfig.addPlugin(EleventyHtmlBasePlugin);

  eleventyConfig.addPassthroughCopy({ "src/assets/css": "assets/css" });
  eleventyConfig.addPassthroughCopy({ "src/assets/js": "assets/js" });
  eleventyConfig.addPassthroughCopy({ "src/assets/fonts": "assets/fonts" });

  eleventyConfig.addWatchTarget("./content/");
  eleventyConfig.addWatchTarget("./drafts/");
  eleventyConfig.addWatchTarget("./fixtures/");
  eleventyConfig.addWatchTarget("./scripts/lib/");

  eleventyConfig.addFilter("safeJson", (value) =>
    JSON.stringify(value).replace(/</g, "\\u003c")
  );

  eleventyConfig.addFilter("devanagariDigits", (value) =>
    toDevanagariDigits(value)
  );

  eleventyConfig.addFilter("fmt", (template, params = {}) => {
    let result = String(template ?? "");
    for (const [key, val] of Object.entries(params)) {
      result = result.replaceAll(`{${key}}`, String(val));
    }
    return result;
  });

  eleventyConfig.addFilter("correctionHref", (baseUrl, citationOrDetails, sourceId, pagesLabel) => {
    if (!baseUrl || !String(baseUrl).trim()) {
      return "";
    }
    const details =
      citationOrDetails && typeof citationOrDetails === "object"
        ? citationOrDetails
        : { citation: citationOrDetails, sourceId, pagesLabel };
    const citation = String(details.citation ?? "").trim();
    const url = new URL(String(baseUrl).trim());
    const chapterLabel = details.chapter ? `Chapter ${details.chapter} ` : "";
    url.searchParams.set("title", `Correction: ${chapterLabel}${citation}`.trim());

    const bodyLines = [
      details.chapter ? `- Chapter: ${details.chapter}` : null,
      citation ? `- Verse / line range: ${citation}` : null,
      details.sourceId ? `- Source witness: ${details.sourceId}` : null,
      details.pagesLabel ? `- Source PDF page: ${details.pagesLabel}` : null,
      details.sanskrit ? `- Sanskrit reading: ${details.sanskrit}` : null,
      details.languages ? `- Translation layer(s): ${details.languages}` : null,
      details.revision ? `- Website revision: ${details.revision}` : null,
      "",
      "Suggested correction and source evidence:"
    ].filter((line) => line !== null);

    url.searchParams.set("body", bodyLines.join("\n"));
    return url.toString();
  });

  eleventyConfig.addFilter("langName", (code, ui) => {
    if (code === "en") return ui.controls.langEn;
    if (code === "hi") return ui.controls.langHi;
    return code;
  });

  return {
    pathPrefix,
    dir: {
      input: "src",
      includes: "_includes",
      data: "_data",
      output: "_site"
    },
    templateFormats: ["njk", "html"],
    htmlTemplateEngine: "njk",
    dataTemplateEngine: "njk"
  };
}
