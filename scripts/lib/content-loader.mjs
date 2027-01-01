import { readFileSync, readdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { formatPageRange } from "../../src/assets/js/text-utils.js";
import {
  evaluateLineIastDecision,
  evaluateOwnerAuthorizationDecision,
  evaluatePassageLayerDecision,
  resolveEditionTier
} from "./approval-hash.mjs";
import {
  evaluateChapterCompleteness,
  evaluateDistributionScopeForTarget,
  resolveReleaseTarget
} from "./release-policy.mjs";
import { validateChapter, validateChapterFileSet, validateChapterMap } from "./validator.mjs";
import { buildChapterStream } from "./render-stream.mjs";
import { loadGlossaryForMode } from "./glossary-loader.mjs";
import { resolveSiteConfig } from "./site-config.mjs";
import { buildLineAnchor } from "./reserved-ids.mjs";

const ALLOWED_MODES = new Set(["release", "preview", "stress", "editorial"]);
export const AI_DISCLOSURE_GLOBAL_EN =
  "AI-assisted working edition: the Sanskrit transcription and translations have not completed human scholarly review, and readings may change.";
export const AI_DISCLOSURE_GLOBAL_HI =
  "एआई-सहायता प्राप्त कार्यशील संस्करण: संस्कृत पाठ और अनुवाद की मानव विद्वानों द्वारा समीक्षा अभी शेष है; पाठ और अनुवाद में परिवर्तन संभव है।";

function parseRequiredChapters(rawValue) {
  const cleaned = String(rawValue ?? "").trim();
  if (!cleaned) {
    return [];
  }
  const parsed = cleaned
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => Number(part));
  for (const num of parsed) {
    if (!Number.isInteger(num) || num < 1) {
      throw new Error(`Invalid REQUIRE_CHAPTERS value "${cleaned}". Expected comma-separated chapter numbers.`);
    }
  }
  return [...new Set(parsed)];
}

function readJsonFile(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function listChapterJsonFiles(dirPath) {
  if (!dirPath || !existsSync(dirPath)) {
    return [];
  }
  return readdirSync(dirPath)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => path.join(dirPath, name));
}

function readAndValidateSet(dirPath, repoRoot, edition, chapterMap, options) {
  const files = listChapterJsonFiles(dirPath);
  const records = files.map((filePath) => ({
    filePath,
    fileLabel: path.relative(repoRoot, filePath) || path.basename(filePath),
    data: readJsonFile(filePath)
  }));

  const setCheck = validateChapterFileSet(records, {
    requireCanonicalFilename: options.requireCanonicalFilename
  });
  if (!setCheck.valid) {
    throw new Error(`Chapter file set validation failed:\n${setCheck.errors.join("\n")}`);
  }

  for (const record of records) {
    const check = validateChapter(record.data, edition, chapterMap, {
      fileLabel: record.fileLabel,
      enforceProductionNoTestOnly: options.enforceProductionNoTestOnly
    });
    if (!check.valid) {
      throw new Error(`Validation failed:\n${check.errors.join("\n")}`);
    }
  }

  return records;
}

