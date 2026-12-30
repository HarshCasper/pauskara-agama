# Pauṣkara Āgama · Vidyāpāda

A lightweight static digital reader for the Pauṣkara Āgama's Vidyāpāda built with Eleventy, Nunjucks templates, plain CSS, and small native JavaScript modules.

## Requirements

- Node.js 24 (see `.nvmrc`; supported range `>=22 <25`)
- npm 10+

## Quick start (local preview)

```bash
npm ci
npm run dev
```

Open `http://localhost:8080/` to review the local demonstration preview (chapters 9 and 10).

## Private editorial proofreading

Place work-in-progress chapter JSON files in the gitignored `drafts/chapters/` directory (for example `drafts/chapters/09.json`) and run:

```bash
npm run dev:editorial
```

Open `http://127.0.0.1:8081/`. The editorial server binds explicitly to loopback (`127.0.0.1` only), watches `drafts/chapters/` for creations, edits, atomic replacements, and deletions, rebuilds cleanly into `_site-editorial/`, displays a stale-build alert if a rebuild fails, sets `noindex`, and never writes a sitemap or enters the GitHub Pages release workflow.

## Commands

| Command | Purpose |
| --- | --- |
| `npm ci` | Clean install from `package-lock.json` |
| `npm run dev` | Local preview server on port 8080 (`BUILD_MODE=preview`) |
| `npm run dev:editorial` | Loopback-only (`127.0.0.1:8081`) private editorial server watching `drafts/chapters/` |
| `npm run build:preview` | Static demonstration preview build into `_site-preview/` |
| `npm run build:editorial` | Clean staged private editorial build into `_site-editorial/` (removes deleted drafts) |
| `npm run build:stress` | Static development stress build into `_site-stress/` (170-entry chapter 4) |
| `npm run build` | Production release build into `_site/` (stages, verifies HTML/search/sitemap against approved manifest, then promotes atomically; aborts safely if no approved chapters exist) |
| `npm run seal -- <file>` | Print `sourceSha256`, `iastSha256`, per-line IAST hashes, and passage layer `approvalSha256` hashes |
| `npm run validate` | Validate `content/chapter-map.json`, canonical chapters, local drafts, and fixtures |
| `npm run verify` | Run hermetic checks across empty, draft-only, single-approved, and multi-approved chapter sets plus root and `/pauskara-agama/` subpath builds |
| `npm run test:unit` | Run Node unit tests for text normalization, validation, safety guards, render stream, and search |
| `npm run test:browser` | Run Playwright browser and axe-core WCAG 2.2 AA tests |
| `npm test` | Run validate, unit tests, output verification, and browser tests |
| `npm run perf` | Report raw and gzipped bundle sizes and warm search query latency |

## Browser test setup

Install Playwright browser binaries once after `npm ci`:

```bash
npx playwright install chromium
```

To run Chromium and Firefox suites:

```bash
npx playwright install chromium firefox
PLAYWRIGHT_ALL_BROWSERS=1 npx playwright test --project=chromium --project=firefox
```

## Base path configuration

Configure origin and base path independently via environment variables (defaults are read from `content/edition.json`):

```bash
SITE_ORIGIN=https://example.org SITE_PATH_PREFIX=/pauskara-agama/ npm run build:preview
```

## Documentation

- [Editorial rules](docs/editorial-rules.md)
- [Content format guide](docs/content-format.md)
- [Independent review checklist](docs/review-checklist.md)

## Licensing

Code, templates, stylesheets, scripts, and tests are MIT licensed (`LICENSE-CODE`). Bundled `Noto Serif Devanagari` is licensed under SIL OFL 1.1 (`src/assets/fonts/OFL-Noto-Serif-Devanagari.txt`). Scriptural editions and translations carry separate provenance and permissions.
