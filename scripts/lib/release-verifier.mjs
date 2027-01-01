import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { buildSearchIndexPayload } from "./search-index.mjs";

const FORBIDDEN_RELEASE_MARKERS = [
  "Local preview with demonstration fixtures",
  "Private editorial proofreading view",
  "Development stress fixture active",
  "English layout sample",
  "हिन्दी लेआउट नमूना",
  "DRAFT_LEAK_SENTINEL_MUST_NOT_APPEAR",
  "UNREVIEWED_NOTE_SENTINEL_MUST_NOT_APPEAR",
  "Demonstration Glossary (Synthetic Preview)",
  "/Users/",
  "api-subscription-key"
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(`RELEASE VERIFICATION FAILED: ${message}`);
  }
}

function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function decodeHtml(raw) {
  return String(raw ?? "")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&#x27;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

function countOccurrences(haystack, needle) {
  let count = 0;
  let pos = 0;
  while (true) {
    const next = haystack.indexOf(needle, pos);
    if (next < 0) break;
    count += 1;
    pos = next + needle.length;
  }
  return count;
}

function verifyChapterHtml(chapterHtmlPath, ch) {
  assert(existsSync(chapterHtmlPath), `Missing approved chapter page "${ch.urlPath}".`);
  const html = readFileSync(chapterHtmlPath, "utf8");
  const decoded = decodeHtml(html);

  assert(!html.includes("noindex"), `Approved chapter "${ch.urlPath}" must not carry noindex.`);
  assert(
    html.includes(`href="${ch.canonicalUrl}"`),
    `Chapter "${ch.urlPath}" missing canonical link "${ch.canonicalUrl}".`
  );

  // Verify exact verse anchor set (no missing, no extra, no duplicates)
  for (const anchor of ch.verseAnchors) {
    const count = countOccurrences(html, `id="${anchor}"`);
    assert(count === 1, `Chapter "${ch.urlPath}" expected 1 verse anchor id="${anchor}", found ${count}.`);
  }
  const renderedVerseIds = [
    ...new Set([...html.matchAll(/<article[\s\S]*?data-anchor="([^"]+)"/g)].map((m) => m[1]))
  ];
  assert(
    renderedVerseIds.length === ch.verseAnchors.length,
    `Chapter "${ch.urlPath}" verse count mismatch (rendered ${renderedVerseIds.length}, expected ${ch.verseAnchors.length}).`
  );

  // Verify exact line anchors, Sanskrit lines, omissions, and approved/disallowed IAST text
  for (const line of ch.lines) {
    const idCount = countOccurrences(html, `id="${line.anchor}"`);
    assert(idCount === 1, `Chapter "${ch.urlPath}" expected 1 line anchor id="${line.anchor}", found ${idCount}.`);

    if (line.sa) {
      assert(decoded.includes(line.sa), `Chapter "${ch.urlPath}" missing approved Sanskrit text for line ${line.id}.`);
    } else if (line.omissionReason) {
      assert(
        decoded.includes(line.omissionReason),
        `Chapter "${ch.urlPath}" missing reviewed omission text for line ${line.id}.`
      );
    }

    if (line.iast) {
      assert(
        decoded.includes(line.iast),
        `Chapter "${ch.urlPath}" missing approved IAST text for line ${line.id}.`
      );
    }
  }

  for (const disallowedIast of ch.disallowedIastTexts ?? []) {
    assert(
      !decoded.includes(disallowedIast),
      `Chapter "${ch.urlPath}" leaked disallowed IAST text "${disallowedIast.slice(0, 40)}".`
    );
  }
  if (!ch.hasIast) {
    assert(!html.includes('class="layer-iast"'), `Chapter "${ch.urlPath}" emitted unapproved IAST container.`);
  }

  // Verify exact passages, speaker labels, approved translation/note paragraphs, and absence of withheld layers
  const renderedPassageIds = [...html.matchAll(/data-passage-id="([^"]+)"/g)].map((m) => m[1]);
  const expectedPassageIds = ch.passages.map((p) => p.id);
  assert(
    JSON.stringify(renderedPassageIds) === JSON.stringify(expectedPassageIds),
    `Chapter "${ch.urlPath}" passage IDs mismatch.\nExpected: ${expectedPassageIds.join(", ")}\nGot: ${renderedPassageIds.join(", ")}`
  );

  for (const passage of ch.passages) {
    assert(
      decoded.includes(passage.speakerLabel),
      `Chapter "${ch.urlPath}" missing speaker label "${passage.speakerLabel}" on passage ${passage.id}.`
    );
    if (Array.isArray(passage.sections) && passage.sections.length > 1) {
      for (const sec of passage.sections) {
        assert(
          html.includes(`href="#${sec.fromAnchor}"`),
          `Chapter "${ch.urlPath}" missing subsection anchor "#${sec.fromAnchor}" for ${passage.id} (${sec.id}).`
        );
      }
    }
    for (const tr of passage.translations) {
      for (const para of tr.paragraphs) {
        assert(
          decoded.includes(para),
          `Chapter "${ch.urlPath}" missing or mutated approved translation (${tr.lang}) in passage ${passage.id}.`
        );
      }
    }
    for (const note of passage.notes) {
      for (const para of note.paragraphs) {
        assert(
          decoded.includes(para),
          `Chapter "${ch.urlPath}" missing or mutated approved reading note in passage ${passage.id}.`
        );
      }
    }
  }

  if (ch.isAiWorking) {
    assert(
      decoded.includes("AI-assisted working edition"),
      `AI-working chapter "${ch.urlPath}" missing required English AI-assisted working edition disclosure.`
    );
    assert(
      /not completed human scholarly review|human scholarly review pending/i.test(decoded),
      `AI-working chapter "${ch.urlPath}" missing explicit statement that human scholarly review is incomplete.`
    );
    assert(
      /readings may change/i.test(decoded),
      `AI-working chapter "${ch.urlPath}" missing explicit statement that readings may change.`
    );
    if (ch.hasHindi) {
      assert(
        decoded.includes("एआई-सहायता प्राप्त कार्यशील संस्करण"),
        `AI-working chapter "${ch.urlPath}" with Hindi translation missing Hindi AI-assisted disclosure.`
      );
    }
    assert(
      !decoded.includes("Reviewed chapter text"),
      `AI-working chapter "${ch.urlPath}" falsely displays human-reviewed "Reviewed chapter text" label.`
    );
    if (ch.privateEvidenceRef) {
      assert(
        !decoded.includes(ch.privateEvidenceRef),
        `AI-working chapter "${ch.urlPath}" leaked private ownerAuthorization.evidenceRef.`
      );
    }
  }

  for (const withheld of ch.withheldLayerTexts ?? []) {
    assert(
      !decoded.includes(withheld),
      `Chapter "${ch.urlPath}" leaked withheld translation/note text "${withheld.slice(0, 40)}".`
    );
  }
  if (ch.withheldHeadingText) {
    assert(
      !decoded.includes(ch.withheldHeadingText),
      `Chapter "${ch.urlPath}" leaked unverified originalHeading "${ch.withheldHeadingText.slice(0, 40)}".`
    );
  }
  if (ch.withheldColophonText) {
    assert(
      !decoded.includes(ch.withheldColophonText),
      `Chapter "${ch.urlPath}" leaked unverified colophon "${ch.withheldColophonText.slice(0, 40)}".`
    );
  }
}

function canonicalizeSearchEntry(entry) {
  return JSON.stringify({
    k: entry.k,
    g: entry.g,
    v: entry.v ?? null,
    c: entry.c,
    aw: entry.aw ?? 0,
    r: entry.r,
    rg: entry.rg ?? "",
    u: entry.u,
    ls: entry.ls ?? [],
    f: (entry.f ?? []).map((field) => ({
      l: field.l,
      lk: field.lk,
      g: field.g,
      d: field.d,
      h: field.h
    }))
  });
}

function canonicalizeSearchLine(line) {
  return JSON.stringify({
    id: line.id,
    v: line.v,
    c: line.c,
    aw: line.aw ?? 0,
    u: line.u,
    d: line.d,
    g: line.g,
    l: line.l
  });
}

function verifySearchIndex(outputDir, siteData) {
  const searchIndexPath = path.join(outputDir, "search-index.json");
  assert(existsSync(searchIndexPath), "Release output missing search-index.json.");
  const actual = JSON.parse(readFileSync(searchIndexPath, "utf8"));
  const expected = buildSearchIndexPayload(siteData);

  assert(
    Array.isArray(actual.entries) && actual.entries.length === expected.entries.length,
    `search-index.json entries count mismatch: got ${actual.entries?.length ?? 0}, expected ${expected.entries.length}.`
  );
  assert(
    Array.isArray(actual.lines) && actual.lines.length === expected.lines.length,
    `search-index.json lines count mismatch: got ${actual.lines?.length ?? 0}, expected ${expected.lines.length}.`
  );

  const seenEntrySignatures = new Set();
  const actualEntrySigs = actual.entries.map((entry) => {
    const sig = canonicalizeSearchEntry(entry);
    assert(!seenEntrySignatures.has(sig), `search-index.json contains duplicate entry "${entry.g}".`);
    seenEntrySignatures.add(sig);
    return sig;
  });
  const expectedEntrySigs = expected.entries.map(canonicalizeSearchEntry);
  assert(
    JSON.stringify(actualEntrySigs) === JSON.stringify(expectedEntrySigs),
    "search-index.json entries do not match approved content manifest."
  );

  const seenLineIds = new Set();
  const actualLineSigs = actual.lines.map((line) => {
    assert(!seenLineIds.has(line.id), `search-index.json contains duplicate line "${line.id}".`);
    seenLineIds.add(line.id);
    return canonicalizeSearchLine(line);
  });
  const expectedLineSigs = expected.lines.map(canonicalizeSearchLine);
  assert(
    JSON.stringify(actualLineSigs) === JSON.stringify(expectedLineSigs),
    "search-index.json lines table does not match approved line manifest."
  );

  // Confirm no disallowed IAST or withheld layers appear anywhere in search-index.json
  const rawSearchText = readFileSync(searchIndexPath, "utf8");
  for (const ch of siteData.releaseManifest.chapters) {
    if (ch.privateEvidenceRef) {
      assert(!rawSearchText.includes(ch.privateEvidenceRef), `search-index.json leaked private evidenceRef in ch. ${ch.number}.`);
    }
    for (const disallowed of ch.disallowedIastTexts ?? []) {
      assert(!rawSearchText.includes(disallowed), `search-index.json leaked disallowed IAST in ch. ${ch.number}.`);
    }
    for (const withheld of ch.withheldLayerTexts ?? []) {
      assert(!rawSearchText.includes(withheld), `search-index.json leaked withheld layer in ch. ${ch.number}.`);
    }
    if (ch.withheldHeadingText) {
      assert(!rawSearchText.includes(ch.withheldHeadingText), `search-index.json leaked unverified heading in ch. ${ch.number}.`);
    }
    if (ch.withheldColophonText) {
      assert(!rawSearchText.includes(ch.withheldColophonText), `search-index.json leaked unverified colophon in ch. ${ch.number}.`);
    }
  }
}

export function verifyReleaseOutput(outputDir, siteData) {
  const manifest = siteData.releaseManifest;
  assert(manifest.mode === "release", `Expected release manifest, got "${manifest.mode}".`);
  assert(manifest.chapters.length > 0, "Release manifest contains zero approved chapters.");

  const allFiles = walkFiles(outputDir).filter((f) => /\.(html|json|xml|txt)$/.test(f));
  const privateEvidenceRefs = [
    ...manifest.chapters.map((ch) => ch.privateEvidenceRef),
    manifest.glossary?.privateEvidenceRef
  ].filter(Boolean);
  for (const filePath of allFiles) {
    const rel = path.relative(outputDir, filePath);
    const body = readFileSync(filePath, "utf8");
    for (const marker of FORBIDDEN_RELEASE_MARKERS) {
      assert(!body.includes(marker), `${rel} contains forbidden non-release marker "${marker}".`);
    }
    for (const ref of privateEvidenceRefs) {
      assert(!body.includes(ref), `${rel} leaked private evidence reference "${ref}".`);
    }
  }

  for (const pagePath of ["index.html", "about/index.html", "sources/index.html"]) {
    const full = path.join(outputDir, pagePath);
    assert(existsSync(full), `Missing static canonical page "${pagePath}".`);
    const html = readFileSync(full, "utf8");
    assert(!html.includes("noindex"), `Canonical page "${pagePath}" must not carry noindex.`);
    if (manifest.hasAiWorkingChapters) {
      assert(
        html.includes("AI-assisted working edition"),
        `Canonical page "${pagePath}" must display AI-assisted working edition disclosure when ai-working chapters are published.`
      );
    }
  }

  const glossaryHtmlPath = path.join(outputDir, "glossary/index.html");
  if (existsSync(glossaryHtmlPath)) {
    const gHtml = readFileSync(glossaryHtmlPath, "utf8");
    if (manifest.glossary?.available) {
      assert(!gHtml.includes("noindex"), "Published glossary/index.html must not carry noindex.");
      if (manifest.glossary.isAiWorking || manifest.hasAiWorkingChapters) {
        assert(
          gHtml.includes("AI-assisted working edition"),
          "Published ai-working glossary/index.html must display bilingual AI disclosure."
        );
      }
    } else {
      assert(
        gHtml.includes('content="noindex, nofollow"'),
        "Unpublished glossary/index.html placeholder must carry noindex, nofollow."
      );
    }
  }

  for (const nonIndex of ["search/index.html", "404.html"]) {
    const full = path.join(outputDir, nonIndex);
    assert(existsSync(full), `Missing utility page "${nonIndex}".`);
    const html = readFileSync(full, "utf8");
    assert(html.includes('content="noindex, nofollow"'), `"${nonIndex}" must include noindex.`);
    if (nonIndex === "search/index.html" && manifest.hasAiWorkingChapters) {
      assert(
        html.includes("AI-assisted working edition"),
        'search/index.html must display AI-assisted working edition disclosure when ai-working chapters are published.'
      );
    }
  }

  const allowedSlugs = new Set(manifest.chapters.map((ch) => ch.slug));
  const sectionDir = path.join(outputDir, siteData.edition.sectionSlug);
  assert(existsSync(sectionDir), `Missing section directory "${siteData.edition.sectionSlug}".`);
  const emittedSlugs = readdirSync(sectionDir).filter((name) =>
    statSync(path.join(sectionDir, name)).isDirectory()
  );
  for (const slug of emittedSlugs) {
    assert(allowedSlugs.has(slug), `Unexpected unapproved chapter directory "${slug}" in release output.`);
  }

  for (const ch of manifest.chapters) {
    verifyChapterHtml(path.join(sectionDir, ch.slug, "index.html"), ch);
  }

  const sitemapPath = path.join(outputDir, "sitemap.xml");
  assert(existsSync(sitemapPath), "Release output missing sitemap.xml.");
  const sitemap = readFileSync(sitemapPath, "utf8");
  const locMatches = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert(
    new Set(locMatches).size === locMatches.length,
    "sitemap.xml contains duplicate URLs."
  );
  assert(
    JSON.stringify(locMatches) === JSON.stringify(manifest.sitemapUrls),
    `sitemap.xml URLs do not match release manifest.\nExpected: ${manifest.sitemapUrls.join(", ")}\nGot: ${locMatches.join(", ")}`
  );

  verifySearchIndex(outputDir, siteData);
}