function loadChaptersForMode(repoRoot, mode, env, edition, chapterMap) {
  const allowTestFixtures = env.ALLOW_TEST_FIXTURES === "1";
  const allowAiWorking = env.ALLOW_AI_WORKING_EDITION === "1";

  if (mode === "release") {
    const releaseTarget = resolveReleaseTarget(env);
    const releaseDir = env.RELEASE_CHAPTERS_DIR
      ? path.resolve(repoRoot, env.RELEASE_CHAPTERS_DIR)
      : path.join(repoRoot, "content", "chapters");

    const records = readAndValidateSet(releaseDir, repoRoot, edition, chapterMap, {
      requireCanonicalFilename: true,
      enforceProductionNoTestOnly: !allowTestFixtures
    });
    const eligible = [];
    const skippedAiWorkingWithoutOptIn = [];

    for (const rec of records) {
      const { data } = rec;
      const tier = resolveEditionTier(data);
      if (data.status !== "published") {
        continue;
      }
      if (tier === "ai-working") {
        if (!allowAiWorking) {
          skippedAiWorkingWithoutOptIn.push(data.chapter);
          continue;
        }
        const authCheck = evaluateOwnerAuthorizationDecision(data);
        if (!authCheck.authorized) {
          throw new Error(
            `AI-assisted working edition release blocked for chapter ${data.chapter}:\n${authCheck.errors.join("\n")}`
          );
        }
        const scopeCheck = evaluateDistributionScopeForTarget(
          data.ownerAuthorization?.distributionScope,
          releaseTarget,
          data.chapter
        );
        if (!scopeCheck.allowed) {
          throw new Error(
            `AI-assisted working edition release blocked for chapter ${data.chapter}:\n${scopeCheck.error}`
          );
        }
        const completenessCheck = evaluateChapterCompleteness(data, { allowTestFixtures });
        if (!completenessCheck.complete) {
          throw new Error(
            `AI-assisted working edition release blocked for chapter ${data.chapter}:\n${completenessCheck.errors.join("\n")}`
          );
        }
        eligible.push({ ...rec, fromDraftOverlay: false, editionTier: "ai-working" });
        continue;
      }
      if (data.review?.state === "approved" && data.review?.rightsCleared === true) {
        eligible.push({ ...rec, fromDraftOverlay: false, editionTier: "human-reviewed" });
      }
    }

    if (allowAiWorking && !eligible.some((rec) => rec.editionTier === "ai-working")) {
      throw new Error(
        "AI-assisted working edition release aborted: ALLOW_AI_WORKING_EDITION=1 was requested, " +
          "but no eligible, rights-cleared, owner-authorized ai-working chapter exists in the release directory. " +
          "Opt-in alone never grants clearance and never falls back to drafts, previews, or prior builds."
      );
    }

    if (!allowAiWorking && eligible.length === 0 && skippedAiWorkingWithoutOptIn.length > 0) {
      throw new Error(
        `Release build aborted: chapter(s) ${skippedAiWorkingWithoutOptIn.join(", ")} use editionTier="ai-working", ` +
          "which requires explicit opt-in (ALLOW_AI_WORKING_EDITION=1) and is disabled by default."
      );
    }

    return eligible;
  }

  if (mode === "editorial") {
    const canonicalDir = env.RELEASE_CHAPTERS_DIR
      ? path.resolve(repoRoot, env.RELEASE_CHAPTERS_DIR)
      : path.join(repoRoot, "content", "chapters");
    const draftsDir = env.EDITORIAL_CHAPTERS_DIR
      ? path.resolve(repoRoot, env.EDITORIAL_CHAPTERS_DIR)
      : path.join(repoRoot, "drafts", "chapters");

    const canonicalRecords = readAndValidateSet(canonicalDir, repoRoot, edition, chapterMap, {
      requireCanonicalFilename: true,
      enforceProductionNoTestOnly: false
    });
    const draftRecords = readAndValidateSet(draftsDir, repoRoot, edition, chapterMap, {
      requireCanonicalFilename: true,
      enforceProductionNoTestOnly: false
    });

    const byChapter = new Map();
    for (const rec of canonicalRecords) {
      byChapter.set(rec.data.chapter, { ...rec, fromDraftOverlay: false });
    }
    for (const rec of draftRecords) {
      byChapter.set(rec.data.chapter, { ...rec, fromDraftOverlay: true });
    }
    return [...byChapter.values()];
  }

  if (mode === "preview") {
    const previewDir = path.join(repoRoot, "fixtures", "preview", "chapters");
    return readAndValidateSet(previewDir, repoRoot, edition, chapterMap, {
      requireCanonicalFilename: true,
      enforceProductionNoTestOnly: false
    }).map((rec) => ({ ...rec, fromDraftOverlay: false }));
  }

  const previewFiles = listChapterJsonFiles(path.join(repoRoot, "fixtures", "preview", "chapters"));
  const stressFiles = listChapterJsonFiles(path.join(repoRoot, "fixtures", "stress", "chapters"));
  const combined = [...previewFiles, ...stressFiles].map((filePath) => ({
    filePath,
    fileLabel: path.relative(repoRoot, filePath),
    data: readJsonFile(filePath),
    fromDraftOverlay: false
  }));
  const setCheck = validateChapterFileSet(combined, { requireCanonicalFilename: true });
  if (!setCheck.valid) {
    throw new Error(`Stress fixture set validation failed:\n${setCheck.errors.join("\n")}`);
  }
  for (const rec of combined) {
    const check = validateChapter(rec.data, edition, chapterMap, {
      fileLabel: rec.fileLabel,
      enforceProductionNoTestOnly: false
    });
    if (!check.valid) {
      throw new Error(`Validation failed:\n${check.errors.join("\n")}`);
    }
  }
  return combined;
}

