const DEVANAGARI_DIGITS = "०१२३४५६७८९";

export function toDevanagariDigits(value) {
  return String(value).replace(/[0-9]/g, (digit) => DEVANAGARI_DIGITS[Number(digit)]);
}

export function toAsciiDigits(value) {
  return String(value ?? "").replace(/[०-९]/g, (digit) =>
    String(DEVANAGARI_DIGITS.indexOf(digit))
  );
}

export function foldLatinOnly(input) {
  const nfc = String(input ?? "").normalize("NFC");
  return nfc.replace(/\p{Script=Latin}+/gu, (segment) =>
    segment
      .normalize("NFD")
      .replace(/\p{Mark}+/gu, "")
      .toLowerCase()
      .normalize("NFC")
  );
}

export function normalizeLiteralKey(input) {
  return String(input ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[।॥·•.,;:!?()[\]{}"'“”‘’/\\_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeSearchKey(input) {
  return foldLatinOnly(input)
    .replace(/[।॥·•.,;:!?()[\]{}"'“”‘’/\\_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseReference(rawInput) {
  const cleaned = toAsciiDigits(String(rawInput ?? "").normalize("NFC")).trim();
  if (!cleaned) {
    return null;
  }

  const chapterAndVerse = cleaned.match(
    /^(?:ch(?:apter)?\s*)?0*(\d{1,2})\s*[:.\-\s]\s*v?0*(\d{1,4})([a-z])?$/i
  );
  if (chapterAndVerse) {
    const chapter = Number(chapterAndVerse[1]);
    const verse = Number(chapterAndVerse[2]);
    const linePart = chapterAndVerse[3] ? chapterAndVerse[3].toLowerCase() : null;
    if (chapter > 0 && verse > 0) {
      const verseId = `${chapter}.${verse}`;
      if (linePart) {
        return {
          kind: "line",
          chapter,
          verse,
          linePart,
          verseId,
          lineId: `${verseId}${linePart}`,
          canonicalId: `${verseId}${linePart}`,
          verseAnchor: `v${verse}`,
          anchor: `v${verse}${linePart}`
        };
      }
      return {
        kind: "verse",
        chapter,
        verse,
        linePart: null,
        verseId,
        canonicalId: verseId,
        anchor: `v${verse}`
      };
    }
  }

  const chapterOnly = cleaned.match(/^(?:ch(?:apter)?\s*)?0*(\d{1,2})$/i);
  if (chapterOnly) {
    const chapter = Number(chapterOnly[1]);
    if (chapter > 0) {
      return { kind: "chapter", chapter };
    }
  }

  return null;
}

export function parseVerseWithinChapter(rawInput, chapterNumber) {
  const fullRef = parseReference(rawInput);
  if (fullRef) {
    return fullRef;
  }
  const cleaned = toAsciiDigits(String(rawInput ?? "").normalize("NFC")).trim();
  const verseOnly = cleaned.match(/^v0*(\d{1,4})([a-z])?$/i);
  if (verseOnly && Number(verseOnly[1]) > 0) {
    const verse = Number(verseOnly[1]);
    const linePart = verseOnly[2] ? verseOnly[2].toLowerCase() : null;
    const verseId = `${chapterNumber}.${verse}`;
    if (linePart) {
      return {
        kind: "line",
        chapter: chapterNumber,
        verse,
        linePart,
        verseId,
        lineId: `${verseId}${linePart}`,
        canonicalId: `${verseId}${linePart}`,
        verseAnchor: `v${verse}`,
        anchor: `v${verse}${linePart}`
      };
    }
    return {
      kind: "verse",
      chapter: chapterNumber,
      verse,
      linePart: null,
      verseId,
      canonicalId: verseId,
      anchor: `v${verse}`
    };
  }
  return null;
}

export function formatPageRange(pages) {
  const unique = [...new Set((pages ?? []).filter(Number.isInteger))].sort((a, b) => a - b);
  if (unique.length === 0) {
    return "";
  }
  if (unique.length === 1) {
    return `p. ${unique[0]}`;
  }
  const first = unique[0];
  const last = unique[unique.length - 1];
  const isContiguous = last - first + 1 === unique.length;
  return isContiguous ? `pp. ${first}–${last}` : `pp. ${unique.join(", ")}`;
}

export function formatLineRangeLabel(fromId, toId) {
  if (!fromId || !toId) {
    return "";
  }
  return fromId === toId ? fromId : `${fromId}–${toId}`;
}
