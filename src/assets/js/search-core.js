import {
  normalizeLiteralKey,
  normalizeSearchKey,
  parseReference
} from "./text-utils.js";

const RANK_SCORE = {
  EXACT_REF: 1000,
  EXACT_HEADING_OR_ALIAS: 850,
  EXACT_PHRASE_LITERAL: 720,
  EXACT_PHRASE_FOLDED: 680,
  PREFIX_LITERAL: 560,
  PREFIX_FOLDED: 520,
  SUBSTRING_LITERAL: 400,
  SUBSTRING_FOLDED: 360,
  ALIAS_EXACT: 320,
  ALIAS_SUBSTRING: 260
};

function tokenize(text) {
  return text ? text.split(" ").filter(Boolean) : [];
}

function hasExactPhrase(haystack, needle) {
  if (!haystack || !needle) {
    return false;
  }
  return ` ${haystack} `.includes(` ${needle} `);
}

function hasWordPrefix(haystack, needle) {
  if (!haystack || !needle) {
    return false;
  }
  return tokenize(haystack).some((token) => token.startsWith(needle));
}

function containsDevanagari(text) {
  return /\p{Script=Devanagari}/u.test(text);
}

export function hydrateSearchIndex(payload) {
  if (payload?.hydrated) {
    return payload;
  }
  const entries = (payload.entries ?? []).map((raw) => {
    const fields = (raw.f ?? []).map((field) => ({
      layerLabel: field.l,
      layerKey: field.lk || "text",
      lang: field.g,
      display: field.d,
      literal: normalizeLiteralKey(field.d),
      folded: normalizeSearchKey(field.d),
      isHeading: field.h === 1
    }));
    const primary = fields[0] ?? { layerLabel: "Text", layerKey: "text", lang: "en", display: "" };
    return {
      kind: raw.k,
      groupId: raw.g,
      verseId: raw.v ?? null,
      chapter: raw.c,
      aiWorking: raw.aw === 1,
      order: raw.o,
      chapterTitle: raw.t,
      citation: raw.r,
      rangeLabel: raw.rg ?? "",
      lineIds: raw.ls ?? [],
      url: raw.u,
      primaryLayerLabel: primary.layerLabel,
      primaryLayerKey: primary.layerKey,
      primaryLang: primary.lang,
      primaryDisplay: primary.display,
      fields
    };
  });

  const linesById = new Map();
  const linesByVerse = new Map();
  for (const rawLine of payload.lines ?? []) {
    const lineObj = {
      id: rawLine.id,
      verseId: rawLine.v,
      chapter: rawLine.c,
      aiWorking: rawLine.aw === 1,
      order: rawLine.o,
      chapterTitle: rawLine.t,
      url: rawLine.u,
      display: rawLine.d,
      lang: rawLine.g,
      layerLabel: rawLine.l
    };
    linesById.set(lineObj.id, lineObj);
    const list = linesByVerse.get(lineObj.verseId) ?? [];
    list.push(lineObj);
    linesByVerse.set(lineObj.verseId, list);
  }

  const aliasGroups = (payload.aliasGroups ?? []).map((group) => ({
    ...group,
    expandedTerms: (group.terms ?? []).map((term) => ({
      term,
      literal: normalizeLiteralKey(term),
      folded: normalizeSearchKey(term),
      canonical: group.canonical
    }))
  }));

  return {
    hydrated: true,
    version: payload.version ?? 2,
    mode: payload.mode ?? "release",
    chapters: payload.chapters ?? [],
    aliasGroups,
    entries,
    linesById,
    linesByVerse
  };
}

function expandAliases(literalQuery, foldedQuery, aliasGroups) {
  const expanded = [];
  const queryIsDevanagari = containsDevanagari(literalQuery);

  for (const group of aliasGroups ?? []) {
    const matchesGroup = queryIsDevanagari
      ? group.expandedTerms.some((item) => item.literal === literalQuery)
      : (group.keys ?? []).includes(foldedQuery);

    if (!matchesGroup) {
      continue;
    }

    for (const item of group.expandedTerms) {
      if (item.literal && item.literal !== literalQuery) {
        expanded.push(item);
      }
    }
  }
  return expanded;
}