function buildCanonicalUrl(origin, pathPrefix, pagePath) {
  const cleanPage = pagePath === "/" ? "" : pagePath.replace(/^\/+/, "");
  return `${origin}${pathPrefix}${cleanPage}`;
}

function buildAdaptiveChapterDescription(chapter, meta, capabilities, edition) {
  const isAiWorking = resolveEditionTier(chapter) === "ai-working";
  if (chapter.summary && chapter.summary.trim()) {
    const trimmed = chapter.summary.trim();
    if (isAiWorking && !/AI-assisted working edition/i.test(trimmed)) {
      return `AI-assisted working edition (human scholarly review pending). ${trimmed}`;
    }
    return trimmed;
  }
  const layerParts = ["Sanskrit"];
  if (capabilities.hasIast) layerParts.push("IAST");
  if (capabilities.availableTranslations.includes("en")) layerParts.push("English");
  if (capabilities.availableTranslations.includes("hi")) layerParts.push("Hindi");
  if (isAiWorking) {
    return `${edition.work} ${edition.section}, Chapter ${meta.number} (${meta.workingTitle}): AI-assisted working edition (human scholarly review pending) with ${layerParts.join(", ")}.`;
  }
  return `${edition.work} ${edition.section}, Chapter ${meta.number} (${meta.workingTitle}), with ${layerParts.join(", ")}.`;
}

function buildHomeStatusSummary(rawChapter, verseRange, ui, fromDraftOverlay) {
  if (fromDraftOverlay || rawChapter.status === "draft") {
    return verseRange ? `${ui.home.statusDraft} · ${verseRange}` : ui.home.statusDraft;
  }
  if (rawChapter.status === "preview" || rawChapter.status === "stress") {
    return verseRange ? `${ui.home.statusPreview} · ${verseRange}` : ui.home.statusPreview;
  }
  if (resolveEditionTier(rawChapter) === "ai-working") {
    return verseRange
      ? `AI-assisted working edition · ${verseRange}`
      : "AI-assisted working edition";
  }
  if (rawChapter.coverage === "partial") {
    return verseRange ? `${ui.home.statusPartial} · ${verseRange}` : ui.home.statusPartial;
  }
  return ui.home.statusPublished;
}

