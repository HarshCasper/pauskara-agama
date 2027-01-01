import {
  evaluatePassageLayerDecision,
  resolveEditionTier
} from "./approval-hash.mjs";

export const ALLOWED_RELEASE_TARGETS = new Set([
  "github-pages",
  "website-only",
  "custom-verified-host"
]);

const TARGET_ALLOWED_SCOPES = {
  "github-pages": new Set(["website-and-public-repo"]),
  "website-only": new Set(["website-only", "website-and-public-repo"]),
  "custom-verified-host": new Set(["custom-verified-host", "website-and-public-repo"])
};

function buildChapter9ExpectedStructure() {
  const expectedVerseIds = [];
  const expectedLineIds = [];
  for (let v = 1; v <= 89; v += 1) {
    expectedVerseIds.push(`9.${v}`);
    expectedLineIds.push(`9.${v}a`);
    if (v < 89) {
      expectedLineIds.push(`9.${v}b`);
    }
  }
  const expectedPassages = [
    { id: "9-p01", from: "9.1a", to: "9.3a", subsectionCount: 0 },
    { id: "9-p02", from: "9.3b", to: "9.11a", subsectionCount: 2 },
    { id: "9-p03", from: "9.11b", to: "9.12a", subsectionCount: 0 },
    { id: "9-p04", from: "9.12b", to: "9.16b", subsectionCount: 0 },
    { id: "9-p05", from: "9.17a", to: "9.17a", subsectionCount: 0 },
    { id: "9-p06", from: "9.17b", to: "9.19a", subsectionCount: 0 },
    { id: "9-p07", from: "9.19b", to: "9.20a", subsectionCount: 0 },
    { id: "9-p08", from: "9.20b", to: "9.22b", subsectionCount: 0 },
    { id: "9-p09", from: "9.23a", to: "9.24a", subsectionCount: 0 },
    { id: "9-p10", from: "9.24b", to: "9.36a", subsectionCount: 3 },
    { id: "9-p11", from: "9.36b", to: "9.59b", subsectionCount: 7 },
    { id: "9-p12", from: "9.60a", to: "9.69b", subsectionCount: 3 },
    { id: "9-p13", from: "9.70a", to: "9.70b", subsectionCount: 0 },
    { id: "9-p14", from: "9.71a", to: "9.79b", subsectionCount: 2 },
    { id: "9-p15", from: "9.80a", to: "9.83a", subsectionCount: 0 },
    { id: "9-p16", from: "9.83b", to: "9.89a", subsectionCount: 2 }
  ];
  return {
    chapter: 9,
    requiredCoverage: "complete",
    expectedVerseCount: 89,
    expectedLineCount: 177,
    expectedPassageCount: 16,
    expectedTranslationUnitCount: 29,
    requiredLanguages: ["en", "hi"],
    expectedVerseIds,
    expectedLineIds,
    expectedPassages
  };
}

export const CHAPTER_9_PUBLICATION_PROFILE = buildChapter9ExpectedStructure();

export function resolveReleaseTarget(env = process.env) {
  const inGitHubActions = String(env.GITHUB_ACTIONS ?? "").trim().toLowerCase() === "true";
  const rawTarget = String(env.RELEASE_TARGET ?? "").trim();

  if (inGitHubActions) {
    if (rawTarget && rawTarget !== "github-pages") {
      throw new Error(
        `GitHub Actions releases require RELEASE_TARGET="github-pages" (received "${rawTarget}").`
      );
    }
    return "github-pages";
  }

  const target = rawTarget || "github-pages";
  if (!ALLOWED_RELEASE_TARGETS.has(target)) {
    throw new Error(
      `Invalid RELEASE_TARGET "${target}". Expected one of: ${[...ALLOWED_RELEASE_TARGETS].join(", ")}.`
    );
  }
  return target;
}

