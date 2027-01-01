import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  ALLOWED_DISTRIBUTION_SCOPES,
  ALLOWED_EDITION_TIERS,
  isSafeEvidenceRef
} from "./approval-hash.mjs";
import {
  evaluateDistributionScopeForTarget,
  resolveReleaseTarget
} from "./release-policy.mjs";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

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

function emptyGlossary(mode) {
  return {
    available: false,
    mode,
    status: "empty",
    editionTier: "human-reviewed",
    isAiWorking: false,
    testOnly: false,
    humanVerified: false,
    privateEvidenceRef: null,
    title: "Philosophical Glossary",
    disclaimerEn: "",
    disclaimerHi: "",
    aiDisclosureSummaryEn: "",
    aiDisclosureSummaryHi: "",
    entries: [],
    chaptersRepresented: []
  };
}

export function resolveGlossaryEditionTier(payload) {
  return payload?.editionTier ?? null;
}

export function computeGlossaryContentHash(payload) {
  const entries = Array.isArray(payload?.entries)
    ? payload.entries.map((entry) => ({
        id: String(entry?.id ?? "").trim(),
        sa: String(entry?.sa ?? "").trim(),
        iast: String(entry?.iast ?? "").trim(),
        en: String(entry?.en ?? "").trim(),
        hi: String(entry?.hi ?? "").trim(),
        note: String(entry?.note ?? "").trim(),
        contextualEntry: entry?.contextualEntry === true,
        distinctions: Array.isArray(entry?.distinctions)
          ? entry.distinctions.map((item) => String(item).trim())
          : [],
        chapters: Array.isArray(entry?.chapters)
          ? [...new Set(entry.chapters.map(Number).filter(Number.isInteger))].sort((a, b) => a - b)
          : [],
        references: Array.isArray(entry?.references)
          ? entry.references.map((ref) => ({
              chapter: Number(ref?.chapter ?? 0),
              lineId: String(ref?.lineId ?? "").trim(),
              anchor: String(ref?.anchor ?? "").trim()
            }))
          : []
      }))
    : [];

  return sha256({
    title: String(payload?.title ?? "").trim(),
    disclaimerEn: String(payload?.disclaimerEn ?? "").trim(),
    disclaimerHi: String(payload?.disclaimerHi ?? "").trim(),
    entries
  });
}

export function computeGlossaryAuthorizationHash(payload) {
  const rev = payload?.review ?? {};
  const disc = payload?.aiDisclosure ?? {};
  const auth = payload?.ownerAuthorization ?? {};
  return sha256({
    editionTier: resolveGlossaryEditionTier(payload),
    status: payload?.status ?? null,
    rightsCleared: payload?.rightsCleared === true,
    contentSha256: computeGlossaryContentHash(payload),
    review: {
      state: rev.state ?? null,
      humanVerified: rev.humanVerified === false ? false : rev.humanVerified ?? null,
      rightsCleared: rev.rightsCleared === true,
      reviewedBy: rev.reviewedBy ?? "",
      reviewedAt: rev.reviewedAt ?? ""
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
    }
  });
}