function buildShortMatchLabel(field, highlight, aliasCanonical) {
  if (field.isHeading) {
    return aliasCanonical ? `${field.layerLabel} · ${aliasCanonical}` : field.layerLabel;
  }
  if (aliasCanonical) {
    return `Alias · ${aliasCanonical} (${field.layerLabel})`;
  }
  const cleanTerm = String(highlight ?? "").trim();
  return cleanTerm ? `${field.layerLabel} · ${cleanTerm}` : field.layerLabel;
}

function scoreField(field, literalQuery, foldedQuery, aliases) {
  const literalText = field.literal;
  const foldedText = field.folded;

  if (field.isHeading && (literalText === literalQuery || foldedText === foldedQuery)) {
    return {
      score: RANK_SCORE.EXACT_HEADING_OR_ALIAS,
      matchLabel: buildShortMatchLabel(field, field.display, null),
      highlight: literalQuery
    };
  }
  if (hasExactPhrase(literalText, literalQuery)) {
    return {
      score: RANK_SCORE.EXACT_PHRASE_LITERAL,
      matchLabel: buildShortMatchLabel(field, literalQuery, null),
      highlight: literalQuery
    };
  }
  if (hasExactPhrase(foldedText, foldedQuery)) {
    return {
      score: RANK_SCORE.EXACT_PHRASE_FOLDED,
      matchLabel: buildShortMatchLabel(field, foldedQuery, null),
      highlight: foldedQuery
    };
  }
  if (hasWordPrefix(literalText, literalQuery)) {
    return {
      score: RANK_SCORE.PREFIX_LITERAL,
      matchLabel: buildShortMatchLabel(field, literalQuery, null),
      highlight: literalQuery
    };
  }
  if (hasWordPrefix(foldedText, foldedQuery)) {
    return {
      score: RANK_SCORE.PREFIX_FOLDED,
      matchLabel: buildShortMatchLabel(field, foldedQuery, null),
      highlight: foldedQuery
    };
  }
  if (literalText.includes(literalQuery)) {
    return {
      score: RANK_SCORE.SUBSTRING_LITERAL,
      matchLabel: buildShortMatchLabel(field, literalQuery, null),
      highlight: literalQuery
    };
  }
  if (foldedText.includes(foldedQuery)) {
    return {
      score: RANK_SCORE.SUBSTRING_FOLDED,
      matchLabel: buildShortMatchLabel(field, foldedQuery, null),
      highlight: foldedQuery
    };
  }
  for (const alias of aliases) {
    if (hasExactPhrase(literalText, alias.literal)) {
      return {
        score: field.isHeading ? RANK_SCORE.EXACT_HEADING_OR_ALIAS : RANK_SCORE.ALIAS_EXACT,
        matchLabel: buildShortMatchLabel(field, alias.term, alias.canonical),
        highlight: alias.term
      };
    }
    if (literalText.includes(alias.literal)) {
      return {
        score: RANK_SCORE.ALIAS_SUBSTRING,
        matchLabel: buildShortMatchLabel(field, alias.term, alias.canonical),
        highlight: alias.term
      };
    }
  }
  return null;
}

function trimSnippetParts(before, match, after, maxLength) {
  const half = Math.floor((maxLength - match.length) / 2);
  const trimmedBefore =
    before.length > half ? `…${before.slice(before.length - half).trimStart()}` : before;
  const trimmedAfter =
    after.length > half ? `${after.slice(0, half).trimEnd()}…` : after;
  return { before: trimmedBefore, match, after: trimmedAfter };
}

