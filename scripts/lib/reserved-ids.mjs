export const RESERVED_HTML_IDS = new Set([
  "top",
  "main-content",
  "live-status",
  "site-jump-data",
  "display-toggle",
  "display-panel",
  "display-close",
  "theme-toggle",
  "pref-iast",
  "save-place-btn",
  "remove-place-btn",
  "save-place-status",
  "storage-notice",
  "saved-place-banner",
  "saved-place-link",
  "saved-place-clear",
  "contents-heading",
  "jump-disclosure",
  "jump-form",
  "jump-ref-input",
  "jump-chapter-select",
  "jump-verse-select",
  "jump-feedback",
  "jump-select-btn",
  "reveal-layer-banner",
  "search-form",
  "search-input",
  "search-clear",
  "search-status",
  "search-error",
  "search-error-message",
  "search-retry",
  "search-results",
  "search-more-row",
  "search-more-btn",
  "search-chapters-heading",
  "corrections"
]);

export function parseStructuredVerseId(verseId, kind = "verse") {
  const str = String(verseId ?? "").trim();
  if (kind === "prose") {
    const proseMatch = str.match(/^(\d+)\.(?:p|prose-)(\d+)$/);
    if (!proseMatch) {
      return null;
    }
    return {
      kind: "prose",
      chapter: Number(proseMatch[1]),
      index: Number(proseMatch[2]),
      canonical: str
    };
  }

  const standardMatch = str.match(/^(\d+)\.(\d+)$/);
  if (standardMatch) {
    return {
      kind: "verse",
      chapter: Number(standardMatch[1]),
      verse: Number(standardMatch[2]),
      variant: null,
      canonical: str
    };
  }

  const variantMatch = str.match(/^(\d+)\.(\d+)-([a-z0-9]+)$/);
  if (variantMatch) {
    return {
      kind: "verse-variant",
      chapter: Number(variantMatch[1]),
      verse: Number(variantMatch[2]),
      variant: variantMatch[3],
      canonical: str
    };
  }

  return null;
}

export function parseStructuredLineId(lineId, parentVerseId, parentKind = "verse") {
  const strLine = String(lineId ?? "").trim();
  const parsedParent = parseStructuredVerseId(parentVerseId, parentKind);
  if (!parsedParent) {
    return null;
  }

  if (parsedParent.kind === "prose") {
    const prefix = `${parsedParent.canonical}.`;
    if (strLine.startsWith(prefix)) {
      const rest = strLine.slice(prefix.length);
      if (/^\d+$/.test(rest)) {
        return { kind: "prose-line", suffix: rest, parent: parsedParent };
      }
    }
    if (strLine.startsWith(parsedParent.canonical)) {
      const rest = strLine.slice(parsedParent.canonical.length);
      if (/^[a-z]+$/.test(rest)) {
        return { kind: "prose-line", suffix: rest, parent: parsedParent };
      }
    }
    return null;
  }

  if (parsedParent.kind === "verse-variant") {
    const variantLine = strLine.match(/^(\d+)\.(\d+)-([a-z0-9]+)\.([a-z]+)$/);
    if (!variantLine) {
      return null;
    }
    if (
      Number(variantLine[1]) !== parsedParent.chapter ||
      Number(variantLine[2]) !== parsedParent.verse ||
      variantLine[3] !== parsedParent.variant
    ) {
      return null;
    }
    return { kind: "verse-line", suffix: variantLine[4], parent: parsedParent };
  }

  const match = strLine.match(/^(\d+)\.(\d+)([a-z]+)$/);
  if (!match) {
    return null;
  }
  const lineChapter = Number(match[1]);
  const lineVerse = Number(match[2]);
  if (lineChapter !== parsedParent.chapter || lineVerse !== parsedParent.verse) {
    return null;
  }
  return {
    kind: "verse-line",
    chapter: lineChapter,
    verse: lineVerse,
    suffix: match[3],
    parent: parsedParent
  };
}

export function buildLineAnchor(verseAnchor, verseId, lineId, parentKind = "verse") {
  const parsed = parseStructuredLineId(lineId, verseId, parentKind);
  if (parsed) {
    if (parsed.kind === "prose-line") {
      return `${verseAnchor}-${parsed.suffix}`;
    }
    return `${verseAnchor}${parsed.suffix}`;
  }
  const safeLine = String(lineId ?? "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `line-${safeLine || verseAnchor}`;
}
