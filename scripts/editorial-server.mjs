import http from "node:http";
import {
  createReadStream,
  existsSync,
  readFileSync,
  readdirSync,
  statSync
} from "node:fs";
import path from "node:path";
import { runEditorialBuild } from "./build-editorial.mjs";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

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

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function collectDirectorySignature(dirPath, prefix = "") {
  if (!dirPath || !existsSync(dirPath)) {
    return [];
  }
  const entries = [];
  for (const name of readdirSync(dirPath).sort()) {
    if (name.startsWith(".")) {
      continue;
    }
    const full = path.join(dirPath, name);
    let st;
    try {
      st = statSync(full);
    } catch (_) {
      continue;
    }
    const rel = prefix ? `${prefix}/${name}` : name;
    if (st.isDirectory()) {
      entries.push(...collectDirectorySignature(full, rel));
    } else {
      entries.push(`${rel}:${st.size}:${Math.floor(st.mtimeMs)}`);
    }
  }
  return entries;
}

function computeWatchFingerprint(watchDirs) {
  return watchDirs
    .map((dir) => `${dir}=[${collectDirectorySignature(dir).join(",")}]`)
    .join("|");
}

function resolveServedFile(outputDir, reqPathname) {
  const safePath = path.normalize(reqPathname).replace(/^(\.\.(\/|\\|$))+/, "");
  let candidate = path.join(outputDir, safePath);
  if (existsSync(candidate) && statSync(candidate).isDirectory()) {
    candidate = path.join(candidate, "index.html");
  }
  if (existsSync(candidate) && statSync(candidate).isFile()) {
    return { filePath: candidate, statusCode: 200 };
  }
  const notFound = path.join(outputDir, "404.html");
  if (existsSync(notFound)) {
    return { filePath: notFound, statusCode: 404 };
  }
  return { filePath: null, statusCode: 404 };
}

function injectStaleBanner(html, errorState) {
  const banner =
    `<div class="editorial-stale-alert" role="alert" style="background:#8E2A2A;color:#FFFFFF;padding:0.75rem 1rem;font-family:system-ui,sans-serif;font-size:0.875rem;line-height:1.45;">` +
    `<strong>Editorial rebuild failed (${escapeHtml(errorState.at)}).</strong> ` +
    `The page below is stale output from an earlier build and does not reflect your latest draft edits. ` +
    `Error: <code>${escapeHtml(errorState.message)}</code></div>`;
  if (html.includes("<body")) {
    return html.replace(/(<body[^>]*>)/i, `$1${banner}`);
  }
  return `${banner}${html}`;
}

export async function startEditorialServer({
  repoRoot = process.cwd(),
  host = process.env.EDITORIAL_HOST || "127.0.0.1",
  port = Number(process.env.EDITORIAL_PORT || 8081),
  rawOutput = process.env.ELEVENTY_OUTPUT || "_site-editorial",
  allowedRoot = repoRoot,
  env = process.env,
  pollMs = 250,
  quiet = false
} = {}) {
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `Refusing to bind editorial server to non-loopback host "${host}". Use 127.0.0.1.`
    );
  }
  const bindHost = host === "localhost" ? "127.0.0.1" : host;
  const draftsDir = env.EDITORIAL_CHAPTERS_DIR
    ? path.resolve(repoRoot, env.EDITORIAL_CHAPTERS_DIR)
    : path.join(repoRoot, "drafts", "chapters");
  const canonicalDir = env.RELEASE_CHAPTERS_DIR
    ? path.resolve(repoRoot, env.RELEASE_CHAPTERS_DIR)
    : path.join(repoRoot, "content", "chapters");

  const watchDirs = [
    draftsDir,
    canonicalDir,
    path.join(repoRoot, "content"),
    path.join(repoRoot, "src")
  ];

  let currentOutputDir = null;
  let lastBuildError = null;
  let buildInProgress = false;
  let pendingRebuild = false;
  let rebuildCount = 0;

  const performBuild = () => {
    if (buildInProgress) {
      pendingRebuild = true;
      return;
    }
    buildInProgress = true;
    try {
      const { outputDir } = runEditorialBuild({
        repoRoot,
        rawOutput,
        allowedRoot,
        env,
        quiet
      });
      currentOutputDir = outputDir;
      lastBuildError = null;
      rebuildCount += 1;
      if (!quiet) {
        console.log(`[editorial] Build #${rebuildCount} succeeded.`);
      }
    } catch (error) {
      lastBuildError = {
        message: error.message.split("\n").slice(0, 4).join(" "),
        at: new Date().toISOString()
      };
      if (!quiet) {
        console.error(`[editorial] Build failed (serving stale warning): ${lastBuildError.message}`);
      }
    } finally {
      buildInProgress = false;
      if (pendingRebuild) {
        pendingRebuild = false;
        performBuild();
      }
    }
  };

  performBuild();
  let lastFingerprint = computeWatchFingerprint(watchDirs);

  const pollTimer = setInterval(() => {
    const nextFingerprint = computeWatchFingerprint(watchDirs);
    if (nextFingerprint !== lastFingerprint) {
      lastFingerprint = nextFingerprint;
      performBuild();
    }
  }, pollMs);
  pollTimer.unref?.();

  const server = http.createServer((req, res) => {
    const headers = {
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow"
    };
    if (lastBuildError) {
      headers["X-Editorial-Build-State"] = "stale-error";
    } else {
      headers["X-Editorial-Build-State"] = "fresh";
    }

    if (!currentOutputDir || !existsSync(currentOutputDir)) {
      res.writeHead(503, { ...headers, "Content-Type": "text/plain; charset=utf-8" });
      res.end(
        `Editorial preview unavailable. Latest build failed: ${lastBuildError?.message || "unknown error"}`
      );
      return;
    }

    const reqUrl = new URL(req.url || "/", `http://${bindHost}`);
    const pathname = decodeURIComponent(reqUrl.pathname);
    const { filePath, statusCode } = resolveServedFile(currentOutputDir, pathname);

    if (!filePath) {
      res.writeHead(404, { ...headers, "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const ext = path.extname(filePath);
    const contentType = MIME_TYPES[ext] || "application/octet-stream";

    if (ext === ".html" && lastBuildError) {
      const html = readFileSync(filePath, "utf8");
      res.writeHead(statusCode, { ...headers, "Content-Type": contentType });
      res.end(injectStaleBanner(html, lastBuildError));
      return;
    }

    res.writeHead(statusCode, { ...headers, "Content-Type": contentType });
    createReadStream(filePath).pipe(res);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, bindHost, () => resolve());
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  const actualHost = typeof address === "object" && address ? address.address : bindHost;

  if (!quiet) {
    console.log(
      `[editorial] Private editorial preview listening on http://${actualHost}:${actualPort}/ (loopback only)`
    );
    console.log(`[editorial] Watching drafts in ${draftsDir}`);
  }

  return {
    host: actualHost,
    port: actualPort,
    url: `http://${actualHost}:${actualPort}`,
    getBuildCount: () => rebuildCount,
    getLastError: () => lastBuildError,
    triggerRebuildNow: () => {
      lastFingerprint = computeWatchFingerprint(watchDirs);
      performBuild();
    },
    close: async () => {
      clearInterval(pollTimer);
      await new Promise((resolve) => server.close(() => resolve()));
    }
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startEditorialServer().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
