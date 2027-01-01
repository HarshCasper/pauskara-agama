# Pauṣkara Āgama: Digital Reader

A lightweight, searchable static digital reader for the Vidyāpāda ("knowledge section") of the Pauṣkara Āgama, a classical Śaiva Siddhānta Sanskrit scripture.

## Project status

The reader software, build safeguards, and automated test suite are available in this repository. The first textual edition is still undergoing editorial review and publication-rights preparation, so `content/chapters/` is intentionally empty and no public reading website is live yet.

All chapter JSON files under `fixtures/` are synthetic (`"testOnly": true`) and exist strictly for local preview, layout testing, and automated tests. Do not treat fixture text as scripture or as an authoritative translation.

## Purpose and scope

This project aims to make classical Sanskrit literature readable on the web without heavy frameworks, trackers, or visual clutter.

- **Textual focus**: The ten chapters (*paṭalas*) of the Pauṣkara Āgama Vidyāpāda, structured as a dialogue between Śiva and the sages on self, time, matter, and the means of knowledge (*pramāṇa*).
- **Planned multilingual reading**: Diplomatic Devanagari Sanskrit alongside optional English, Hindi, or side-by-side bilingual translations, reading notes, and optional approved IAST transliteration.
- **Static architecture**: Built with Eleventy, Nunjucks templates, plain CSS, and small native JavaScript modules. Pages work without JavaScript for core reading and verse links.
- **Direct verse and line links**: Stable anchors address chapters, individual verses, split verses, and exact lines (for example `#v3b`), with copyable permalinks, copyable citations, a reading progress indicator, keyboard shortcuts (`[`/`]` between chapters, `g` to jump, `/` to search), and a verse jump panel.
- **Client-side search**: Indexes Devanagari Sanskrit, Latin transliteration, English, Hindi, and curated alias terms (`content/terms.json`), supports per-chapter filter chips synchronized with the URL, routes long-passage hits to exact subsection anchors, and reveals hidden language layers when needed.
- **Philosophical glossary (`/glossary/`)**: Searchable Sanskrit, IAST, English, and Hindi term guide with chapter filter chips and direct verse links. Loads synthetic fixtures in preview mode, private working glossaries in local editorial mode, and strictly rights-cleared glossaries in release builds (`content/glossary.json` stays absent until rights clearance).
- **Typography and themes**: Self-hosted `Noto Serif Devanagari` with responsive sizing, adjustable reading text scale, light and dark themes, and clean print styles.
- **Accessibility**: Tested against WCAG 2.2 AA with Playwright and `axe-core`, including keyboard navigation, skip links, screen-reader layer states, reduced-motion support, and 320 px mobile reflow.

## Source provenance, editorial policy, and AI-assisted working editions

This reader separates software from textual rights and enforces cryptographic integrity checks before publication:

- **Witness citations**: Every Sanskrit line records its witness identifier (`content/edition.json`) and one-based source page numbers. Original witness PDFs, page scans, and third-party translations are never committed to this repository.
- **Human-reviewed release (default)**: Production builds (`npm run build`) default strictly to human-reviewed, rights-cleared chapters (`editionTier: "human-reviewed"`, `review.state: "approved"`). If no eligible chapter exists in `content/chapters/`, release builds abort safely and never fall back to drafts, fixtures, or prior outputs.
- **Optional AI-assisted working edition (`editionTier: "ai-working"`)**: Supported only through an explicit opt-in (`ALLOW_AI_WORKING_EDITION=1` locally, or the default-off `allow_ai_working_edition` boolean in the manual release workflow). Opt-in never grants rights clearance. Eligible chapters require documented source and provider clearances, explicit `humanVerified: false`, named owner authorization (`YYYY-MM-DD`), an opaque private-archive reference, matching cryptographic hashes, destination-scope enforcement (`website-and-public-repo` for GitHub Pages), and prominent English and Hindi disclosures across the home page, chapter pages, direct verse visits, About, Sources, search results, print views, and structured metadata.

