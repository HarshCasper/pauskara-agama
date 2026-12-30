import { readFileSync } from "node:fs";
import path from "node:path";

export function normalizeOrigin(rawOrigin) {
  return String(rawOrigin || "https://harshcasper.github.io").replace(/\/+$/, "");
}

export function normalizePathPrefix(rawPrefix) {
  const cleaned = String(rawPrefix || "/").trim();
  if (!cleaned || cleaned === "/") {
    return "/";
  }
  const withLead = cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
  return withLead.endsWith("/") ? withLead : `${withLead}/`;
}

export function readEditionDefaults(repoRoot) {
  const editionPath = path.join(repoRoot, "content", "edition.json");
  const edition = JSON.parse(readFileSync(editionPath, "utf8"));
  return {
    origin: normalizeOrigin(edition.defaultOrigin),
    pathPrefix: normalizePathPrefix(edition.defaultPathPrefix)
  };
}

export function resolveSiteConfig(repoRoot, env = process.env) {
  const defaults = readEditionDefaults(repoRoot);
  return {
    origin: normalizeOrigin(env.SITE_ORIGIN || defaults.origin),
    pathPrefix: normalizePathPrefix(env.SITE_PATH_PREFIX || defaults.pathPrefix)
  };
}