function validateGlossaryOwnerAuthorization(payload, { fileLabel, target, tier, errors }) {
  const auth = payload?.ownerAuthorization;
  if (!auth || typeof auth !== "object") {
    errors.push(`${fileLabel}: public glossary requires ownerAuthorization record.`);
    return;
  }
  if (!isNonEmptyString(auth.authorizedBy)) {
    errors.push(`${fileLabel}: ownerAuthorization.authorizedBy is required.`);
  }
  if (!isValidIsoDate(auth.authorizedAt)) {
    errors.push(`${fileLabel}: ownerAuthorization.authorizedAt must be a valid ISO date (YYYY-MM-DD).`);
  }
  if (!ALLOWED_DISTRIBUTION_SCOPES.has(auth.distributionScope)) {
    errors.push(
      `${fileLabel}: ownerAuthorization.distributionScope must be one of ${[...ALLOWED_DISTRIBUTION_SCOPES].join(", ")}.`
    );
  } else {
    const scopeCheck = evaluateDistributionScopeForTarget(auth.distributionScope, target, "glossary");
    if (!scopeCheck.allowed) {
      errors.push(`${fileLabel}: ${scopeCheck.error}`);
    }
  }
  if (!isSafeEvidenceRef(auth.evidenceRef)) {
    errors.push(
      `${fileLabel}: ownerAuthorization.evidenceRef must be a non-identifying opaque archive ID (6-64 chars, no paths, URLs, emails, or secrets).`
    );
  }
  if (auth.sourceRightsCleared !== true) {
    errors.push(`${fileLabel}: ownerAuthorization.sourceRightsCleared must be true.`);
  }
  if (tier === "ai-working") {
    if (auth.providerTermsCleared !== true) {
      errors.push(`${fileLabel}: ai-working glossary requires ownerAuthorization.providerTermsCleared=true.`);
    }
    if (auth.aiDisclosureConfirmed !== true) {
      errors.push(`${fileLabel}: ai-working glossary requires ownerAuthorization.aiDisclosureConfirmed=true.`);
    }
  }
  const expectedAuthHash = computeGlossaryAuthorizationHash(payload);
  if (!isNonEmptyString(auth.ownerAuthorizationSha256) || auth.ownerAuthorizationSha256 !== expectedAuthHash) {
    errors.push(
      `${fileLabel}: glossary metadata or entries do not match ownerAuthorization.ownerAuthorizationSha256 (expected ${expectedAuthHash}).`
    );
  }
}

function validateReleasePolicy(
  payload,
  { fileLabel, target, allowAiWorking, requireAiOptIn, allowTestFixtures, errors }
) {
  if (payload.testOnly === true && !allowTestFixtures) {
    errors.push(`${fileLabel}: testOnly glossary is forbidden in public release builds.`);
  }
  if (payload.status !== "published") {
    errors.push(
      `${fileLabel}: public glossary requires explicit status="published" (found "${payload.status ?? "unset"}").`
    );
  }
  const tier = resolveGlossaryEditionTier(payload);
  const hasValidTier = ALLOWED_EDITION_TIERS.has(tier);
  if (!hasValidTier) {
    errors.push(
      `${fileLabel}: public glossary requires explicit editionTier ("human-reviewed" or "ai-working", found "${tier ?? "unset"}").`
    );
  }
  if (payload.rightsCleared !== true) {
    errors.push(`${fileLabel}: public glossary requires rightsCleared=true.`);
  }

  const rev = payload.review;
  if (!rev || typeof rev !== "object") {
    errors.push(`${fileLabel}: public glossary requires review metadata.`);
  } else {
    if (rev.rightsCleared !== true) {
      errors.push(`${fileLabel}: public glossary requires review.rightsCleared=true.`);
    }
    const expectedContentHash = computeGlossaryContentHash(payload);
    if (!isNonEmptyString(rev.contentSha256) || rev.contentSha256 !== expectedContentHash) {
      errors.push(
        `${fileLabel}: glossary entries changed since sealing; review.contentSha256 mismatch (expected ${expectedContentHash}).`
      );
    }
    if (tier === "human-reviewed") {
      if (rev.state !== "approved") {
        errors.push(`${fileLabel}: human-reviewed glossary requires review.state="approved".`);
      }
      if (rev.humanVerified !== true || payload.humanVerified === false) {
        errors.push(`${fileLabel}: human-reviewed glossary requires review.humanVerified=true.`);
      }
      if (!isNonEmptyString(rev.reviewedBy) || !isValidIsoDate(rev.reviewedAt)) {
        errors.push(`${fileLabel}: human-reviewed glossary requires review.reviewedBy and ISO review.reviewedAt.`);
      }
    } else if (tier === "ai-working") {
      if (requireAiOptIn && !allowAiWorking) {
        errors.push(
          `${fileLabel}: ai-working glossary requires explicit opt-in (ALLOW_AI_WORKING_EDITION=1).`
        );
      }
      if (rev.state !== "ai_reviewed_owner_authorized") {
        errors.push(
          `${fileLabel}: ai-working glossary requires review.state="ai_reviewed_owner_authorized".`
        );
      }
      if (rev.humanVerified !== false || payload.humanVerified === true) {
        errors.push(`${fileLabel}: ai-working glossary requires explicit review.humanVerified=false.`);
      }
      const disc = payload.aiDisclosure;
      if (
        !disc ||
        disc.disclosed !== true ||
        !isNonEmptyString(disc.summaryEn) ||
        !isNonEmptyString(disc.summaryHi)
      ) {
        errors.push(
          `${fileLabel}: ai-working glossary requires aiDisclosure with disclosed=true, summaryEn, and summaryHi.`
        );
      }
      if (!isNonEmptyString(payload.disclaimerEn) || !isNonEmptyString(payload.disclaimerHi)) {
        errors.push(
          `${fileLabel}: ai-working glossary requires non-empty bilingual disclaimerEn and disclaimerHi.`
        );
      }
    }
  }

  validateGlossaryOwnerAuthorization(payload, { fileLabel, target, tier, errors });
}