export function extractSnippet(displayText, needle, maxLength = 180) {
  const source = String(displayText ?? "").normalize("NFC");
  if (!source) {
    return { before: "", match: "", after: "" };
  }
  const cleanNeedle = String(needle ?? "").normalize("NFC").trim();
  if (!cleanNeedle) {
    return {
      before: source.length > maxLength ? `${source.slice(0, maxLength).trimEnd()}…` : source,
      match: "",
      after: ""
    };
  }

  const directPos = source.toLowerCase().indexOf(cleanNeedle.toLowerCase());
  if (directPos >= 0) {
    return trimSnippetParts(
      source.slice(0, directPos),
      source.slice(directPos, directPos + cleanNeedle.length),
      source.slice(directPos + cleanNeedle.length),
      maxLength
    );
  }

  const sourceChars = [...source];
  const foldedChars = sourceChars.map((ch) => normalizeSearchKey(ch) || " ");
  const foldedJoined = foldedChars.join("");
  const foldedNeedle = normalizeSearchKey(cleanNeedle);
  const foldedPos = foldedNeedle ? foldedJoined.indexOf(foldedNeedle) : -1;

  if (foldedPos >= 0) {
    const startIdx = [...foldedJoined.slice(0, foldedPos)].length;
    const matchLen = [...foldedNeedle].length;
    return trimSnippetParts(
      sourceChars.slice(0, startIdx).join(""),
      sourceChars.slice(startIdx, startIdx + matchLen).join(""),
      sourceChars.slice(startIdx + matchLen).join(""),
      maxLength
    );
  }

  return {
    before: source.length > maxLength ? `${source.slice(0, maxLength).trimEnd()}…` : source,
    match: "",
    after: ""
  };
}

function resolveReferenceSearch(parsedRef, indexData) {
  const readableChapters = indexData.chapters.filter((ch) => ch.available);
  const availableList = readableChapters.map((ch) => ch.number).join(", ");
  const chapterMeta = indexData.chapters.find((ch) => ch.number === parsedRef.chapter);

  if (!chapterMeta || !chapterMeta.available) {
    return {
      referenceError: {
        code: "unavailable_chapter",
        chapter: parsedRef.chapter,
        availableChapters: availableList
      },
      results: []
    };
  }

  if (parsedRef.kind === "chapter") {
    return {
      referenceError: null,
      results: [
        {
          id: `chapter-${chapterMeta.number}`,
          kind: "chapter",
          chapter: chapterMeta.number,
          aiWorking: indexData.entries.some((e) => e.kind === "chapter" && e.chapter === chapterMeta.number && e.aiWorking),
          order: chapterMeta.number * 100000,
          score: RANK_SCORE.EXACT_REF,
          title: chapterMeta.title,
          citation: chapterMeta.subtitle
            ? `Chapter ${chapterMeta.number} · ${chapterMeta.subtitle}`
            : `Chapter ${chapterMeta.number}`,
          rangeLabel: "",
          layerLabel: "Chapter",
          layerKey: "chapter",
          layerLang: "en",
          matchLabel: "Chapter",
          reason: "Chapter",
          snippet: { before: chapterMeta.summary || chapterMeta.title, match: "", after: "" },
          url: chapterMeta.url,
          ctaKind: "chapter"
        }
      ]
    };
  }

  if (parsedRef.kind === "line") {
    const lineHit = indexData.linesById.get(parsedRef.lineId);
    if (!lineHit) {
      const verseLines = indexData.linesByVerse.get(parsedRef.verseId) ?? [];
      if (verseLines.length > 0) {
        return {
          referenceError: {
            code: "unavailable_line",
            ref: parsedRef.lineId,
            verseId: parsedRef.verseId,
            availableLines: verseLines.map((l) => l.id).join(", ")
          },
          results: []
        };
      }
      return {
        referenceError: {
          code: "unavailable_verse",
          ref: parsedRef.verseId,
          chapter: parsedRef.chapter,
          availableRange: chapterMeta.verseRange || "none"
        },
        results: []
      };
    }

    return {
      referenceError: null,
      results: [
        {
          id: `line-${lineHit.id}`,
          kind: "line",
          chapter: lineHit.chapter,
          aiWorking: Boolean(lineHit.aiWorking),
          order: lineHit.order,
          score: RANK_SCORE.EXACT_REF,
          title: lineHit.chapterTitle,
          citation: lineHit.id,
          rangeLabel: "",
          layerLabel: lineHit.layerLabel,
          layerKey: lineHit.lang === "sa-Latn" ? "iast" : "sa",
          layerLang: lineHit.lang,
          matchLabel: `${lineHit.layerLabel} · line`,
          reason: `${lineHit.layerLabel} · line`,
          snippet: { before: lineHit.display, match: "", after: "" },
          url: lineHit.url,
          ctaKind: "verse"
        }
      ]
    };
  }

  const verseEntry = indexData.entries.find(
    (entry) => entry.kind === "verse" && entry.verseId === parsedRef.canonicalId
  );

  if (!verseEntry) {
    return {
      referenceError: {
        code: "unavailable_verse",
        ref: parsedRef.canonicalId,
        chapter: parsedRef.chapter,
        availableRange: chapterMeta.verseRange || "none"
      },
      results: []
    };
  }

  return {
    referenceError: null,
    results: [
      {
        id: verseEntry.groupId,
        kind: "verse",
        chapter: verseEntry.chapter,
        aiWorking: Boolean(verseEntry.aiWorking),
        order: verseEntry.order,
        score: RANK_SCORE.EXACT_REF,
        title: verseEntry.chapterTitle,
        citation: verseEntry.citation,
        rangeLabel: verseEntry.rangeLabel,
        layerLabel: verseEntry.primaryLayerLabel,
        layerKey: verseEntry.primaryLayerKey,
        layerLang: verseEntry.primaryLang,
        matchLabel: verseEntry.primaryLayerLabel,
        reason: verseEntry.primaryLayerLabel,
        snippet: { before: verseEntry.primaryDisplay, match: "", after: "" },
        url: verseEntry.url,
        ctaKind: "verse"
      }
    ]
  };
}

