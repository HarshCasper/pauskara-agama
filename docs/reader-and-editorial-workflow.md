# Multilingual Reader and Editorial Workflows

This guide describes the multi-chapter architecture, reading modes, search behavior, private proofreading workflow, and release safeguards of the Pauṣkara Āgama Vidyāpāda digital reader. All examples below use synthetic placeholder identifiers only.

## Multi-chapter layout and navigation

The reader supports all ten chapters (*paṭalas*) defined in `content/chapter-map.json`, rendered in numeric order under `/vidyapada/<chapter>/`.

- **Table of contents**: Lists all ten chapters with provisional working titles, verse counts, availability badges, and direct links for loaded chapters.
- **Sequential navigation**: Each chapter page provides previous and next chapter links across available chapters, a subtle top reading progress bar, keyboard shortcuts (`[` and `]` for previous and next chapter, `g` to open the verse jump panel, `/` to open search), and a verse jump control supporting numeric and exact-line lookups (for example `9.2`, `९.२`, or `9.3b`).
- **Stable anchors and citations**: Every verse group and physical Sanskrit line exposes a deterministic HTML anchor (for example `#v2` and `#v3b`) with both Copy link and Copy citation controls and safe fallback when JavaScript is disabled.

## Supported language and script layers

Each chapter separates scriptural text from interpretive layers so every layer can be reviewed and toggled independently:

1. **Sanskrit (Devanagari)**: Always remains visible as the primary textual anchor, styled with self-hosted `Noto Serif Devanagari`.
2. **IAST transliteration (optional)**: Displayed only when explicitly approved at the chapter or line level in release builds, or previewed with draft badges in local editorial mode.
3. **English and Hindi translations**: Readers can switch between English, Hindi, side-by-side bilingual display, or Sanskrit-only reading without losing their scroll position.
4. **Reading notes**: Contextual notes attach to passages or verse ranges and respect the active language mode.

Display settings (language, script toggle, text scale, and light, dark, or system theme) are saved locally in `localStorage` with zero external analytics or third-party requests.

## Search across chapters

Client-side search reads a static build-time `search-index.json` generated exclusively from the active build's chapters:

- **Reference queries**: Accepts ASCII or Devanagari digits (`9.2`, `९.२`, `09:02`, `9.3b`) and routes directly to exact verses or lines without jumping silently to neighbors when a reference is unavailable.
- **Multilingual text**: Indexes Devanagari Sanskrit (preserving vowel marks so `माया` stays distinct from `मय`), diacritic-folded Latin terms, English, Hindi, and curated alias tables in `content/terms.json`.
- **Subsection routing**: Long passages declaring ordered `sections` route search hits directly to the matching subsection anchor and reveal the matching language layer automatically.
- **Chapter filtering**: When multiple chapters are loaded, chapter filter chips narrow results without re-downloading the index and synchronize cleanly with URL query parameters (`?q=...&ch=...`).

## Philosophical glossary

When a glossary payload is available for the active build mode, `/glossary/` renders a searchable Sanskrit, IAST, English, and Hindi terminology index with chapter filter chips, contextual distinctions, and direct verse links:

- **Preview mode**: Loads the synthetic fixture `fixtures/preview/glossary.json` (`testOnly: true`).
- **Private editorial mode**: Loads the gitignored `drafts/glossary.json` when present.
- **Public release mode**: Loads `content/glossary.json` only when explicitly present, non-draft, non-testOnly, and marked `rightsCleared: true`. Public builds keep `content/glossary.json` absent until rights clearance is documented.

## Accessibility and responsive behavior

Templates and styles are tested against WCAG 2.2 AA with Playwright and `axe-core`:

- Keyboard-accessible navigation, skip links, focus management, and reduced-motion support.
- Reflow verification from 320 px mobile screens up to 1440 px desktop layouts without horizontal overflow or Devanagari clipping.
- Clean print stylesheets that hide interactive controls and render readable static editions.

## Private editorial workflow

Unpublished working drafts stay strictly outside public version control inside the gitignored `drafts/chapters/NN.json` directory:

1. Validate draft JSON files locally with `npm run validate`.
2. Start the private proofreading server with `npm run dev:editorial` (binds strictly to `127.0.0.1:8081`).
3. The editorial server watches draft creations, edits, atomic replacements, and deletions, rebuilds cleanly into `_site-editorial/`, displays a stale-build alert if a rebuild fails, sends `X-Robots-Tag: noindex, nofollow`, and omits `sitemap.xml`.
4. To perform a one-shot local build without starting the server, run `npm run build:editorial`.

Never copy unreviewed or uncleared drafts into `content/chapters/`.

## Development setup and verification

Use Node.js 24 (`.nvmrc`, supported range `>=22 <25`):

```bash
npm ci
npx playwright install chromium
npm run check:pre-push
npm run validate
npm run test:unit
npm run verify
npm run test:browser
```

To inspect the synthetic multi-chapter demonstration build locally, run `npm run dev` and open `http://localhost:8080/`. All bundled fixtures under `fixtures/` carry `"testOnly": true` and are rejected by production release builds.

## Publication safeguards

- **Default release (`npm run build`)**: Publishes only human-reviewed, rights-cleared chapters in `content/chapters/`. Aborts safely with zero `_site/` output when no eligible chapters exist.
- **Pre-push payload audit (`npm run check:pre-push`)**: Verifies that `content/chapters/` matches GitHub destination-scope rules and catches stray generated directories before commits or pushes.
- **AI-assisted working tier (opt-in only)**: Requires explicit opt-in (`ALLOW_AI_WORKING_EDITION=1`), documented source and provider clearances, explicit `humanVerified: false`, named owner authorization, matching cryptographic hashes (`npm run seal`), and prominent bilingual disclosures. See [Editorial rules](editorial-rules.md) for the complete policy.