function resolveRevisionId(repoRoot, env) {
  const fromEnv = String(env.SITE_REVISION || env.GITHUB_SHA || "").trim();
  if (fromEnv) {
    return fromEnv.slice(0, 12);
  }
  try {
    return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch (_) {
    return "";
  }
}

function collectChapterReleaseManifest(ch, rawChapter, allowTestFixtures) {
  const renderedLines = [];
  const renderedPassages = [];

  for (const item of ch.stream) {
    if (item.type === "verse-segment") {
      for (const line of item.lines) {
        renderedLines.push({
          id: line.id,
          anchor: line.anchor,
          sa: line.sa ?? null,
          iast: line.iast ?? null,
          omissionReason: line.omission?.reason ?? null
        });
      }
    } else if (item.type === "passage") {
      renderedPassages.push({
        id: item.id,
        fromAnchor: item.fromAnchor,
        rangeLabel: item.rangeLabel,
        speakerLabel: item.speakerLabel,
        sections: (item.sections ?? []).map((sec) => ({
          id: sec.sectionId,
          from: sec.from,
          to: sec.to,
          fromAnchor: sec.fromAnchor,
          rangeLabel: sec.rangeLabel
        })),
        translations: item.translations.map((tr) => ({
          lang: tr.lang,
          text: tr.text,
          paragraphs: tr.paragraphs
        })),
        notes: item.notes.map((n) => ({
          lang: n.lang,
          text: n.text,
          paragraphs: n.paragraphs
        }))
      });
    }
  }

  const disallowedIastTexts = [];
  for (const verse of rawChapter.verses) {
    for (const line of verse.lines) {
      if (line.iast && !evaluateLineIastDecision(rawChapter, line).approved) {
        disallowedIastTexts.push(line.iast);
      }
    }
  }

  const editionTier = resolveEditionTier(rawChapter);
  const withheldLayerTexts = [];
  for (const passage of rawChapter.passages ?? []) {
    for (const tr of passage.translations ?? []) {
      if (!evaluatePassageLayerDecision(passage, tr, { allowTestFixtures, editionTier }).approved && tr.text) {
        withheldLayerTexts.push(tr.text);
      }
    }
    for (const note of passage.notes ?? []) {
      if (!evaluatePassageLayerDecision(passage, note, { allowTestFixtures, editionTier }).approved && note.text) {
        withheldLayerTexts.push(note.text);
      }
    }
  }

  const headingActive =
    rawChapter.originalHeading?.verified === true ||
    (editionTier === "ai-working" && rawChapter.originalHeading?.aiReviewed === true);
  const colophonActive =
    rawChapter.colophon?.verified === true ||
    (editionTier === "ai-working" && rawChapter.colophon?.aiReviewed === true);

  const withheldHeadingText =
    rawChapter.originalHeading?.sa && !headingActive ? rawChapter.originalHeading.sa : null;
  const withheldColophonText =
    rawChapter.colophon?.sa && !colophonActive ? rawChapter.colophon.sa : null;

  return {
    number: ch.number,
    slug: ch.slug,
    editionTier,
    isAiWorking: editionTier === "ai-working",
    hasHindi: ch.capabilities.availableTranslations.includes("hi"),
    aiDisclosureEn: ch.aiDisclosure?.summaryEn ?? null,
    aiDisclosureHi: ch.aiDisclosure?.summaryHi ?? null,
    privateEvidenceRef: rawChapter.ownerAuthorization?.evidenceRef ?? null,
    urlPath: ch.urlPath,
    canonicalUrl: ch.canonicalUrl,
    hasIast: ch.capabilities.hasIast,
    translations: ch.capabilities.availableTranslations,
    verseAnchors: ch.verses.map((v) => v.anchor),
    lineAnchors: ch.lineJumpItems.map((l) => l.anchor),
    lines: renderedLines,
    passages: renderedPassages,
    disallowedIastTexts,
    withheldLayerTexts,
    withheldHeadingText,
    withheldColophonText
  };
}

export function loadSiteData({ repoRoot, env = process.env } = {}) {
  const mode = env.BUILD_MODE || "release";
  if (!ALLOWED_MODES.has(mode)) {
    throw new Error(`Unsupported BUILD_MODE "${mode}". Expected release, preview, stress, or editorial.`);
  }

  const contentDir = path.join(repoRoot, "content");
  const edition = readJsonFile(path.join(contentDir, "edition.json"));
  if (env.SITE_CORRECTIONS_URL !== undefined) {
    edition.corrections = {
      ...(edition.corrections ?? {}),
      issueUrlBase: String(env.SITE_CORRECTIONS_URL).trim()
    };
  }
  const revision = resolveRevisionId(repoRoot, env);
  const chapterMap = readJsonFile(path.join(contentDir, "chapter-map.json"));
  const terms = readJsonFile(path.join(contentDir, "terms.json"));
  const ui = readJsonFile(path.join(contentDir, "ui.en.json"));
  const corrections = readJsonFile(path.join(contentDir, "corrections.json"));

  const mapValidation = validateChapterMap(chapterMap, edition);
  if (!mapValidation.valid) {
    throw new Error(`Invalid chapter-map.json:\n${mapValidation.errors.join("\n")}`);
  }

  const { origin, pathPrefix } = resolveSiteConfig(repoRoot, env);
  const allowTestFixtures = env.ALLOW_TEST_FIXTURES === "1";
  const allowAiWorking = env.ALLOW_AI_WORKING_EDITION === "1";
  const isRelease = mode === "release";
  const releaseTarget = isRelease ? resolveReleaseTarget(env) : null;
  const requiredChapters = isRelease ? parseRequiredChapters(env.REQUIRE_CHAPTERS) : [];
  const isPreview = mode === "preview" || mode === "stress";
  const isStress = mode === "stress";
  const isEditorial = mode === "editorial";
  const noindexSite = !isRelease;

  const loadedRecords = loadChaptersForMode(repoRoot, mode, env, edition, chapterMap);
  const loadedByNumber = new Map(loadedRecords.map((rec) => [rec.data.chapter, rec]));

  if (isRelease && loadedByNumber.size === 0) {
    throw new Error(
      "Release build aborted: no approved, rights-cleared chapters exist in the release directory. " +
        "Use `npm run dev` for demonstration fixtures or `npm run dev:editorial` to proofread drafts."
    );
  }
  if (isRelease && requiredChapters.length > 0) {
    const missingRequired = requiredChapters.filter((num) => !loadedByNumber.has(num));
    if (missingRequired.length > 0) {
      throw new Error(
        `Release build aborted: required chapter(s) ${missingRequired.join(", ")} are absent, incomplete, unauthorized, or ineligible.`
      );
    }
  }

  const readableChapters = [];
  const allChapters = chapterMap.chapters.map((meta) => {
    const loaded = loadedByNumber.get(meta.number);
    const paddedNumber = String(meta.number).padStart(2, "0");
    const urlPath = `/${edition.sectionSlug}/${meta.slug}/`;

    if (!loaded) {
      return {
        ...meta,
        paddedNumber,
        urlPath,
        available: false,
        statusLabel: ui.home.statusInPreparation,
        homeMetaLabel: ui.home.statusInPreparation
      };
    }

    const rawChapter = loaded.data;
    const editionTier = resolveEditionTier(rawChapter);
    const isAiWorking = editionTier === "ai-working";
    const { stream, capabilities } = buildChapterStream(rawChapter, edition, ui, isRelease, {
      allowTestFixtures
    });
    const chapterSource = (edition.sources ?? []).find((s) => s.id === rawChapter.sourceId);
    const buildFramedSanskrit = (obj) => {
      if (!obj || !obj.sa || !String(obj.sa).trim()) return null;
      const isVerified = obj.verified === true;
      const isAiReviewedFrame = isAiWorking && obj.aiReviewed === true;
      if (isRelease && !isVerified && !isAiReviewedFrame) return null;
      const pageRange = Array.isArray(obj.pages) && obj.pages.length > 0 ? formatPageRange(obj.pages) : "";
      const sourcePrefix = chapterSource?.shortLabel ?? rawChapter.sourceId ?? "";
      return {
        sa: String(obj.sa).trim(),
        iast: obj.iast ?? null,
        pages: Array.isArray(obj.pages) ? obj.pages : [],
        verified: isVerified,
        aiReviewed: isAiReviewedFrame,
        isDraft: !isVerified && !isAiReviewedFrame,
        pageRangeLabel: pageRange,
        sourceCitation: pageRange && sourcePrefix ? `${sourcePrefix} ${pageRange}` : pageRange
      };
    };
    const verifiedHeading = buildFramedSanskrit(rawChapter.originalHeading);
    const verifiedColophon = buildFramedSanskrit(rawChapter.colophon);
    const aiDisclosure = isAiWorking
      ? {
          disclosed: true,
          summaryEn: rawChapter.aiDisclosure?.summaryEn?.trim() || AI_DISCLOSURE_GLOBAL_EN,
          summaryHi: rawChapter.aiDisclosure?.summaryHi?.trim() || AI_DISCLOSURE_GLOBAL_HI,
          authorizedAt: rawChapter.ownerAuthorization?.authorizedAt ?? null,
          distributionScope: rawChapter.ownerAuthorization?.distributionScope ?? null
        }
      : null;

    const firstVerse = rawChapter.verses[0];
    const lastVerse = rawChapter.verses[rawChapter.verses.length - 1];
    const verseRange =
      firstVerse && lastVerse
        ? firstVerse.id === lastVerse.id
          ? firstVerse.id
          : `${firstVerse.id}–${lastVerse.id}`
        : "";

    const primaryAlias = meta.aliases?.[0] ?? null;
    const pageTitle = primaryAlias
      ? `${primaryAlias} · ${meta.workingTitle} | ${edition.work} ${meta.number}`
      : `${meta.workingTitle} | ${edition.work} ${meta.number}`;

    const lineJumpItems = rawChapter.verses.flatMap((verse) =>
      verse.lines.map((line) => ({
        id: line.id,
        verseId: verse.id,
        anchor: buildLineAnchor(verse.anchor, verse.id, line.id, verse.kind ?? "verse")
      }))
    );

    const homeMetaLabel = buildHomeStatusSummary(rawChapter, verseRange, ui, loaded.fromDraftOverlay);
    const adaptiveDescription = buildAdaptiveChapterDescription(
      rawChapter,
      meta,
      capabilities,
      edition
    );

    const fullChapter = {
      ...meta,
      paddedNumber,
      urlPath,
      canonicalUrl: buildCanonicalUrl(origin, pathPrefix, urlPath),
      available: true,
      editionTier,
      isAiWorking,
      aiDisclosure,
      status: rawChapter.status,
      coverage: rawChapter.coverage,
      iastApproval: rawChapter.iastApproval,
      fromDraftOverlay: loaded.fromDraftOverlay,
      coverageLabel:
        loaded.fromDraftOverlay || rawChapter.status === "draft"
          ? ui.reader.coverageLabels.draft
          : isAiWorking
            ? "AI-assisted working edition (human scholarly review pending; readings may change)"
            : ui.reader.coverageLabels[rawChapter.coverage] ?? "",
      statusLabel: homeMetaLabel,
      homeMetaLabel,
      sourceId: rawChapter.sourceId,
      originalHeading: verifiedHeading,
      colophon: verifiedColophon,
      languageSummary: [
        "Sanskrit",
        ...(capabilities.availableTranslations.includes("en") ? ["English"] : []),
        ...(capabilities.availableTranslations.includes("hi") ? ["Hindi"] : [])
      ].join(" · "),
      summary: rawChapter.summary ?? "",
      metaDescription: adaptiveDescription,
      pageTitle,
      verses: rawChapter.verses,
      passages: rawChapter.passages,
      verseCount: rawChapter.verses.length,
      verseRange,
      verseJumpItems: rawChapter.verses.map((verse) => ({
        id: verse.id,
        anchor: verse.anchor,
        label: verse.displayNumber ?? verse.id,
        lines: verse.lines.map((line) => ({
          id: line.id,
          anchor: buildLineAnchor(verse.anchor, verse.id, line.id, verse.kind ?? "verse")
        }))
      })),
      lineJumpItems,
      stream,
      capabilities,
      prevChapter: null,
      nextChapter: null
    };

    readableChapters.push(fullChapter);
    return fullChapter;
  });

  readableChapters.sort((a, b) => a.number - b.number);
  for (let i = 0; i < readableChapters.length; i += 1) {
    readableChapters[i].prevChapter = i > 0 ? readableChapters[i - 1] : null;
    readableChapters[i].nextChapter =
      i < readableChapters.length - 1 ? readableChapters[i + 1] : null;
  }

  const chapterJumpIndex = readableChapters.map((ch) => ({
    number: ch.number,
    slug: ch.slug,
    title: ch.workingTitle,
    urlPath: ch.urlPath,
    verseRange: ch.verseRange,
    verses: ch.verseJumpItems
  }));

  const glossary = loadGlossaryForMode(repoRoot, mode, env, readableChapters);

  const sitemapUrls = isRelease
    ? [
        buildCanonicalUrl(origin, pathPrefix, "/"),
        buildCanonicalUrl(origin, pathPrefix, "/about/"),
        buildCanonicalUrl(origin, pathPrefix, "/sources/"),
        ...(glossary.available ? [buildCanonicalUrl(origin, pathPrefix, "/glossary/")] : []),
        ...readableChapters.map((ch) => ch.canonicalUrl)
      ]
    : [];

  const activeLayerLabels = new Set(["Sanskrit"]);
  for (const ch of readableChapters) {
    if (ch.capabilities.hasIast) activeLayerLabels.add("IAST transliteration");
    if (ch.capabilities.availableTranslations.includes("en")) activeLayerLabels.add("English");
    if (ch.capabilities.availableTranslations.includes("hi")) activeLayerLabels.add("Hindi");
  }
  const hasAiWorkingChapters = readableChapters.some((ch) => ch.isAiWorking) || (glossary.available && glossary.isAiWorking);
  const adaptiveSiteDescription =
    readableChapters.length > 0
      ? hasAiWorkingChapters
        ? `Digital reader for the ${edition.work} ${edition.section} including AI-assisted working edition chapters (human scholarly review pending) with ${[...activeLayerLabels].join(", ")} and source page references.`
        : `Digital reader for the ${edition.work} ${edition.section} with ${[...activeLayerLabels].join(", ")} and source page references.`
      : edition.description;

  const releaseManifest = {
    mode,
    releaseTarget,
    origin,
    pathPrefix,
    allowAiWorking,
    hasAiWorkingChapters,
    aiDisclosureGlobalEn: AI_DISCLOSURE_GLOBAL_EN,
    aiDisclosureGlobalHi: AI_DISCLOSURE_GLOBAL_HI,
    sitemapUrls,
    glossary: {
      available: glossary.available,
      editionTier: glossary.editionTier,
      isAiWorking: glossary.isAiWorking,
      privateEvidenceRef: glossary.privateEvidenceRef,
      entryCount: glossary.entries.length,
      canonicalUrl: buildCanonicalUrl(origin, pathPrefix, "/glossary/")
    },
    chapters: readableChapters.map((ch) =>
      collectChapterReleaseManifest(ch, loadedByNumber.get(ch.number).data, allowTestFixtures)
    )
  };

  const totalVerseCount = readableChapters.reduce((sum, ch) => sum + ch.verseCount, 0);
  const totalLineCount = readableChapters.reduce((sum, ch) => sum + ch.lineJumpItems.length, 0);

  return {
    mode,
    releaseTarget,
    isRelease,
    isPreview,
    isStress,
    isEditorial,
    noindexSite,
    allowAiWorking,
    hasAiWorkingChapters,
    aiDisclosureGlobalEn: AI_DISCLOSURE_GLOBAL_EN,
    aiDisclosureGlobalHi: AI_DISCLOSURE_GLOBAL_HI,
    origin,
    pathPrefix,
    revision,
    siteUrl: buildCanonicalUrl(origin, pathPrefix, "/"),
    adaptiveSiteDescription,
    edition,
    chapterMap,
    terms,
    ui,
    corrections,
    glossary,
    totalVerseCount,
    totalLineCount,
    allChapters,
    readableChapters,
    chapterJumpIndex,
    sitemapUrls,
    releaseManifest,
    canonicalUrlFor: (pagePath) => buildCanonicalUrl(origin, pathPrefix, pagePath)
  };
}
