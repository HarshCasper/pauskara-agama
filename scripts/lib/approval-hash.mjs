import { createHash } from "node:crypto";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const ALLOWED_EDITION_TIERS = new Set(["human-reviewed", "ai-working"]);
export const ALLOWED_DISTRIBUTION_SCOPES = new Set([
  "website-only",
  "website-and-public-repo",
  "custom-verified-host"
]);
const OPAQUE_EVIDENCE_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{5,63}$/;
const UNSAFE_EVIDENCE_PATTERNS = [
  /\/Users\//,
  /\/home\//,
  /[A-Za-z]:\\/,
  /file:\/\//i,
  /https?:/i,
  /mailto:/i,
  /\.\./,
  /@/,
  /\s/,
  /api-subscription-key/i,
  /\bsk_[A-Za-z0-9]{12,}/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}/i,
  /X-Amz-Signature/i,
  /[\r\n]/
];

export function resolveEditionTier(chapterData) {
  return chapterData?.editionTier ?? "human-reviewed";
}

export function isSafeEvidenceRef(value) {
  if (!isNonEmptyString(value)) {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed !== value || !OPAQUE_EVIDENCE_REF_PATTERN.test(trimmed)) {
    return false;
  }
  return !UNSAFE_EVIDENCE_PATTERNS.some((pattern) => pattern.test(trimmed));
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

function sha256(payload) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function normalizePassageSectionsForHash(passage) {
  if (!Array.isArray(passage?.sections) || passage.sections.length === 0) {
    return null;
  }
  return passage.sections.map((section, index) => ({
    order: index,
    id: section?.id ?? null,
    from: section?.from ?? null,
    to: section?.to ?? null,
    paragraphIndex: Number.isInteger(section?.paragraphIndex) ? section.paragraphIndex : index
  }));
}

export function computeSourceLinesHash(chapterData) {
  const payload = {
    chapter: chapterData?.chapter ?? null,
    slug: chapterData?.slug ?? null,
    sourceId: chapterData?.sourceId ?? null,
    verses: (chapterData?.verses ?? []).map((verse) => ({
      id: verse.id ?? null,
      anchor: verse.anchor ?? null,
      displayNumber: verse.displayNumber ?? verse.id ?? null,
      kind: verse.kind ?? "verse",
      sourceId: verse.sourceId ?? null,
      lines: (verse.lines ?? []).map((line) => ({
        id: line.id ?? null,
        sa: line.sa ?? null,
        pages: line.pages ?? [],
        sourceId: line.sourceId ?? null,
        omission: line.omission ?? null
      }))
    })),
    passageStructure: (chapterData?.passages ?? []).map((passage) => {
      const entry = {
        id: passage.id ?? null,
        from: passage.from ?? null,
        to: passage.to ?? null,
        speaker: passage.speaker ?? "unassigned"
      };
      const sections = normalizePassageSectionsForHash(passage);
      if (sections) {
        entry.sections = sections;
      }
      return entry;
    })
  };

  if (
    isNonEmptyString(chapterData?.originalHeading?.sa) ||
    chapterData?.originalHeading?.verified === true ||
    chapterData?.originalHeading?.aiReviewed === true
  ) {
    payload.originalHeading = {
      sa: chapterData.originalHeading.sa ?? null,
      iast: chapterData.originalHeading.iast ?? null,
      pages: chapterData.originalHeading.pages ?? [],
      verified: chapterData.originalHeading.verified === true,
      ...(chapterData.originalHeading.aiReviewed === true ? { aiReviewed: true } : {})
    };
  }

  if (
    isNonEmptyString(chapterData?.colophon?.sa) ||
    chapterData?.colophon?.verified === true ||
    chapterData?.colophon?.aiReviewed === true
  ) {
    payload.colophon = {
      sa: chapterData.colophon.sa ?? null,
      iast: chapterData.colophon.iast ?? null,
      pages: chapterData.colophon.pages ?? [],
      verified: chapterData.colophon.verified === true,
      ...(chapterData.colophon.aiReviewed === true ? { aiReviewed: true } : {})
    };
  }

  return sha256(payload);
}

export function computeSingleLineIastHash(lineId, iastText) {
  return sha256({
    id: lineId ?? null,
    iast: iastText ?? null
  });
}

export function computeIastLinesHash(chapterData) {
  return sha256({
    chapter: chapterData?.chapter ?? null,
    lines: (chapterData?.verses ?? []).flatMap((verse) =>
      (verse.lines ?? [])
        .filter((line) => !line.iastReview)
        .map((line) => ({
          id: line.id ?? null,
          iast: line.iast ?? null
        }))
    )
  });
}

export function computePassageLayerHash(passage, layer) {
  const payload = {
    passageId: passage?.id ?? null,
    from: passage?.from ?? null,
    to: passage?.to ?? null,
    speaker: passage?.speaker ?? "unassigned",
    lang: layer?.lang ?? null,
    label: layer?.label ?? "",
    text: layer?.text ?? "",
    contributor: layer?.contributor ?? "",
    provenance: layer?.provenance ?? ""
  };
  const sections = normalizePassageSectionsForHash(passage);
  if (sections) {
    payload.sections = sections;
  }
  if (Array.isArray(layer?.sectionIds) && layer.sectionIds.length > 0) {
    payload.sectionIds = [...layer.sectionIds];
  }
  return sha256(payload);
}

export function evaluateChapterIastApproval(chapterData) {
  const approval = chapterData?.iastApproval;
  if (!approval || approval.state !== "approved") {
    return { approved: false, errors: [] };
  }
  const errors = [];
  if (approval.rightsCleared !== true) {
    errors.push("approved iastApproval requires rightsCleared=true");
  }
  if (!isNonEmptyString(approval.contributor) || !isNonEmptyString(approval.provenance)) {
    errors.push("approved iastApproval requires contributor and provenance");
  }
  if (!isNonEmptyString(approval.reviewedBy) || !isValidIsoDate(approval.reviewedAt)) {
    errors.push("approved iastApproval requires reviewedBy and ISO reviewedAt");
  }
  const expected = computeIastLinesHash(chapterData);
  if (approval.iastSha256 !== expected) {
    errors.push(
      `IAST lines changed since approval (recorded ${approval.iastSha256}, current ${expected}); re-review required`
    );
  }
  return { approved: errors.length === 0, errors };
}

export function evaluateLineIastDecision(chapterData, line) {
  if (!isNonEmptyString(line?.iast)) {
    return { present: false, approved: false, restricted: false, errors: [] };
  }

  // Explicit line-level iastReview ALWAYS overrides chapter-level approval
  if (line.iastReview !== undefined && line.iastReview !== null) {
    const rev = line.iastReview;
    if (rev.state !== "approved" || rev.rightsCleared !== true) {
      return { present: true, approved: false, restricted: true, errors: [] };
    }
    const errors = [];
    if (!isNonEmptyString(rev.contributor) || !isNonEmptyString(rev.provenance)) {
      errors.push("approved line iastReview requires contributor and provenance");
    }
    if (!isNonEmptyString(rev.reviewedBy) || !isValidIsoDate(rev.reviewedAt)) {
      errors.push("approved line iastReview requires reviewedBy and ISO reviewedAt");
    }
    const expectedLineHash = computeSingleLineIastHash(line.id, line.iast);
    if (rev.iastSha256 !== expectedLineHash) {
      errors.push(
        `line IAST changed since approval (recorded ${rev.iastSha256}, current ${expectedLineHash}); re-review required`
      );
    }
    return { present: true, approved: errors.length === 0, restricted: false, errors };
  }

  const chapterCheck = evaluateChapterIastApproval(chapterData);
  return {
    present: true,
    approved: chapterCheck.approved,
    restricted: false,
    errors: []
  };
}

export function computeOwnerAuthorizationHash(chapterData) {
  const auth = chapterData?.ownerAuthorization ?? {};
  const disc = chapterData?.aiDisclosure ?? {};
  const rev = chapterData?.review ?? {};
  return sha256({
    editionTier: resolveEditionTier(chapterData),
    chapter: chapterData?.chapter ?? null,
    slug: chapterData?.slug ?? null,
    coverage: chapterData?.coverage ?? null,
    sourceId: chapterData?.sourceId ?? null,
    summary: chapterData?.summary ?? "",
    sourceSha256: computeSourceLinesHash(chapterData),
    review: {
      state: rev.state ?? null,
      humanVerified: rev.humanVerified === false ? false : rev.humanVerified ?? null,
      rightsCleared: rev.rightsCleared === true
    },
    aiDisclosure: {
      disclosed: disc.disclosed === true,
      summaryEn: disc.summaryEn ?? "",
      summaryHi: disc.summaryHi ?? ""
    },
    ownerAuthorization: {
      authorizedBy: auth.authorizedBy ?? "",
      authorizedAt: auth.authorizedAt ?? "",
      distributionScope: auth.distributionScope ?? "",
      evidenceRef: auth.evidenceRef ?? "",
      sourceRightsCleared: auth.sourceRightsCleared === true,
      providerTermsCleared: auth.providerTermsCleared === true,
      aiDisclosureConfirmed: auth.aiDisclosureConfirmed === true
    },
    passages: (chapterData?.passages ?? []).map((passage) => {
      const entry = {
        id: passage.id ?? null,
        from: passage.from ?? null,
        to: passage.to ?? null,
        speaker: passage.speaker ?? "unassigned",
        translations: (passage.translations ?? []).map((tr) => ({
          lang: tr.lang ?? null,
          label: tr.label ?? "",
          reviewState: tr.reviewState ?? null,
          rightsCleared: tr.rightsCleared === true,
          authorizedBy: tr.authorizedBy ?? "",
          authorizedAt: tr.authorizedAt ?? "",
          layerHash: computePassageLayerHash(passage, tr)
        })),
        notes: (passage.notes ?? []).map((note) => ({
          lang: note.lang ?? null,
          label: note.label ?? "",
          reviewState: note.reviewState ?? null,
          rightsCleared: note.rightsCleared === true,
          authorizedBy: note.authorizedBy ?? "",
          authorizedAt: note.authorizedAt ?? "",
          layerHash: computePassageLayerHash(passage, note)
        }))
      };
      const sections = normalizePassageSectionsForHash(passage);
      if (sections) {
        entry.sections = sections;
      }
      return entry;
    })
  });
}

export function evaluateOwnerAuthorizationDecision(chapterData) {
  const errors = [];
  const tier = resolveEditionTier(chapterData);
  if (tier !== "ai-working") {
    return { authorized: false, errors: [`editionTier must be "ai-working" (got "${tier}")`] };
  }

  const rev = chapterData?.review ?? {};
  if (rev.state !== "ai_reviewed_owner_authorized") {
    errors.push('ai-working release requires review.state="ai_reviewed_owner_authorized"');
  }
  if (rev.humanVerified !== false) {
    errors.push("ai-working release requires explicit review.humanVerified=false");
  }
  if (rev.rightsCleared !== true) {
    errors.push("ai-working release requires review.rightsCleared=true");
  }

  const expectedSourceHash = computeSourceLinesHash(chapterData);
  if (!isNonEmptyString(rev.sourceSha256) || rev.sourceSha256 !== expectedSourceHash) {
    errors.push(
      `ai-working source lines, passage structure, or subsections do not match review.sourceSha256 (expected ${expectedSourceHash})`
    );
  }

  const disc = chapterData?.aiDisclosure;
  if (
    !disc ||
    disc.disclosed !== true ||
    !isNonEmptyString(disc.summaryEn) ||
    !isNonEmptyString(disc.summaryHi)
  ) {
    errors.push("ai-working release requires aiDisclosure with disclosed=true, summaryEn, and summaryHi");
  }

  const auth = chapterData?.ownerAuthorization;
  if (!auth || typeof auth !== "object") {
    errors.push("ai-working release requires ownerAuthorization record");
    return { authorized: false, errors };
  }
  if (!isNonEmptyString(auth.authorizedBy)) {
    errors.push("ownerAuthorization.authorizedBy is required");
  }
  if (!isValidIsoDate(auth.authorizedAt)) {
    errors.push("ownerAuthorization.authorizedAt must be a valid ISO date (YYYY-MM-DD)");
  }
  if (!ALLOWED_DISTRIBUTION_SCOPES.has(auth.distributionScope)) {
    errors.push(
      `ownerAuthorization.distributionScope must be one of ${[...ALLOWED_DISTRIBUTION_SCOPES].join(", ")}`
    );
  }
  if (!isSafeEvidenceRef(auth.evidenceRef)) {
    errors.push(
      "ownerAuthorization.evidenceRef must be a short opaque ID (6-64 chars, letters/digits/._:-, no spaces, paths, URLs, emails, credentials, or correspondence)"
    );
  }
  if (auth.sourceRightsCleared !== true) {
    errors.push("ownerAuthorization.sourceRightsCleared must be true");
  }
  if (auth.providerTermsCleared !== true) {
    errors.push("ownerAuthorization.providerTermsCleared must be true");
  }
  if (auth.aiDisclosureConfirmed !== true) {
    errors.push("ownerAuthorization.aiDisclosureConfirmed must be true");
  }

  const expectedAuthHash = computeOwnerAuthorizationHash(chapterData);
  if (!isNonEmptyString(auth.authorizationSha256)) {
    errors.push(
      `ownerAuthorization.authorizationSha256 is required (current hash: ${expectedAuthHash})`
    );
  } else if (auth.authorizationSha256 !== expectedAuthHash) {
    errors.push(
      `owner authorization invalidated by content, structure, layer, scope, or tier edit (recorded ${auth.authorizationSha256}, current ${expectedAuthHash})`
    );
  }

  return { authorized: errors.length === 0, errors };
}

export function evaluatePassageLayerDecision(
  passage,
  layer,
  { allowTestFixtures = false, editionTier = "human-reviewed" } = {}
) {
  if (!allowTestFixtures && layer?.testOnly === true) {
    return { approved: false, stale: false, blockedTestOnly: true, reason: "testOnly layer" };
  }

  if (editionTier === "ai-working") {
    if (layer?.reviewState === "approved") {
      return {
        approved: false,
        stale: true,
        blockedTestOnly: false,
        reason: 'human "approved" layer state cannot be used in ai-working tier'
      };
    }
    if (layer?.reviewState !== "ai_reviewed" || layer?.rightsCleared !== true) {
      return { approved: false, stale: false, blockedTestOnly: false, reason: "draft or uncleared" };
    }
    if (
      !isNonEmptyString(layer.contributor) ||
      !isNonEmptyString(layer.provenance) ||
      !isNonEmptyString(layer.authorizedBy) ||
      !isValidIsoDate(layer.authorizedAt)
    ) {
      return {
        approved: false,
        stale: true,
        blockedTestOnly: false,
        reason: "missing ai-working authorization metadata (authorizedBy, authorizedAt, contributor, provenance)"
      };
    }
    const expectedHash = computePassageLayerHash(passage, layer);
    if (layer.approvalSha256 !== expectedHash) {
      return {
        approved: false,
        stale: true,
        blockedTestOnly: false,
        reason: "layer, speaker, range, subsections, or contributor changed since authorization"
      };
    }
    return { approved: true, stale: false, blockedTestOnly: false, reason: "ai_reviewed" };
  }

  if (layer?.reviewState === "ai_reviewed") {
    return {
      approved: false,
      stale: true,
      blockedTestOnly: false,
      reason: 'ai_reviewed layer is not allowed in human-reviewed tier'
    };
  }
  if (layer?.reviewState !== "approved" || layer?.rightsCleared !== true) {
    return { approved: false, stale: false, blockedTestOnly: false, reason: "draft or uncleared" };
  }
  if (
    !isNonEmptyString(layer.contributor) ||
    !isNonEmptyString(layer.provenance) ||
    !isNonEmptyString(layer.reviewedBy) ||
    !isValidIsoDate(layer.reviewedAt)
  ) {
    return {
      approved: false,
      stale: true,
      blockedTestOnly: false,
      reason: "missing reviewer metadata"
    };
  }
  const expectedHash = computePassageLayerHash(passage, layer);
  if (layer.approvalSha256 !== expectedHash) {
    return {
      approved: false,
      stale: true,
      blockedTestOnly: false,
      reason: "layer, speaker, range, or contributor changed since approval"
    };
  }
  return { approved: true, stale: false, blockedTestOnly: false, reason: "approved" };
}
