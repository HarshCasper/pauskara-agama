import http from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import { spawnEleventy } from "./lib/run-eleventy.mjs";

const repoRoot = process.cwd();
const previewDir = path.join(repoRoot, "_site-preview");
const subpathDir = path.join(repoRoot, "_site-verify/test-subpath");
const stressDir = path.join(repoRoot, "_site-stress");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml"
};

function buildIfNeeded(outputDir, env) {
  const res = spawnEleventy([`--output=${outputDir}`], {
    repoRoot,
    env: { ...process.env, ...env },
    stdio: "inherit"
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

buildIfNeeded(previewDir, {
  BUILD_MODE: "preview",
  SITE_ORIGIN: "http://127.0.0.1:4173",
  SITE_PATH_PREFIX: "/"
});

buildIfNeeded(subpathDir, {
  BUILD_MODE: "preview",
  SITE_ORIGIN: "http://127.0.0.1:4173",
  SITE_PATH_PREFIX: "/pauskara-agama/"
});

buildIfNeeded(stressDir, {
  BUILD_MODE: "stress",
  SITE_ORIGIN: "http://127.0.0.1:4173",
  SITE_PATH_PREFIX: "/stress/"
});

function resolveDiskFile(rootDir, relUrlPath) {
  const safePath = path.normalize(relUrlPath).replace(/^(\.\.(\/|\\|$))+/, "");
  let candidate = path.join(rootDir, safePath);
  if (existsSync(candidate) && statSync(candidate).isDirectory()) {
    candidate = path.join(candidate, "index.html");
  }
  if (existsSync(candidate) && statSync(candidate).isFile()) {
    return { filePath: candidate, statusCode: 200 };
  }
  return { filePath: path.join(rootDir, "404.html"), statusCode: 404 };
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || "/", "http://127.0.0.1:4173");
  const pathname = decodeURIComponent(reqUrl.pathname);

  let rootDir = previewDir;
  let relPath = pathname;

  if (pathname === "/pauskara-agama" || pathname.startsWith("/pauskara-agama/")) {
    rootDir = subpathDir;
    relPath = pathname.slice("/pauskara-agama".length) || "/";
  } else if (pathname === "/stress" || pathname.startsWith("/stress/")) {
    rootDir = stressDir;
    relPath = pathname.slice("/stress".length) || "/";
  }

  const { filePath, statusCode } = resolveDiskFile(rootDir, relPath);
  const ext = path.extname(filePath);
  res.writeHead(statusCode, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
  createReadStream(filePath).pipe(res);
});

server.listen(4173, "127.0.0.1", () => {
  console.log("Test server listening on http://127.0.0.1:4173 (root, /pauskara-agama/, /stress/)");
});