export function evaluateDistributionScopeForTarget(scope, target, subjectLabel) {
  const label = typeof subjectLabel === "number" ? `Chapter ${subjectLabel}` : String(subjectLabel || "Content");
  if (!ALLOWED_RELEASE_TARGETS.has(target)) {
    return {
      allowed: false,
      error: `Invalid release target "${target}". Expected one of: ${[...ALLOWED_RELEASE_TARGETS].join(", ")}.`
    };
  }
  const allowedScopes = TARGET_ALLOWED_SCOPES[target];
  if (!allowedScopes.has(scope)) {
    if (target === "github-pages") {
      return {
        allowed: false,
        error:
          `${label} has ownerAuthorization.distributionScope="${scope || "unset"}", ` +
          'which is not permitted for RELEASE_TARGET="github-pages" or a public Git repository. ' +
          'GitHub releases require distributionScope="website-and-public-repo". ' +
          'For a website-only static build outside GitHub, run locally with RELEASE_TARGET=website-only and keep the JSON outside public Git.'
      };
    }
    return {
      allowed: false,
      error:
        `${label} has ownerAuthorization.distributionScope="${scope || "unset"}", ` +
        `which is not permitted for RELEASE_TARGET="${target}" (allowed: ${[...allowedScopes].join(", ")}).`
    };
  }
  return { allowed: true, error: null };
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isFrameActiveForTier(frame, editionTier) {
  if (!frame || !isNonEmptyString(frame.sa)) {
    return false;
  }
  if (!Array.isArray(frame.pages) || frame.pages.length === 0) {
    return false;
  }
  if (editionTier === "ai-working") {
    return frame.aiReviewed === true;
  }
  return frame.verified === true;
}

function checkNoDraftOrUnclearedLayers(chapterData, editionTier, allowTestFixtures, errors) {
  for (const passage of chapterData.passages ?? []) {
    for (const [idx, tr] of (passage.translations ?? []).entries()) {
      const dec = evaluatePassageLayerDecision(passage, tr, { allowTestFixtures, editionTier });
      if (!dec.approved) {
        errors.push(
          `Passage ${passage.id} translation[${idx}] (${tr.lang ?? "unknown"}) is withheld, draft, uncleared, or stale (${dec.reason}).`
        );
      }
    }
    for (const [idx, note] of (passage.notes ?? []).entries()) {
      const dec = evaluatePassageLayerDecision(passage, note, { allowTestFixtures, editionTier });
      if (!dec.approved) {
        errors.push(
          `Passage ${passage.id} note[${idx}] (${note.lang ?? "unknown"}) is withheld, draft, uncleared, or stale (${dec.reason}).`
        );
      }
    }
  }
}

export function evaluateChapterCompleteness(
  chapterData,
  { allowTestFixtures = false, enforceChapter9Bilingual = true } = {}
) {
  const errors = [];
  const editionTier = resolveEditionTier(chapterData);

  // For any published ai-working chapter, disallow silently withheld/draft/uncleared layers
  if (editionTier === "ai-working") {
    checkNoDraftOrUnclearedLayers(chapterData, editionTier, allowTestFixtures, errors);
  }

  // Chapter 9 specific full bilingual completeness contract (partial editions remain supported on other chapters)
  if (!enforceChapter9Bilingual || chapterData?.chapter !== CHAPTER_9_PUBLICATION_PROFILE.chapter) {
    return { complete: errors.length === 0, errors };
  }

  const profile = CHAPTER_9_PUBLICATION_PROFILE;

  if (chapterData.coverage !== profile.requiredCoverage) {
    errors.push(
      `Chapter 9 bilingual publication requires coverage="${profile.requiredCoverage}" (currently "${chapterData.coverage ?? "unset"}").`
    );
  }

  const actualVerses = chapterData.verses ?? [];
  const actualVerseIds = actualVerses.map((v) => v.id);
  if (actualVerseIds.length !== profile.expectedVerseCount) {
    errors.push(
      `Chapter 9 requires exactly ${profile.expectedVerseCount} verse groups (found ${actualVerseIds.length}).`
    );
  } else {
    for (let i = 0; i < profile.expectedVerseIds.length; i += 1) {
      if (actualVerseIds[i] !== profile.expectedVerseIds[i]) {
        errors.push(
          `Chapter 9 verse group mismatch at index ${i}: expected "${profile.expectedVerseIds[i]}", found "${actualVerseIds[i]}".`
        );
        break;
      }
    }
  }

  const actualLines = actualVerses.flatMap((v) => v.lines ?? []);
  const actualLineIds = actualLines.map((l) => l.id);
  if (actualLineIds.length !== profile.expectedLineCount) {
    errors.push(
      `Chapter 9 requires exactly ${profile.expectedLineCount} Sanskrit lines (found ${actualLineIds.length}).`
    );
  } else {
    for (let i = 0; i < profile.expectedLineIds.length; i += 1) {
      if (actualLineIds[i] !== profile.expectedLineIds[i]) {
        errors.push(
          `Chapter 9 line ID mismatch at index ${i}: expected "${profile.expectedLineIds[i]}", found "${actualLineIds[i]}".`
        );
        break;
      }
    }
  }
  const blankLines = actualLines.filter((l) => !isNonEmptyString(l.sa)).map((l) => l.id);
  if (blankLines.length > 0) {
    errors.push(
      `Chapter 9 requires non-empty Sanskrit on all ${profile.expectedLineCount} lines (blank: ${blankLines.slice(0, 5).join(", ")}).`
    );
  }

  const actualPassages = chapterData.passages ?? [];
  if (actualPassages.length !== profile.expectedPassageCount) {
    errors.push(
      `Chapter 9 requires exactly ${profile.expectedPassageCount} passages (found ${actualPassages.length}).`
    );
  }

  let totalUnits = 0;
  let readyEnTrans = 0;
  let readyHiTrans = 0;
  let readyEnNotes = 0;
  let readyHiNotes = 0;

  for (let i = 0; i < Math.min(actualPassages.length, profile.expectedPassages.length); i += 1) {
    const p = actualPassages[i];
    const exp = profile.expectedPassages[i];
    if (p.id !== exp.id || p.from !== exp.from || p.to !== exp.to) {
      errors.push(
        `Chapter 9 passage[${i}] mismatch: expected ${exp.id} (${exp.from}..${exp.to}), found ${p.id ?? "unset"} (${p.from ?? "unset"}..${p.to ?? "unset"}).`
      );
    }
    const secCount = Array.isArray(p.sections) ? p.sections.length : 0;
    if (secCount !== exp.subsectionCount) {
      errors.push(
        `Chapter 9 passage ${p.id} requires ${exp.subsectionCount} subsection(s) (found ${secCount}).`
      );
    }
    totalUnits += secCount > 0 ? secCount : 1;

    for (const lang of profile.requiredLanguages) {
      const matchingTr = (p.translations ?? []).filter((tr) => tr.lang === lang);
      if (matchingTr.length !== 1) {
        errors.push(`Chapter 9 passage ${p.id} requires exactly 1 "${lang}" translation (found ${matchingTr.length}).`);
      } else if (evaluatePassageLayerDecision(p, matchingTr[0], { allowTestFixtures, editionTier }).approved) {
        if (lang === "en") readyEnTrans += 1;
        if (lang === "hi") readyHiTrans += 1;
      }

      const matchingNote = (p.notes ?? []).filter((n) => n.lang === lang);
      if (matchingNote.length !== 1) {
        errors.push(`Chapter 9 passage ${p.id} requires exactly 1 "${lang}" reading note (found ${matchingNote.length}).`);
      } else if (evaluatePassageLayerDecision(p, matchingNote[0], { allowTestFixtures, editionTier }).approved) {
        if (lang === "en") readyEnNotes += 1;
        if (lang === "hi") readyHiNotes += 1;
      }
    }
  }

  if (actualPassages.length === profile.expectedPassageCount && totalUnits !== profile.expectedTranslationUnitCount) {
    errors.push(
      `Chapter 9 requires exactly ${profile.expectedTranslationUnitCount} translation units across 16 passages (found ${totalUnits}).`
    );
  }
  if (readyEnTrans !== profile.expectedPassageCount) {
    errors.push(`Chapter 9 requires ${profile.expectedPassageCount} eligible English translations (found ${readyEnTrans}).`);
  }
  if (readyHiTrans !== profile.expectedPassageCount) {
    errors.push(`Chapter 9 requires ${profile.expectedPassageCount} eligible Hindi translations (found ${readyHiTrans}).`);
  }
  if (readyEnNotes !== profile.expectedPassageCount) {
    errors.push(`Chapter 9 requires ${profile.expectedPassageCount} eligible English reading notes (found ${readyEnNotes}).`);
  }
  if (readyHiNotes !== profile.expectedPassageCount) {
    errors.push(`Chapter 9 requires ${profile.expectedPassageCount} eligible Hindi reading notes (found ${readyHiNotes}).`);
  }

  if (!isFrameActiveForTier(chapterData.originalHeading, editionTier)) {
    errors.push(
      editionTier === "ai-working"
        ? "Chapter 9 requires a non-empty originalHeading with pages and aiReviewed=true (cannot be withheld)."
        : "Chapter 9 requires a non-empty originalHeading with pages and verified=true."
    );
  }
  if (!isFrameActiveForTier(chapterData.colophon, editionTier)) {
    errors.push(
      editionTier === "ai-working"
        ? "Chapter 9 requires a non-empty colophon with pages and aiReviewed=true (cannot be withheld)."
        : "Chapter 9 requires a non-empty colophon with pages and verified=true."
    );
  }

  return { complete: errors.length === 0, errors };
}
