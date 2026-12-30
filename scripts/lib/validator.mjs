import path from "node:path";
import {
  ALLOWED_EDITION_TIERS,
  computeSourceLinesHash,
  evaluateChapterIastApproval,
  evaluateLineIastDecision,
  evaluateOwnerAuthorizationDecision,
  evaluatePassageLayerDecision,
  resolveEditionTier
} from "./approval-hash.mjs";
import {
  RESERVED_HTML_IDS,
  buildLineAnchor,
  parseStructuredLineId,
  parseStructuredVerseId
} from "./reserved-ids.mjs";

const HTML_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;
const SECTION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_STATUSES = new Set(["draft", "preview", "stress", "published"]);
const ALLOWED_COVERAGES = new Set(["preview", "stress", "partial", "complete"]);
const ALLOWED_LAYER_LANGS = new Set(["en", "hi"]);
const ALLOWED_LAYER_STATES = new Set(["draft", "approved", "ai_reviewed"]);
const ALLOWED_SPEAKERS = new Set(["sages", "siva", "narrator", "unassigned"]);
const CANONICAL_FILENAME_PATTERN = /^(\d{2})\.json$/;
const DRAFT_ONLY_LABEL_PATTERNS = [/\bEnglish draft\b/i, /हिन्दी प्रारूप/];
const PRIVATE_LEAK_PATTERNS = [
  /\/Users\//,
  /\/home\//,
  /file:\/\//i,
  /api-subscription-key/i,
  /\bsk_[A-Za-z0-9]{12,}/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}/i
];

const PLACEHOLDER_PATTERNS = [
  /^\.{2,}$/,
  /\b(?:TODO|TBD|FIXME|XXX|PLACEHOLDER)\b/i,
  /\blayout sample\b/i,
  /\bstress sample\b/i,
  /\btesting placeholder\b/i,
  /\bDRAFT_LEAK_SENTINEL\b/,
  /\bUNREVIEWED_NOTE_SENTINEL\b/
];

const TEST_PROVENANCES = new Set([
  "local-preview-fixture",
  "stress-fixture",
  "release-pipeline-test"
]);

function pushError(errors, fileLabel, recordLabel, message) {
  const prefix = fileLabel ? `${fileLabel} [${recordLabel}]` : recordLabel;
  errors.push(`${prefix}: ${message}`);
}