function searchTextEntries(rawQuery, indexData) {
  const literalQuery = normalizeLiteralKey(rawQuery);
  const foldedQuery = normalizeSearchKey(rawQuery);
  if (!foldedQuery) {
    return [];
  }

  const aliases = expandAliases(literalQuery, foldedQuery, indexData.aliasGroups);
  const bestByGroup = new Map();

  for (const entry of indexData.entries) {
    let bestMatch = null;
    for (const field of entry.fields) {
      const hit = scoreField(field, literalQuery, foldedQuery, aliases);
      if (hit && (!bestMatch || hit.score > bestMatch.score)) {
        bestMatch = { ...hit, field };
      }
    }
    if (!bestMatch) {
      continue;
    }

    const existing = bestByGroup.get(entry.groupId);
    if (!existing || bestMatch.score > existing.score) {
      bestByGroup.set(entry.groupId, {
        id: entry.groupId,
        kind: entry.kind,
        chapter: entry.chapter,
        aiWorking: Boolean(entry.aiWorking),
        order: entry.order,
        score: bestMatch.score,
        title: entry.chapterTitle,
        citation: entry.citation,
        rangeLabel: entry.rangeLabel,
        layerLabel: bestMatch.field.layerLabel,
        layerKey: bestMatch.field.layerKey,
        layerLang: bestMatch.field.lang,
        matchLabel: bestMatch.matchLabel,
        reason: bestMatch.matchLabel,
        _display: bestMatch.field.display,
        _highlight: bestMatch.highlight,
        url: entry.url,
        ctaKind: entry.kind === "chapter" ? "chapter" : "verse"
      });
    }
  }

  const sorted = [...bestByGroup.values()].sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.order - b.order;
  });

  return sorted.map((item) => {
    let cachedSnippet = null;
    const display = item._display;
    const highlight = item._highlight;
    return {
      id: item.id,
      kind: item.kind,
      chapter: item.chapter,
      aiWorking: Boolean(item.aiWorking),
      order: item.order,
      score: item.score,
      title: item.title,
      citation: item.citation,
      rangeLabel: item.rangeLabel,
      layerLabel: item.layerLabel,
      layerKey: item.layerKey,
      layerLang: item.layerLang,
      matchLabel: item.matchLabel,
      reason: item.reason,
      url: item.url,
      ctaKind: item.ctaKind,
      get snippet() {
        if (!cachedSnippet) {
          cachedSnippet = extractSnippet(display, highlight);
        }
        return cachedSnippet;
      }
    };
  });
}

export function runSearch(rawQuery, rawIndexData) {
  const indexData = hydrateSearchIndex(rawIndexData);
  const trimmed = String(rawQuery ?? "").trim();
  if (!trimmed) {
    return { query: "", referenceError: null, results: [] };
  }

  const parsedRef = parseReference(trimmed);
  if (parsedRef) {
    const refOutcome = resolveReferenceSearch(parsedRef, indexData);
    return { query: trimmed, ...refOutcome };
  }

  return {
    query: trimmed,
    referenceError: null,
    results: searchTextEntries(trimmed, indexData)
  };
}