export function validateGlossaryPayload(
  payload,
  {
    fileLabel = "glossary.json",
    enforceReleaseSafety = false,
    target = "github-pages",
    allowAiWorking = false,
    requireAiOptIn = false,
    allowTestFixtures = false
  } = {}
) {
  const errors = [];
  if (!payload || typeof payload !== "object") {
    return { valid: false, errors: [`${fileLabel}: glossary payload must be an object.`] };
  }
  if (!Array.isArray(payload.entries)) {
    return { valid: false, errors: [`${fileLabel}: glossary must provide an "entries" array.`] };
  }
  if (enforceReleaseSafety) {
    validateReleasePolicy(payload, {
      fileLabel,
      target,
      allowAiWorking,
      requireAiOptIn,
      allowTestFixtures,
      errors
    });
  }
  const seenIds = new Set();
  for (const [idx, entry] of payload.entries.entries()) {
    const prefix = `${fileLabel}: entries[${idx}]`;
    if (!entry || typeof entry !== "object") {
      errors.push(`${prefix} must be an object.`);
      continue;
    }
    const id = String(entry.id ?? "").trim();
    if (!id || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id)) {
      errors.push(`${prefix} has invalid id "${id}".`);
    } else if (seenIds.has(id)) {
      errors.push(`${prefix} duplicates id "${id}".`);
    } else {
      seenIds.add(id);
    }
    if (!String(entry.sa ?? "").trim()) {
      errors.push(`${prefix} (${id}) missing Sanskrit term "sa".`);
    }
    if (!String(entry.en ?? "").trim()) {
      errors.push(`${prefix} (${id}) missing English meaning "en".`);
    }
    if (entry.references !== undefined && !Array.isArray(entry.references)) {
      errors.push(`${prefix} (${id}) references must be an array.`);
    }
  }
  return { valid: errors.length === 0, errors };
}