function pushWarning(warnings, fileLabel, recordLabel, message) {
  const prefix = fileLabel ? `${fileLabel} [${recordLabel}]` : recordLabel;
  warnings.push(`${prefix}: ${message}`);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidIsoDate(value) {
  if (typeof value !== "string" || !ISO_DATE_PATTERN.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function containsPlaceholder(text) {
  const trimmed = String(text ?? "").trim();
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function isValidOmissionRecord(omission) {
  return Boolean(
    omission &&
      typeof omission === "object" &&
      isNonEmptyString(omission.reason) &&
      isNonEmptyString(omission.reviewedBy) &&
      isValidIsoDate(omission.reviewedAt)
  );
}

function validateReservedAnchor(anchor, fileLabel, recordLabel, reservedSet, errors) {
  if (reservedSet.has(anchor) || anchor.startsWith("copy-input-")) {
    pushError(errors, fileLabel, recordLabel, `HTML anchor "${anchor}" conflicts with a reserved UI ID`);
  }
}

function validateLinePages(line, chapterData, mapEntry, effectiveSource, primarySourceId, fileLabel, lineRecord, errors) {
  if (!Array.isArray(line.pages) || line.pages.length === 0) {
    pushError(errors, fileLabel, lineRecord, "line.pages must be a non-empty array of integers");
    return;
  }

  const maxPage = effectiveSource?.pageCount ?? 0;
  for (const page of line.pages) {
    if (!Number.isInteger(page) || page < 1 || (maxPage > 0 && page > maxPage)) {
      pushError(
        errors,
        fileLabel,
        lineRecord,
        `invalid page number ${page} for witness "${effectiveSource?.id}" (expected 1..${maxPage})`
      );
      continue;
    }

    const usesPrimaryWitness = effectiveSource?.id === primarySourceId;
    if (usesPrimaryWitness && mapEntry && (page < mapEntry.pdfStart || page > mapEntry.pdfEnd)) {
      const hasException = isNonEmptyString(line.pageRangeException) || isNonEmptyString(chapterData.pageRangeException);
      if (!hasException) {
        pushError(
          errors,
          fileLabel,
          lineRecord,
          `page ${page} falls outside chapter ${chapterData.chapter} provisional map range ${mapEntry.pdfStart}–${mapEntry.pdfEnd} (add editorial pageRangeException if witness differs)`
        );
      }
    }
  }
}

function validateLineRecord(line, verse, chapterData, ctx) {
  const {
    fileLabel,
    lineIds,
    allHtmlIds,
    reservedSet,
    sourcesById,
    primarySourceId,
    mapEntry,
    isPublished,
    errors
  } = ctx;
  const lineRecord = `chapter ${chapterData.chapter} verse ${verse.id} line ${line?.id ?? "unknown"}`;

  if (!line || !isNonEmptyString(line.id)) {
    pushError(errors, fileLabel, lineRecord, "line id is required");
    return;
  }
  if (lineIds.has(line.id)) {
    pushError(errors, fileLabel, lineRecord, `duplicate line id "${line.id}"`);
  }
  lineIds.add(line.id);

  // Validate exact parent verse number and line suffix (prevents 9.10a under 9.1)
  const parsedLine = parseStructuredLineId(line.id, verse.id, verse.kind ?? "verse");
  if (!parsedLine) {
    pushError(
      errors,
      fileLabel,
      lineRecord,
      `line id "${line.id}" does not belong to parent verse "${verse.id}" (expected "${verse.id}<letters>" for verses or "${verse.id}.<num>" / "${verse.id}<letters>" for prose)`
    );
  }

  const lineAnchor = buildLineAnchor(verse.anchor, verse.id, line.id, verse.kind ?? "verse");
  if (!HTML_ID_PATTERN.test(lineAnchor)) {
    pushError(errors, fileLabel, lineRecord, `derived line HTML anchor "${lineAnchor}" is invalid`);
  } else if (allHtmlIds.has(lineAnchor)) {
    pushError(errors, fileLabel, lineRecord, `duplicate HTML anchor "${lineAnchor}"`);
  } else {
    allHtmlIds.add(lineAnchor);
    validateReservedAnchor(lineAnchor, fileLabel, lineRecord, reservedSet, errors);
  }

  if (line.sa !== null && typeof line.sa !== "string") {
    pushError(errors, fileLabel, lineRecord, "line.sa must be a string or null");
  }
  if (line.iast !== null && line.iast !== undefined && typeof line.iast !== "string") {
    pushError(errors, fileLabel, lineRecord, "line.iast must be a string or null");
  }
  if (line.reviewState !== undefined && !["draft", "approved"].includes(line.reviewState)) {
    pushError(errors, fileLabel, lineRecord, `invalid line reviewState "${line.reviewState}"`);
  }

  if (line.iastReview !== undefined && line.iastReview !== null) {
    if (!["draft", "approved"].includes(line.iastReview.state)) {
      pushError(errors, fileLabel, lineRecord, `invalid line iastReview.state "${line.iastReview.state}"`);
    }
    if (typeof line.iastReview.rightsCleared !== "boolean") {
      pushError(errors, fileLabel, lineRecord, "line iastReview.rightsCleared must be a boolean");
    }
    if (isPublished && line.iastReview.state === "approved" && line.iastReview.rightsCleared === true) {
      const decision = evaluateLineIastDecision(chapterData, line);
      for (const err of decision.errors) {
        pushError(errors, fileLabel, lineRecord, err);
      }
    }
  }

  if (isPublished) {
    if (line.reviewState === "draft" || line.status === "draft") {
      pushError(errors, fileLabel, lineRecord, "published chapter cannot contain a draft line");
    }
    const blankSanskrit = !isNonEmptyString(line.sa);
    if (blankSanskrit) {
      if (!isValidOmissionRecord(line.omission)) {
        pushError(
          errors,
          fileLabel,
          lineRecord,
          "published line requires nonblank Sanskrit or an explicitly reviewed omission record (reason, reviewedBy, reviewedAt)"
        );
      }
    } else if (!chapterData.testOnly && containsPlaceholder(line.sa)) {
      pushError(errors, fileLabel, lineRecord, "published line.sa contains placeholder text");
    }
  }

  const effectiveSourceId = line.sourceId ?? verse.sourceId ?? chapterData.sourceId;
  const effectiveSource = sourcesById.get(effectiveSourceId);
  if (!effectiveSource) {
    pushError(errors, fileLabel, lineRecord, `unknown effective sourceId "${effectiveSourceId}"`);
    return;
  }

  validateLinePages(line, chapterData, mapEntry, effectiveSource, primarySourceId, fileLabel, lineRecord, errors);
}

function validateNumberingGaps(chapterData, fileLabel, isCompletePublished, warnings, errors) {
  const documented = new Set(
    (chapterData.editorialGaps ?? [])
      .filter((gap) => isNonEmptyString(gap.note))
      .map((gap) => `${gap.afterVerse}->${gap.beforeVerse}`)
  );
  let previousNumber = null;
  let previousId = null;

  for (const verse of chapterData.verses ?? []) {
    if (verse.kind === "prose") {
      continue;
    }
    const match = String(verse.id ?? "").match(/^(\d+)\.(\d+)$/);
    if (!match) {
      continue;
    }
    const verseNum = Number(match[2]);
    if (previousNumber !== null) {
      if (verseNum <= previousNumber) {
        pushError(
          errors,
          fileLabel,
          `chapter ${chapterData.chapter} verse ${verse.id}`,
          `non-monotonic verse numbering: "${previousId}" followed by "${verse.id}"`
        );
      } else if (verseNum > previousNumber + 1) {
        const gapKey = `${previousId}->${verse.id}`;
        if (!documented.has(gapKey)) {
          const msg = `undocumented numbering jump ${gapKey} (add to editorialGaps with note if intentional)`;
          if (isCompletePublished) {
            pushError(errors, fileLabel, `chapter ${chapterData.chapter}`, msg);
          } else {
            pushWarning(warnings, fileLabel, `chapter ${chapterData.chapter}`, msg);
          }
        }
      }
    }
    previousNumber = verseNum;
    previousId = verse.id;
  }
}

function containsPrivateLeak(text) {
  return PRIVATE_LEAK_PATTERNS.some((pattern) => pattern.test(String(text ?? "")));
}

function validateLayerRecord(passage, record, ctx) {
  const {
    fileLabel,
    recordLabel,
    chapterTestOnly,
    editionTier,
    isPublished,
    enforceProductionNoTestOnly,
    warnings,
    errors
  } = ctx;

  if (!ALLOWED_LAYER_LANGS.has(record.lang)) {
    pushError(errors, fileLabel, recordLabel, `unsupported layer lang "${record.lang}"`);
  }
  if (!isNonEmptyString(record.text)) {
    pushError(errors, fileLabel, recordLabel, "layer text must be a non-empty string");
  }
  if (!ALLOWED_LAYER_STATES.has(record.reviewState)) {
    pushError(errors, fileLabel, recordLabel, `invalid reviewState "${record.reviewState}"`);
  }
  if (typeof record.rightsCleared !== "boolean") {
    pushError(errors, fileLabel, recordLabel, "rightsCleared must be a boolean");
  }
  if (!isNonEmptyString(record.provenance)) {
    pushError(errors, fileLabel, recordLabel, "provenance is required for non-empty layers");
  }
  if (!isNonEmptyString(record.contributor)) {
    pushError(errors, fileLabel, recordLabel, "contributor is required for non-empty layers");
  }

  // Bidirectional separation between human-reviewed and ai-working layer review states
  if (editionTier === "human-reviewed" && record.reviewState === "ai_reviewed") {
    pushError(
      errors,
      fileLabel,
      recordLabel,
      'reviewState "ai_reviewed" cannot be used in a human-reviewed chapter'
    );
  }
  if (editionTier === "ai-working" && record.reviewState === "approved") {
    pushError(
      errors,
      fileLabel,
      recordLabel,
      'human reviewState "approved" cannot be used in an ai-working chapter; use "ai_reviewed" or "draft"'
    );
  }

  // In production mode, synthetic testOnly or test-provenance layers are ALWAYS rejected regardless of parent chapter
  if (enforceProductionNoTestOnly) {
    if (record.testOnly === true) {
      pushError(errors, fileLabel, recordLabel, "testOnly layer cannot exist in production release input");
    }
    if (TEST_PROVENANCES.has(record.provenance)) {
      pushError(
        errors,
        fileLabel,
        recordLabel,
        `test provenance "${record.provenance}" is forbidden in production release input`
      );
    }
  }

  if (isPublished && containsPrivateLeak(`${record.label ?? ""} ${record.contributor ?? ""} ${record.provenance ?? ""} ${record.text ?? ""}`)) {
    pushError(errors, fileLabel, recordLabel, "published layer contains private path or credential pattern");
  }

  if (editionTier === "ai-working" && isPublished) {
    if (record.reviewState !== "ai_reviewed" || record.rightsCleared !== true) {
      pushError(
        errors,
        fileLabel,
        recordLabel,
        `published ai-working chapter cannot contain draft or uncleared layer (reviewState="${record.reviewState}", rightsCleared=${String(record.rightsCleared)})`
      );
      return;
    }
    if (!chapterTestOnly && !record.testOnly && containsPlaceholder(record.text)) {
      pushError(errors, fileLabel, recordLabel, "ai_reviewed layer text contains placeholder content");
    }
    if (DRAFT_ONLY_LABEL_PATTERNS.some((p) => p.test(String(record.label ?? "")))) {
      pushError(
        errors,
        fileLabel,
        recordLabel,
        `published ai-working layer label "${record.label}" still uses private draft label wording`
      );
    }
    const decision = evaluatePassageLayerDecision(passage, record, {
      allowTestFixtures: !enforceProductionNoTestOnly,
      editionTier
    });
    if (!decision.approved) {
      pushError(
        errors,
        fileLabel,
        recordLabel,
        `published ai-working layer failed authorization check (${decision.reason})`
      );
    }
    return;
  }

  if (record.reviewState === "approved" && record.rightsCleared === true) {
    if (!chapterTestOnly && !record.testOnly && containsPlaceholder(record.text)) {
      pushError(errors, fileLabel, recordLabel, "approved layer text contains placeholder content");
    }
    const decision = evaluatePassageLayerDecision(passage, record, {
      allowTestFixtures: !enforceProductionNoTestOnly,
      editionTier
    });
    if (decision.stale) {
      pushWarning(
        warnings,
        fileLabel,
        recordLabel,
        `approved layer will be withheld until re-reviewed (${decision.reason})`
      );
    }
  }
}

function splitParagraphs(text) {
  return String(text ?? "")
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function validatePassageSections(passage, lineOrder, fromIndex, toIndex, chapterSectionIds, fileLabel, rec, errors) {
  if (passage.sections === undefined) {
    for (const [tIndex, tr] of (passage.translations ?? []).entries()) {
      if (tr?.sectionIds !== undefined) {
        pushError(
          errors,
          fileLabel,
          `${rec} translation[${tIndex}]`,
          "translation declares sectionIds without passage.sections"
        );
      }
    }
    return;
  }

  if (!Array.isArray(passage.sections) || passage.sections.length === 0) {
    pushError(errors, fileLabel, rec, "passage.sections must be a non-empty array when present");
    return;
  }

  const passageSectionIds = new Set();
  const orderedSectionIds = [];
  const coveredIndices = [];
  const hasAnyParagraphIndex = passage.sections.some((sec) => sec?.paragraphIndex !== undefined);
  let prevFrom = null;
  let prevTo = null;
  let prevSec = null;
  let allRangesValid = fromIndex !== undefined && toIndex !== undefined && fromIndex <= toIndex;

  for (const [sIdx, sec] of passage.sections.entries()) {
    const sRec = `${rec} section[${sIdx}]`;
    if (!sec || typeof sec !== "object") {
      pushError(errors, fileLabel, sRec, "subsection entry must be an object");
      allRangesValid = false;
      continue;
    }

    if (!isNonEmptyString(sec.id) || !SECTION_ID_PATTERN.test(sec.id)) {
      pushError(errors, fileLabel, sRec, `invalid subsection id "${sec.id ?? ""}"`);
    } else if (passageSectionIds.has(sec.id) || chapterSectionIds.has(sec.id)) {
      pushError(errors, fileLabel, sRec, `duplicate subsection id "${sec.id}"`);
    } else {
      passageSectionIds.add(sec.id);
      chapterSectionIds.add(sec.id);
      orderedSectionIds.push(sec.id);
    }

    if (hasAnyParagraphIndex) {
      if (!Number.isInteger(sec.paragraphIndex) || sec.paragraphIndex < 0) {
        pushError(
          errors,
          fileLabel,
          sRec,
          "when paragraphIndex is used, every subsection must specify a non-negative integer paragraphIndex"
        );
      }
    }

    const sFrom = lineOrder.get(sec.from);
    const sTo = lineOrder.get(sec.to);
    if (sFrom === undefined || sTo === undefined || sFrom > sTo) {
      pushError(errors, fileLabel, sRec, "invalid subsection line range");
      allRangesValid = false;
      continue;
    }

    if (fromIndex !== undefined && toIndex !== undefined && (sFrom < fromIndex || sTo > toIndex)) {
      pushError(errors, fileLabel, sRec, "subsection range falls outside passage bounds");
      allRangesValid = false;
      continue;
    }

    if (allRangesValid) {
      if (sIdx === 0 && sFrom !== fromIndex) {
        pushError(
          errors,
          fileLabel,
          sRec,
          `first subsection must begin at parent passage start "${passage.from}" (got "${sec.from}")`
        );
      }
      if (prevTo !== null) {
        if (sFrom < prevFrom) {
          pushError(
            errors,
            fileLabel,
            sRec,
            `subsection order reversed: "${sec.from}" precedes previous subsection start "${prevSec.from}"`
          );
        }
        if (sFrom <= prevTo) {
          pushError(
            errors,
            fileLabel,
            sRec,
            `overlapping subsection range: "${sec.from}" overlaps previous subsection ending at "${prevSec.to}"`
          );
        } else if (sFrom > prevTo + 1) {
          pushError(
            errors,
            fileLabel,
            sRec,
            `gap in subsection coverage: omitted source line(s) between "${prevSec.to}" and "${sec.from}"`
          );
        }
      }
      for (let idx = sFrom; idx <= sTo; idx += 1) {
        coveredIndices.push(idx);
      }
      prevFrom = sFrom;
      prevTo = sTo;
      prevSec = sec;
    }
  }

  if (allRangesValid && prevTo !== null) {
    if (prevTo !== toIndex) {
      pushError(
        errors,
        fileLabel,
        rec,
        `final subsection must end at parent passage end "${passage.to}" (got "${prevSec.to}")`
      );
    }
    const expectedCount = toIndex - fromIndex + 1;
    const uniqueCount = new Set(coveredIndices).size;
    const exactMatch =
      coveredIndices.length === expectedCount &&
      uniqueCount === expectedCount &&
      coveredIndices.every((idx, pos) => idx === fromIndex + pos);
    if (!exactMatch) {
      pushError(
        errors,
        fileLabel,
        rec,
        `subsections do not exactly reconstruct parent passage range "${passage.from}".."${passage.to}"`
      );
    }
  }

  // Validate auditable translation paragraph-to-subsection mapping
  for (const [tIndex, tr] of (passage.translations ?? []).entries()) {
    if (!isNonEmptyString(tr?.text)) {
      continue;
    }
    const tRec = `${rec} translation[${tIndex}]`;
    const paragraphs = splitParagraphs(tr.text);

    if (tr.sectionIds !== undefined) {
      if (!Array.isArray(tr.sectionIds) || tr.sectionIds.length !== paragraphs.length) {
        pushError(
          errors,
          fileLabel,
          tRec,
          `translation sectionIds length (${Array.isArray(tr.sectionIds) ? tr.sectionIds.length : "non-array"}) must match paragraph count (${paragraphs.length})`
        );
      } else {
        const mapped = [];
        for (const sid of tr.sectionIds) {
          if (!passageSectionIds.has(sid)) {
            pushError(errors, fileLabel, tRec, `translation sectionIds references unknown subsection "${sid}"`);
          } else {
            mapped.push(sid);
          }
        }
        if (
          mapped.length === tr.sectionIds.length &&
          (mapped.length !== orderedSectionIds.length ||
            mapped.some((sid, idx) => sid !== orderedSectionIds[idx]))
        ) {
          pushError(
            errors,
            fileLabel,
            tRec,
            "translation sectionIds must map paragraphs in exact ordered 1-to-1 correspondence with passage.sections"
          );
        }
      }
      continue;
    }

    if (hasAnyParagraphIndex) {
      const assigned = passage.sections.map((sec) => sec?.paragraphIndex);
      const allValidIdx = assigned.every((idx) => Number.isInteger(idx) && idx >= 0 && idx < paragraphs.length);
      const uniqueAssigned = new Set(assigned);
      const orderedExpected = assigned.every((idx, pos) => idx === pos);
      if (!allValidIdx || uniqueAssigned.size !== paragraphs.length || !orderedExpected) {
        pushError(
          errors,
          fileLabel,
          tRec,
          `translation (${tr.lang}) paragraph count (${paragraphs.length}) does not match declared subsection paragraphIndex mapping`
        );
      }
      continue;
    }

    if (paragraphs.length !== passage.sections.length) {
      pushError(
        errors,
        fileLabel,
        tRec,
        `translation (${tr.lang}) has ${paragraphs.length} paragraph(s) but passage declares ${passage.sections.length} subsection(s); paragraph-to-subsection mapping must match`
      );
    }
  }
}

function validatePassages(chapterData, lineOrder, fileLabel, enforceProductionNoTestOnly, warnings, errors) {
  const passageIds = new Set();
  const chapterSectionIds = new Set();
  for (const [index, passage] of (chapterData.passages ?? []).entries()) {
    const rec = `chapter ${chapterData.chapter} passage ${passage?.id ?? index}`;
    if (!passage || !isNonEmptyString(passage.id)) {
      pushError(errors, fileLabel, rec, "passage id is required");
      continue;
    }
    if (passageIds.has(passage.id)) {
      pushError(errors, fileLabel, rec, `duplicate passage id "${passage.id}"`);
    }
    passageIds.add(passage.id);

    const fromIndex = lineOrder.get(passage.from);
    const toIndex = lineOrder.get(passage.to);
    if (fromIndex === undefined) {
      pushError(errors, fileLabel, rec, `unresolved from line "${passage.from}"`);
    }
    if (toIndex === undefined) {
      pushError(errors, fileLabel, rec, `unresolved to line "${passage.to}"`);
    }
    if (fromIndex !== undefined && toIndex !== undefined && fromIndex > toIndex) {
      pushError(errors, fileLabel, rec, `range out of order: "${passage.from}" comes after "${passage.to}"`);
    }
    if (passage.speaker && !ALLOWED_SPEAKERS.has(passage.speaker)) {
      pushError(errors, fileLabel, rec, `unknown speaker "${passage.speaker}"`);
    }
    validatePassageSections(
      passage,
      lineOrder,
      fromIndex,
      toIndex,
      chapterSectionIds,
      fileLabel,
      rec,
      errors
    );
    for (const [tIndex, translation] of (passage.translations ?? []).entries()) {
      validateLayerRecord(passage, translation, {
        fileLabel,
        recordLabel: `${rec} translation[${tIndex}]`,
        chapterTestOnly: chapterData.testOnly === true,
        editionTier: resolveEditionTier(chapterData),
        isPublished: chapterData.status === "published",
        enforceProductionNoTestOnly,
        warnings,
        errors
      });
    }
    for (const [nIndex, note] of (passage.notes ?? []).entries()) {
      validateLayerRecord(passage, note, {
        fileLabel,
        recordLabel: `${rec} note[${nIndex}]`,
        chapterTestOnly: chapterData.testOnly === true,
        editionTier: resolveEditionTier(chapterData),
        isPublished: chapterData.status === "published",
        enforceProductionNoTestOnly,
        warnings,
        errors
      });
    }
  }
}

function validatePublicationMetadata(chapterData, fileLabel, errors) {
  const rec = `chapter ${chapterData.chapter}`;
  const editionTier = resolveEditionTier(chapterData);

  if (!["partial", "complete"].includes(chapterData.coverage)) {
    pushError(errors, fileLabel, rec, "published chapters must set coverage to partial or complete");
  }
  if (containsPrivateLeak(chapterData.summary ?? "")) {
    pushError(errors, fileLabel, rec, "published summary contains private path or credential pattern");
  }

  if (editionTier === "ai-working") {
    const authDecision = evaluateOwnerAuthorizationDecision(chapterData);
    for (const err of authDecision.errors) {
      pushError(errors, fileLabel, rec, err);
    }
    if (/\bprivate\b.*\bdraft\b/i.test(String(chapterData.summary ?? ""))) {
      pushError(
        errors,
        fileLabel,
        rec,
        "published ai-working chapter summary must replace private draft wording before sealing"
      );
    }
    const hasEligibleAiTranslation = (chapterData.passages ?? []).some((passage) =>
      (passage.translations ?? []).some(
        (tr) => tr.reviewState === "ai_reviewed" && tr.rightsCleared === true
      )
    );
    if (!hasEligibleAiTranslation) {
      pushError(
        errors,
        fileLabel,
        rec,
        "published ai-working chapter requires at least one rights-cleared ai_reviewed translation layer"
      );
    }
    const chapterIastCheck = evaluateChapterIastApproval(chapterData);
    for (const err of chapterIastCheck.errors) {
      pushError(errors, fileLabel, rec, err);
    }
    return;
  }

  if (chapterData.review?.humanVerified === false) {
    pushError(
      errors,
      fileLabel,
      rec,
      'human-reviewed published chapters cannot set review.humanVerified=false; use editionTier="ai-working"'
    );
  }
  if (chapterData.review?.state !== "approved" || chapterData.review?.rightsCleared !== true) {
    pushError(errors, fileLabel, rec, "published chapters must have review.state=approved and rightsCleared=true");
  }
  if (!isNonEmptyString(chapterData.review?.reviewedBy)) {
    pushError(errors, fileLabel, rec, "published chapters must record review.reviewedBy");
  }
  if (!isValidIsoDate(chapterData.review?.reviewedAt)) {
    pushError(errors, fileLabel, rec, "published chapters must record a valid ISO date in review.reviewedAt (YYYY-MM-DD)");
  }

  const expectedSourceHash = computeSourceLinesHash(chapterData);
  if (!isNonEmptyString(chapterData.review?.sourceSha256)) {
    pushError(
      errors,
      fileLabel,
      rec,
      `published chapters must record review.sourceSha256 (current hash: ${expectedSourceHash})`
    );
  } else if (chapterData.review.sourceSha256 !== expectedSourceHash) {
    pushError(
      errors,
      fileLabel,
      rec,
      `source lines, passage range, or speaker changed since approval (recorded ${chapterData.review.sourceSha256}, current ${expectedSourceHash}); re-review required`
    );
  }

  if (chapterData.coverage === "complete") {
    const boundary = chapterData.review?.boundaryReview;
    if (
      !boundary ||
      boundary.startConfirmed !== true ||
      boundary.endConfirmed !== true ||
      !isNonEmptyString(boundary.reviewedBy) ||
      !isValidIsoDate(boundary.reviewedAt)
    ) {
      pushError(
        errors,
        fileLabel,
        rec,
        "complete published chapters require review.boundaryReview (startConfirmed, endConfirmed, reviewedBy, reviewedAt)"
      );
    }
  }

  const chapterIastCheck = evaluateChapterIastApproval(chapterData);
  for (const err of chapterIastCheck.errors) {
    pushError(errors, fileLabel, rec, err);
  }
}

export function validateChapter(chapterData, edition, chapterMap, options = {}) {
  const { fileLabel = "", enforceProductionNoTestOnly = false } = options;
  const errors = [];
  const warnings = [];
  const sourcesById = new Map((edition.sources ?? []).map((src) => [src.id, src]));
  const reservedSet = new Set([...RESERVED_HTML_IDS, ...sourcesById.keys()]);
  const mapEntry = (chapterMap.chapters ?? []).find((ch) => ch.number === chapterData?.chapter);
  const rec = `chapter ${chapterData?.chapter ?? "unknown"}`;

  if (!mapEntry) {
    pushError(errors, fileLabel, rec, "chapter number is not listed in chapter-map.json");
  } else if (String(chapterData.slug) !== String(mapEntry.slug)) {
    pushError(errors, fileLabel, rec, `slug "${chapterData.slug}" does not match chapter-map "${mapEntry.slug}"`);
  }

  if (!ALLOWED_STATUSES.has(chapterData?.status)) {
    pushError(errors, fileLabel, rec, `invalid status "${chapterData?.status}"`);
  }
  const editionTier = resolveEditionTier(chapterData);
  if (chapterData?.editionTier !== undefined && !ALLOWED_EDITION_TIERS.has(chapterData.editionTier)) {
    pushError(
      errors,
      fileLabel,
      rec,
      `invalid editionTier "${chapterData.editionTier}" (expected human-reviewed or ai-working)`
    );
  }
  if (editionTier === "ai-working" && chapterData?.review?.state === "approved") {
    pushError(
      errors,
      fileLabel,
      rec,
      'editionTier="ai-working" cannot use human review.state="approved"; use "ai_reviewed_owner_authorized" or "unreviewed"'
    );
  }
  if (editionTier === "human-reviewed" && chapterData?.review?.state === "ai_reviewed_owner_authorized") {
    pushError(
      errors,
      fileLabel,
      rec,
      'review.state="ai_reviewed_owner_authorized" requires editionTier="ai-working"'
    );
  }
  if (!ALLOWED_COVERAGES.has(chapterData?.coverage)) {
    pushError(errors, fileLabel, rec, `invalid coverage "${chapterData?.coverage}"`);
  }
  if (!sourcesById.has(chapterData?.sourceId)) {
    pushError(errors, fileLabel, rec, `unknown sourceId "${chapterData?.sourceId}"`);
  }

  if (enforceProductionNoTestOnly && chapterData?.testOnly === true) {
    pushError(errors, fileLabel, rec, "testOnly fixture records cannot be published in production release mode");
  }

  const isPublished = chapterData?.status === "published";
  if (isPublished) {
    validatePublicationMetadata(chapterData, fileLabel, errors);
  }

  const verseIds = new Set();
  const allHtmlIds = new Set();
  const lineIds = new Set();
  const lineOrder = new Map();
  let flatIndex = 0;

  if (!Array.isArray(chapterData?.verses) || chapterData.verses.length === 0) {
    pushError(errors, fileLabel, rec, "verses must be a non-empty array");
  }

  for (const [vIndex, verse] of (chapterData?.verses ?? []).entries()) {
    const vRec = `chapter ${chapterData?.chapter} verse ${verse?.id ?? vIndex}`;
    if (!verse || !isNonEmptyString(verse.id)) {
      pushError(errors, fileLabel, vRec, "verse id is required");
      continue;
    }
    if (verseIds.has(verse.id)) {
      pushError(errors, fileLabel, vRec, `duplicate verse id "${verse.id}"`);
    }
    verseIds.add(verse.id);

    const parsedVerse = parseStructuredVerseId(verse.id, verse.kind ?? "verse");
    if (!parsedVerse || parsedVerse.chapter !== chapterData.chapter) {
      pushError(
        errors,
        fileLabel,
        vRec,
        `verse id "${verse.id}" does not match chapter ${chapterData.chapter} convention ("${chapterData.chapter}.N", "${chapterData.chapter}.N-var", or "${chapterData.chapter}.pN" for prose)`
      );
    } else if (parsedVerse.kind === "verse-variant" && !isNonEmptyString(verse.editorialNote)) {
      pushError(
        errors,
        fileLabel,
        vRec,
        `variant verse id "${verse.id}" requires an editorialNote`
      );
    }

    if (verse.displayNumber && verse.displayNumber !== verse.id && !isNonEmptyString(verse.editorialNote)) {
      pushError(
        errors,
        fileLabel,
        vRec,
        `displayNumber "${verse.displayNumber}" differs from verse id "${verse.id}" without an editorialNote`
      );
    }

    if (!verse.anchor || !HTML_ID_PATTERN.test(verse.anchor)) {
      pushError(errors, fileLabel, vRec, `invalid HTML anchor "${verse.anchor}"`);
    } else if (allHtmlIds.has(verse.anchor)) {
      pushError(errors, fileLabel, vRec, `duplicate HTML anchor "${verse.anchor}"`);
    } else {
      allHtmlIds.add(verse.anchor);
      validateReservedAnchor(verse.anchor, fileLabel, vRec, reservedSet, errors);
    }

    if (verse.sourceId && !sourcesById.has(verse.sourceId)) {
      pushError(errors, fileLabel, vRec, `unknown verse sourceId "${verse.sourceId}"`);
    }

    if (!Array.isArray(verse.lines) || verse.lines.length === 0) {
      pushError(errors, fileLabel, vRec, "verse.lines must be a non-empty array");
      continue;
    }

    for (const line of verse.lines) {
      validateLineRecord(line, verse, chapterData, {
        fileLabel,
        lineIds,
        allHtmlIds,
        reservedSet,
        sourcesById,
        primarySourceId: chapterMap.sourceKey,
        mapEntry,
        isPublished,
        errors
      });
      if (line?.id) {
        lineOrder.set(line.id, flatIndex);
        flatIndex += 1;
      }
    }
  }

  const isCompletePublished = isPublished && chapterData?.coverage === "complete";
  validateNumberingGaps(chapterData ?? {}, fileLabel, isCompletePublished, warnings, errors);
  validatePassages(
    chapterData ?? {},
    lineOrder,
    fileLabel,
    enforceProductionNoTestOnly,
    warnings,
    errors
  );

  // Validate optional originalHeading and colophon page metadata and publication rules
  const primarySource = sourcesById.get(chapterData?.sourceId);
  for (const [metaKey, metaObj] of [
    ["originalHeading", chapterData?.originalHeading],
    ["colophon", chapterData?.colophon]
  ]) {
    if (!metaObj) continue;
    const metaRec = `${rec} ${metaKey}`;
    if (metaObj.pages !== undefined) {
      if (!Array.isArray(metaObj.pages) || metaObj.pages.length === 0) {
        pushError(errors, fileLabel, metaRec, `${metaKey}.pages must be a non-empty array of integers`);
      } else if (primarySource) {
        validateLinePages(
          { pages: metaObj.pages },
          chapterData,
          mapEntry,
          primarySource,
          chapterMap.sourceKey,
          fileLabel,
          metaRec,
          errors
        );
      }
    }
    const activeFrame =
      metaObj.verified === true || (editionTier === "ai-working" && metaObj.aiReviewed === true);
    if (isPublished && activeFrame) {
      if (!isNonEmptyString(metaObj.sa)) {
        pushError(errors, fileLabel, metaRec, `active ${metaKey} requires non-empty sa text`);
      }
      if (!Array.isArray(metaObj.pages) || metaObj.pages.length === 0) {
        pushError(errors, fileLabel, metaRec, `active ${metaKey} in published chapters requires valid source pages`);
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function validateChapterFileSet(records, { requireCanonicalFilename = true } = {}) {
  const errors = [];
  const seenByChapter = new Map();

  for (const record of records) {
    const fileName = path.basename(record.filePath);
    const chapterNum = record.data?.chapter;

    if (requireCanonicalFilename) {
      const match = fileName.match(CANONICAL_FILENAME_PATTERN);
      if (!match || Number(match[1]) !== chapterNum) {
        const expected = Number.isInteger(chapterNum)
          ? `${String(chapterNum).padStart(2, "0")}.json`
          : "NN.json";
        errors.push(
          `${record.fileLabel}: filename "${fileName}" must match canonical chapter filename "${expected}"`
        );
      }
    }

    if (Number.isInteger(chapterNum)) {
      const existing = seenByChapter.get(chapterNum);
      if (existing) {
        errors.push(
          `duplicate chapter ${chapterNum} across "${existing}" and "${record.fileLabel}"`
        );
      } else {
        seenByChapter.set(chapterNum, record.fileLabel);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export function validateChapterMap(chapterMap, edition) {
  const errors = [];
  const sourcesById = new Map((edition.sources ?? []).map((src) => [src.id, src]));
  const primarySource = sourcesById.get(chapterMap.sourceKey);
  if (!primarySource) {
    errors.push(`chapter-map.json: unknown sourceKey "${chapterMap.sourceKey}"`);
  }

  const seenNumbers = new Set();
  const seenSlugs = new Set();
  let previousNumber = 0;

  for (const chapter of chapterMap.chapters ?? []) {
    if (chapter.number <= previousNumber) {
      errors.push(`chapter-map.json: chapter ${chapter.number} is out of ascending order`);
    }
    if (seenNumbers.has(chapter.number)) {
      errors.push(`chapter-map.json: duplicate chapter number ${chapter.number}`);
    }
    if (seenSlugs.has(chapter.slug)) {
      errors.push(`chapter-map.json: duplicate chapter slug "${chapter.slug}"`);
    }
    if (chapter.pdfStart > chapter.pdfEnd || chapter.pdfEnd > chapterMap.sourcePageCount) {
      errors.push(`chapter-map.json: invalid pdf page range on chapter ${chapter.number}`);
    }
    seenNumbers.add(chapter.number);
    seenSlugs.add(chapter.slug);
    previousNumber = chapter.number;
  }

  return { valid: errors.length === 0, errors };
}
