import path from "node:path";
import { loadSiteData } from "../../scripts/lib/content-loader.mjs";
import { buildSearchIndexPayload } from "../../scripts/lib/search-index.mjs";

export default function () {
  const repoRoot = path.resolve(process.cwd());
  const siteData = loadSiteData({ repoRoot, env: process.env });
  const searchIndex = buildSearchIndexPayload(siteData);
  return {
    ...siteData,
    searchIndex
  };
}