export function loadGlossaryForMode(repoRoot, mode, env, readableChapters) {
  const readableByNum = new Map(readableChapters.map((ch) => [ch.number, ch]));
  let glossaryPath = null;
  let enforceReleaseSafety = false;
  let target = "github-pages";
  let allowAiWorking = false;
  let allowTestFixtures = false;

  if (mode === "editorial") {
    const candidate = env.EDITORIAL_GLOSSARY_PATH
      ? path.resolve(repoRoot, env.EDITORIAL_GLOSSARY_PATH)
      : path.join(repoRoot, "drafts", "glossary.json");
    if (existsSync(candidate)) {
      glossaryPath = candidate;
    }
  } else if (mode === "preview" || mode === "stress") {
    const candidate = path.join(repoRoot, "fixtures", "preview", "glossary.json");
    if (existsSync(candidate)) {
      glossaryPath = candidate;
    }
  } else if (mode === "release") {
    const inGitHubActions = String(env.GITHUB_ACTIONS ?? "").trim().toLowerCase() === "true";
    target = resolveReleaseTarget(env);
    allowAiWorking = env.ALLOW_AI_WORKING_EDITION === "1";
    allowTestFixtures = !inGitHubActions && env.ALLOW_TEST_FIXTURES === "1";
    const candidate = env.RELEASE_GLOSSARY_PATH
      ? path.resolve(repoRoot, env.RELEASE_GLOSSARY_PATH)
      : path.join(repoRoot, "content", "glossary.json");
    if (existsSync(candidate)) {
      if (inGitHubActions && env.ALLOW_TEST_FIXTURES === "1") {
        throw new Error("ALLOW_TEST_FIXTURES=1 is forbidden for glossary release builds during GitHub Actions.");
      }
      glossaryPath = candidate;
      enforceReleaseSafety = true;
    } else if (env.RELEASE_GLOSSARY_PATH) {
      throw new Error(`Configured RELEASE_GLOSSARY_PATH does not exist: ${env.RELEASE_GLOSSARY_PATH}`);
    }
  }

  if (!glossaryPath) {
    return emptyGlossary(mode);
  }

  const raw = JSON.parse(readFileSync(glossaryPath, "utf8"));
  const fileLabel = path.relative(repoRoot, glossaryPath) || path.basename(glossaryPath);
  const check = validateGlossaryPayload(raw, {
    fileLabel,
    enforceReleaseSafety,
    target,
    allowAiWorking,
    requireAiOptIn: mode === "release",
    allowTestFixtures
  });
  if (!check.valid) {
    throw new Error(`Glossary validation failed:\n${check.errors.join("\n")}`);
  }

  const chaptersSet = new Set();
  const entries = raw.entries.map((entry) => {
    const validRefs = (entry.references ?? [])
      .filter((ref) => readableByNum.has(Number(ref.chapter)) && String(ref.anchor ?? "").trim())
      .map((ref) => {
        const ch = readableByNum.get(Number(ref.chapter));
        chaptersSet.add(ch.number);
        return {
          chapter: ch.number,
          lineId: String(ref.lineId ?? `${ch.number}`),
          anchor: String(ref.anchor),
          url: `${ch.urlPath}#${ref.anchor}`
        };
      });

    const entryChapters = [...new Set(
      (entry.chapters ?? [])
        .map(Number)
        .filter((n) => readableByNum.has(n))
        .concat(validRefs.map((r) => r.chapter))
    )].sort((a, b) => a - b);

    for (const c of entryChapters) {
      chaptersSet.add(c);
    }

    return {
      id: String(entry.id),
      sa: String(entry.sa),
      iast: String(entry.iast ?? ""),
      en: String(entry.en),
      hi: String(entry.hi ?? ""),
      note: String(entry.note ?? ""),
      contextualEntry: entry.contextualEntry === true,
      distinctions: Array.isArray(entry.distinctions) ? entry.distinctions.map(String) : [],
      chapters: entryChapters,
      references: validRefs
    };
  });

  const editionTier = resolveGlossaryEditionTier(raw) ?? "human-reviewed";
  return {
    available: entries.length > 0,
    mode,
    status: String(raw.status ?? "draft"),
    editionTier,
    isAiWorking: editionTier === "ai-working",
    testOnly: raw.testOnly === true,
    humanVerified: raw.review?.humanVerified === true || raw.humanVerified === true,
    privateEvidenceRef: raw.ownerAuthorization?.evidenceRef ?? null,
    title: String(raw.title ?? "Philosophical Glossary"),
    disclaimerEn: String(raw.disclaimerEn ?? ""),
    disclaimerHi: String(raw.disclaimerHi ?? ""),
    aiDisclosureSummaryEn: String(raw.aiDisclosure?.summaryEn ?? ""),
    aiDisclosureSummaryHi: String(raw.aiDisclosure?.summaryHi ?? ""),
    entries,
    chaptersRepresented: [...chaptersSet].sort((a, b) => a - b)
  };
}