See [Reader and editorial workflows](docs/reader-and-editorial-workflow.md), [Editorial rules](docs/editorial-rules.md), [Content format guide](docs/content-format.md), and [Review checklist](docs/review-checklist.md) for the complete technical specification.

## Requirements

- Node.js 24 (see `.nvmrc`; supported range `>=22 <25`)
- npm 10 or newer

## Local development

Install locked dependencies and start the local demonstration preview (uses synthetic fixtures only):

```bash
npm ci
npm run dev
```

Open `http://localhost:8080/` to inspect the synthetic preview chapters (chapters 9 and 10).

For private local proofreading of unpublished drafts placed in the gitignored `drafts/chapters/` directory:

```bash
npm run dev:editorial
```

Open `http://127.0.0.1:8081/`. The editorial server binds strictly to loopback (`127.0.0.1`), sends `noindex, nofollow`, omits `sitemap.xml`, watches draft changes and deletions, and never enters public release builds.

## Commands

| Command | Purpose |
| --- | --- |
| `npm ci` | Clean install from `package-lock.json` |
| `npm run dev` | Local synthetic preview server on port 8080 (`BUILD_MODE=preview`) |
| `npm run dev:editorial` | Loopback-only (`127.0.0.1:8081`) private proofreading server for `drafts/chapters/` |
| `npm run build:preview` | Static synthetic preview build into `_site-preview/` |
| `npm run build:editorial` | One-shot private editorial build into `_site-editorial/` |
| `npm run build:stress` | Static stress fixture build into `_site-stress/` (170-entry chapter 4) |
| `npm run build` | Verified canonical release build into `_site/` (fails closed when no eligible chapters exist) |
| `npm run dry-run:release` | One-command non-mutating release check without writing `_site/` |
| `npm run check:pre-push` | Audit `content/chapters/` and repository root against GitHub destination and completeness rules |
| `npm run check:ai-candidate -- <file>` | Offline audit of a candidate chapter JSON without modifying files |
| `npm run seal -- <file>` | Print SHA-256 checksums (`--apply --out <dest>` writes checksums onto an already-authorized copy) |
| `npm run validate` | Validate `content/chapter-map.json`, canonical chapters, drafts, and fixtures |
| `npm run test:unit` | Run Node unit tests for normalization, validation, release guards, sealing, and search |
| `npm run verify` | Run hermetic build, output, link, escaping, base-path, and bundle-budget checks |
| `npm run test:browser` | Run Playwright Chromium and `axe-core` WCAG 2.2 AA tests |
| `npm test` | Run `validate`, `test:unit`, `verify`, and `test:browser` |
| `npm run perf` | Report raw and gzipped asset sizes and warm search latency |

Install Playwright Chromium once after `npm ci` before running browser tests:

```bash
npx playwright install chromium
```

Configure site origin and base path via environment variables (defaults come from `content/edition.json`):

```bash
SITE_ORIGIN=https://example.org SITE_PATH_PREFIX=/pauskara-agama/ npm run build:preview
```

## Contributing and reporting corrections

Software improvements, accessibility reports, and editorial corrections are welcome via GitHub Issues. When reporting a textual or typography issue on a future published edition, include:

- Chapter and verse or line citation (for example `9.13a`)
- Witness source identifier and PDF page number
- Language layer (Sanskrit, English, Hindi, or reading note)
- Summary of the suggested correction

Do not open pull requests containing unverified transcriptions, unpublished drafts, source PDFs, or third-party translations without documented rights clearance.

## Licensing and content rights

- **Software**: Code, templates, stylesheets, build scripts, and tests are licensed under the MIT License (`LICENSE-CODE`).
- **Bundled font**: `Noto Serif Devanagari` is licensed under the SIL Open Font License 1.1 (`src/assets/fonts/OFL-Noto-Serif-Devanagari.txt`).
- **Future scriptural and translated content**: The MIT code license applies strictly to software and does not grant rights over manuscript text, translations, or external witness editions. Any future published edition carries its own documented provenance, clearance, and editorial status.
