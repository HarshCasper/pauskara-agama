import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

function emptyGlossary(mode) {
  return {
    available: false,
    mode,
    status: "empty",
    testOnly: false,
    humanVerified: false,
    title: "Philosophical Glossary",
    disclaimerEn: "",
    disclaimerHi: "",
    entries: [],
    chaptersRepresented: []
  };
}

export function validateGlossaryPayload(payload, { fileLabel = "glossary.json", enforceReleaseSafety = false } = {}) {
  const errors = [];
  if (!payload || typeof payload !== "object") {
    return { valid: false, errors: [`${fileLabel}: glossary payload must be an object.`] };
  }
  if (!Array.isArray(payload.entries)) {
    return { valid: false, errors: [`${fileLabel}: glossary must provide an "entries" array.`] };
  }
  if (enforceReleaseSafety) {
    if (payload.testOnly === true) {
      errors.push(`${fileLabel}: testOnly glossary is forbidden in public release builds.`);
    }
    if (payload.status === "draft") {
      errors.push(`${fileLabel}: draft glossary cannot be placed in public release builds.`);
    }
    if (payload.rightsCleared !== true) {
      errors.push(`${fileLabel}: public glossary requires rightsCleared=true.`);
    }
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
    const candidate = env.RELEASE_GLOSSARY_PATH
      ? path.resolve(repoRoot, env.RELEASE_GLOSSARY_PATH)
      : path.join(repoRoot, "content", "glossary.json");
    if (existsSync(candidate)) {
      glossaryPath = candidate;
      enforceReleaseSafety = env.ALLOW_TEST_FIXTURES !== "1";
    }
  }

  if (!glossaryPath) {
    return emptyGlossary(mode);
  }

  const raw = JSON.parse(readFileSync(glossaryPath, "utf8"));
  const fileLabel = path.relative(repoRoot, glossaryPath) || path.basename(glossaryPath);
  const check = validateGlossaryPayload(raw, { fileLabel, enforceReleaseSafety });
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
      distinctions: Array.isArray(entry.distinctions) ? entry.distinctions.map(String) : [],
      chapters: entryChapters,
      references: validRefs
    };
  });

  return {
    available: entries.length > 0,
    mode,
    status: String(raw.status ?? "draft"),
    testOnly: raw.testOnly === true,
    humanVerified: raw.humanVerified === true,
    title: String(raw.title ?? "Philosophical Glossary"),
    disclaimerEn: String(raw.disclaimerEn ?? ""),
    disclaimerHi: String(raw.disclaimerHi ?? ""),
    entries,
    chaptersRepresented: [...chaptersSet].sort((a, b) => a - b)
  };
}
