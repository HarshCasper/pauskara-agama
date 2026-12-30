import {
  formatLineRangeLabel,
  formatPageRange,
  toDevanagariDigits
} from "../../src/assets/js/text-utils.js";
import {
  evaluateLineIastDecision,
  evaluatePassageLayerDecision,
  resolveEditionTier
} from "./approval-hash.mjs";
import { buildLineAnchor } from "./reserved-ids.mjs";

function splitParagraphs(text) {
  return String(text ?? "")
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function isLayerAllowed(passage, layer, isReleaseMode, allowTestFixtures, editionTier) {
  if (!isReleaseMode) {
    return true;
  }
  return evaluatePassageLayerDecision(passage, layer, { allowTestFixtures, editionTier }).approved;
}

export function isIastAllowedForChapter(chapter, line, isReleaseMode) {
  const decision = evaluateLineIastDecision(chapter, line);
  if (!decision.present) {
    return false;
  }
  if (!isReleaseMode) {
    return true;
  }
  return decision.approved;
}

function groupCitationsBySource(lines, fallbackSourceId, sourcesById) {
  const bySource = new Map();
  for (const line of lines) {
    const srcId = line.effectiveSourceId ?? fallbackSourceId;
    const pages = bySource.get(srcId) ?? [];
    pages.push(...(line.pages ?? []));
    bySource.set(srcId, pages);
  }
  const citations = [];
  for (const [srcId, pages] of bySource.entries()) {
    const src = sourcesById.get(srcId);
    const range = formatPageRange(pages);
    citations.push({
      sourceId: srcId,
      shortLabel: src?.shortLabel ?? srcId,
      credit: src?.shortCredit ?? src?.publisher ?? "",
      pageRangeLabel: range,
      combinedLabel: range ? `${src?.shortLabel ?? srcId} ${range}` : (src?.shortLabel ?? srcId)
    });
  }
  return citations;
}

function buildLineLookup(chapter) {
  const lookup = new Map();
  let index = 0;
  for (const verse of chapter.verses) {
    for (const [lineIdx, line] of verse.lines.entries()) {
      const lineAnchor = buildLineAnchor(verse.anchor, verse.id, line.id, verse.kind ?? "verse");
      lookup.set(line.id, {
        index,
        line,
        lineAnchor,
        isFirstLineOfVerse: lineIdx === 0,
        verseId: verse.id,
        verseAnchor: verse.anchor,
        displayNumber: verse.displayNumber ?? verse.id,
        effectiveSourceId: line.sourceId ?? verse.sourceId ?? chapter.sourceId
      });
      index += 1;
    }
  }
  return lookup;
}

function collectRangeLines(chapter, fromIndex, toIndex) {
  const collected = [];
  let cursor = 0;
  for (const verse of chapter.verses) {
    for (const line of verse.lines) {
      if (cursor >= fromIndex && cursor <= toIndex) {
        collected.push({
          ...line,
          effectiveSourceId: line.sourceId ?? verse.sourceId ?? chapter.sourceId
        });
      }
      cursor += 1;
    }
  }
  return collected;
}

function buildPassageItem(
  passage,
  chapter,
  lineLookup,
  sourcesById,
  ui,
  isReleaseMode,
  availableLangs,
  allowTestFixtures
) {
  const fromMeta = lineLookup.get(passage.from);
  const toMeta = lineLookup.get(passage.to);
  const rangeLines = collectRangeLines(chapter, fromMeta.index, toMeta.index);
  const sourceCitations = groupCitationsBySource(rangeLines, chapter.sourceId, sourcesById);
  const primaryCitation = sourceCitations[0];

  const editionTier = resolveEditionTier(chapter);
  const visibleTranslations = (passage.translations ?? [])
    .filter((tr) => isLayerAllowed(passage, tr, isReleaseMode, allowTestFixtures, editionTier))
    .map((tr) => {
      const decision = evaluatePassageLayerDecision(passage, tr, { allowTestFixtures, editionTier });
      return {
        lang: tr.lang,
        label: tr.label,
        paragraphs: splitParagraphs(tr.text),
        text: tr.text,
        provenance: tr.provenance,
        contributor: tr.contributor,
        isAiWorking: editionTier === "ai-working" && tr.reviewState === "ai_reviewed",
        isDraft: !decision.approved,
        draftBadge: decision.stale ? "Needs re-review" : "Draft"
      };
    });

  const presentLangs = new Set(visibleTranslations.map((tr) => tr.lang));
  const missingLangs = availableLangs.filter((lang) => !presentLangs.has(lang));

  const visibleNotes = (passage.notes ?? [])
    .filter((note) => isLayerAllowed(passage, note, isReleaseMode, allowTestFixtures, editionTier))
    .map((note) => {
      const decision = evaluatePassageLayerDecision(passage, note, { allowTestFixtures, editionTier });
      return {
        lang: note.lang,
        label: note.label || ui.reader.readingNoteLabel,
        paragraphs: splitParagraphs(note.text),
        text: note.text,
        contributor: note.contributor,
        isAiWorking: editionTier === "ai-working" && note.reviewState === "ai_reviewed",
        isDraft: !decision.approved,
        draftBadge: decision.stale ? "Needs re-review" : "Draft"
      };
    });

  const isMultiVerse = fromMeta.verseId !== toMeta.verseId;
  const spansRange = passage.from !== passage.to;
  const speakerKey = passage.speaker ?? "unassigned";
  const backTargetAnchor = fromMeta.isFirstLineOfVerse ? fromMeta.verseAnchor : fromMeta.lineAnchor;
  const backTargetLabel = fromMeta.isFirstLineOfVerse ? fromMeta.verseId : passage.from;
  const translationCredits = [
    ...new Set(visibleTranslations.map((tr) => tr.contributor).filter(Boolean))
  ];

  const resolvedSections = (passage.sections ?? [])
    .map((sec, sIdx) => {
      const sFrom = lineLookup.get(sec.from);
      const sTo = lineLookup.get(sec.to);
      if (!sFrom || !sTo) return null;
      const fromAnchor = sFrom.isFirstLineOfVerse ? sFrom.verseAnchor : sFrom.lineAnchor;
      const fromLabel = sFrom.isFirstLineOfVerse ? sFrom.verseId : sec.from;
      return {
        index: sIdx,
        paragraphIndex: Number.isInteger(sec.paragraphIndex) ? sec.paragraphIndex : sIdx,
        sectionId: sec.id ?? `${passage.id}-s${sIdx + 1}`,
        id: `trans-${passage.id}-s${sIdx + 1}`,
        from: sec.from,
        to: sec.to,
        fromVerseId: sFrom.verseId,
        fromAnchor,
        fromLabel,
        rangeLabel: formatLineRangeLabel(sec.from, sec.to)
      };
    })
    .filter(Boolean);

  const firstSanskritLine = rangeLines.find((l) => l.sa && String(l.sa).trim())?.sa?.trim() ?? "";
  const firstSanskritSnippet =
    firstSanskritLine.length > 120 ? `${firstSanskritLine.slice(0, 117)}...` : firstSanskritLine;
  const availableLangsLabel = visibleTranslations.map((tr) => tr.lang).join(", ");

  return {
    type: "passage",
    id: passage.id,
    domId: `trans-${passage.id}`,
    lineCount: rangeLines.length,
    isLongPassage: rangeLines.length >= 12,
    sections: resolvedSections,
    firstSanskritSnippet,
    availableLangsLabel,
    speaker: speakerKey,
    speakerLabel: ui.reader.speakerLabels[speakerKey] ?? ui.reader.speakerLabels.unassigned,
    from: passage.from,
    to: passage.to,
    fromVerseId: fromMeta.verseId,
    fromAnchor: backTargetAnchor,
    fromLineAnchor: fromMeta.lineAnchor,
    fromVerseAnchor: fromMeta.verseAnchor,
    backTargetLabel,
    toVerseId: toMeta.verseId,
    toAnchor: toMeta.verseAnchor,
    rangeLabel: formatLineRangeLabel(passage.from, passage.to),
    isMultiVerse,
    spansRange,
    sourceId: primaryCitation?.sourceId ?? chapter.sourceId,
    sourceShortLabel: primaryCitation?.shortLabel ?? chapter.sourceId,
    sourceCitations,
    sourceCombinedLabel: sourceCitations.map((c) => c.combinedLabel).join("; "),
    editionCredit: primaryCitation?.credit ?? "",
    translationCredits,
    pages: rangeLines.flatMap((l) => l.pages ?? []),
    pageRangeLabel: primaryCitation?.pageRangeLabel ?? "",
    translations: visibleTranslations,
    missingLangs,
    notes: visibleNotes
  };
}

export function detectChapterCapabilities(chapter, isReleaseMode, { allowTestFixtures = false } = {}) {
  let hasIast = false;
  const langSet = new Set();

  for (const verse of chapter.verses) {
    for (const line of verse.lines) {
      if (isIastAllowedForChapter(chapter, line, isReleaseMode)) {
        hasIast = true;
      }
    }
  }

  const editionTier = resolveEditionTier(chapter);
  for (const passage of chapter.passages ?? []) {
    for (const tr of passage.translations ?? []) {
      if (isLayerAllowed(passage, tr, isReleaseMode, allowTestFixtures, editionTier) && tr.text && tr.text.trim()) {
        langSet.add(tr.lang);
      }
    }
  }

  const availableTranslations = ["en", "hi"].filter((lang) => langSet.has(lang));
  const defaultTranslation = availableTranslations.includes("en")
    ? "en"
    : availableTranslations[0] ?? "none";

  return {
    hasIast,
    availableTranslations,
    hasBothTranslations: availableTranslations.length > 1,
    defaultTranslation
  };
}

export function buildChapterStream(
  chapter,
  edition,
  ui,
  isReleaseMode,
  { allowTestFixtures = false } = {}
) {
  const sourcesById = new Map((edition.sources ?? []).map((src) => [src.id, src]));
  const lineLookup = buildLineLookup(chapter);
  const capabilities = detectChapterCapabilities(chapter, isReleaseMode, { allowTestFixtures });
  const passagesByEndLine = new Map();
  const nextSpeakerByStartLine = new Map();
  const longPassageJumpByStartLine = new Map();

  for (const passage of chapter.passages ?? []) {
    const list = passagesByEndLine.get(passage.to) ?? [];
    list.push(passage);
    passagesByEndLine.set(passage.to, list);
    if (passage.speaker) {
      nextSpeakerByStartLine.set(passage.from, passage.speaker);
    }
    const fMeta = lineLookup.get(passage.from);
    const tMeta = lineLookup.get(passage.to);
    if (fMeta && tMeta && tMeta.index - fMeta.index + 1 >= 12) {
      longPassageJumpByStartLine.set(passage.from, {
        passageId: passage.id,
        targetId: `trans-${passage.id}`,
        rangeLabel: formatLineRangeLabel(passage.from, passage.to),
        lineCount: tMeta.index - fMeta.index + 1
      });
    }
  }

  const chapterIsUnapprovedDraft =
    chapter.status === "draft" || chapter.review?.state !== "approved";
  const stream = [];
  const gapAfterMap = new Map((chapter.editorialGaps ?? []).map((gap) => [gap.afterVerse, gap]));

  for (const verse of chapter.verses) {
    const displayNumber = verse.displayNumber ?? verse.id;
    const displayDevanagari = verse.displayDevanagari ?? toDevanagariDigits(displayNumber);

    let segmentLines = [];
    let isFirstSegment = true;
    let capturedContinuationSpeaker = null;

    const flushSegment = (isContinuation) => {
      if (segmentLines.length === 0) {
        return;
      }
      const sourceCitations = groupCitationsBySource(
        segmentLines,
        verse.sourceId ?? chapter.sourceId,
        sourcesById
      );
      const primaryCitation = sourceCitations[0];

      const firstSegLine = segmentLines[0];
      const longJump = firstSegLine ? longPassageJumpByStartLine.get(firstSegLine.id) ?? null : null;

      stream.push({
        type: "verse-segment",
        verseId: verse.id,
        anchor: verse.anchor,
        domId: isFirstSegment ? verse.anchor : null,
        isFirstSegment,
        isContinuation,
        longPassageJump: longJump,
        kind: verse.kind ?? "verse",
        displayNumber,
        displayDevanagari,
        spokenLabel: verse.kind === "prose" ? `Prose ${displayNumber}` : `Verse ${displayNumber}`,
        continuationSpeakerLabel: capturedContinuationSpeaker
          ? ui.reader.speakerLabels[capturedContinuationSpeaker] ?? null
          : null,
        sourceId: primaryCitation?.sourceId ?? chapter.sourceId,
        sourceShortLabel: primaryCitation?.shortLabel ?? chapter.sourceId,
        sourceCitations,
        sourceCombinedLabel: sourceCitations.map((c) => c.combinedLabel).join("; "),
        editionCredit: primaryCitation?.credit ?? "",
        pageRangeLabel: primaryCitation?.pageRangeLabel ?? "",
        lines: segmentLines
      });

      segmentLines = [];
      isFirstSegment = false;
      capturedContinuationSpeaker = null;
    };

    for (const [lineIdx, line] of verse.lines.entries()) {
      if (!isFirstSegment && segmentLines.length === 0) {
        capturedContinuationSpeaker = nextSpeakerByStartLine.get(line.id) ?? null;
      }

      const iastDecision = evaluateLineIastDecision(chapter, line);
      const allowedIast = isIastAllowedForChapter(chapter, line, isReleaseMode)
        ? line.iast
        : null;
      const lineAnchor = buildLineAnchor(verse.anchor, verse.id, line.id, verse.kind ?? "verse");

      // In a draft chapter, unmarked lines default to draft for editorial badges
      const isDraftLine =
        line.reviewState === "draft" ||
        line.status === "draft" ||
        (!isReleaseMode && chapterIsUnapprovedDraft && line.reviewState !== "approved");

      segmentLines.push({
        id: line.id,
        anchor: lineAnchor,
        sa: line.sa,
        iast: allowedIast,
        iastApproved: iastDecision.approved,
        iastUnapproved: Boolean(iastDecision.present && !iastDecision.approved),
        isDraftLine,
        omission: line.omission ?? null,
        pages: line.pages ?? [],
        effectiveSourceId: line.sourceId ?? verse.sourceId ?? chapter.sourceId
      });

      const endingPassages = passagesByEndLine.get(line.id);
      if (endingPassages && endingPassages.length > 0) {
        flushSegment(!isFirstSegment);
        for (const passage of endingPassages) {
          stream.push(
            buildPassageItem(
              passage,
              chapter,
              lineLookup,
              sourcesById,
              ui,
              isReleaseMode,
              capabilities.availableTranslations,
              allowTestFixtures
            )
          );
        }
      } else if (lineIdx === verse.lines.length - 1) {
        flushSegment(!isFirstSegment);
      }
    }

    const gap = gapAfterMap.get(verse.id);
    if (gap) {
      stream.push({
        type: "editorial-gap",
        afterVerse: gap.afterVerse,
        beforeVerse: gap.beforeVerse,
        note: gap.note
      });
    }
  }

  return { stream, capabilities };
}
