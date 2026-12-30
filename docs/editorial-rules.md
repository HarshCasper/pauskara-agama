# Editorial Rules

This document sets the editorial gates for drafting, proofreading, and publishing text in the Pauṣkara Āgama Vidyāpāda reader.

## Core principles

1. Separate base Sanskrit text, IAST transliteration, translations, and reading notes in both data and approval records.
2. Keep work-in-progress transcriptions inside the gitignored `drafts/chapters/` directory so unpublished material never enters public Git history.
3. Never invent Sanskrit lines, copy unverified OCR, or copy third-party translations without explicit rights clearance.
4. Keep preview, stress, and release-test fixtures tagged with `"testOnly": true`; production release builds reject any `testOnly` record.
5. Record every line against a known witness ID from `content/edition.json` and verify one-based source page numbers against the witness page count and provisional chapter map.

## Private editorial proofreading

Run `npm run dev:editorial` (loopback `127.0.0.1:8081` only) or `npm run build:editorial` to inspect draft chapters locally in `_site-editorial/` with a prominent draft banner, `noindex`, no `sitemap.xml`, stale-build error warning if a rebuild fails, and inline badges for draft lines (including unmarked lines in draft chapters), unapproved IAST, and draft or stale layers.

## Publication gates

A chapter in `content/chapters/NN.json` enters a public release build (`npm run build`) only when:

- Filename matches the zero-padded chapter number (`09.json`) with no duplicate files for the same chapter.
- `status` is `"published"`, `testOnly` is absent or `false`, `review.state` is `"approved"`, and `review.rightsCleared` is `true`.
- `review.reviewedBy` and ISO date `review.reviewedAt` (`YYYY-MM-DD`) are recorded.
- `review.sourceSha256` matches the current canonical hash of the chapter's source lines, passage ranges, speaker assignments, ordered passage subsections, and verified heading or colophon metadata (`npm run seal -- content/chapters/09.json`). Editing a reviewed Sanskrit line, speaker, passage boundary, subsection mapping, or verified heading or colophon invalidates approval until re-reviewed.
- Passages declaring `sections` must use valid, unique subsection identifiers with ordered, non-overlapping, gap-free coverage from the parent passage's first line to its last line, and auditable 1-to-1 paragraph-to-subsection mapping across every non-empty translation.
- Every ordinary line contains nonblank Sanskrit without placeholder text, or an explicitly reviewed `omission` record (`reason`, `reviewedBy`, `reviewedAt`).
- Verse IDs belong strictly to the chapter, line IDs parse to their exact parent verse (preventing `9.10a` under `9.1`), HTML anchors avoid reserved UI IDs, and variant `displayNumber` entries include an `editorialNote`.
- `coverage` is `"partial"` or `"complete"`. Complete chapters also require `review.boundaryReview` (`startConfirmed`, `endConfirmed`, `reviewedBy`, `reviewedAt`) and zero undocumented numbering gaps.
- IAST lines render and index in release builds only when approved and rights-cleared via chapter-wide `iastApproval` (matching `iastSha256`) or complete per-line `iastReview` (including `contributor`, `provenance`, `reviewedBy`, ISO `reviewedAt`, and `iastSha256`). An explicit line-level restriction (`state: "draft"` or `rightsCleared: false`) always wins over chapter-wide approval.
- Every non-empty translation and reading note records `contributor` and `provenance` (never `testOnly` or test provenance in production). Approved layers record `reviewedBy`, `reviewedAt`, and `approvalSha256`; editing a translation leaves separately approved Sanskrit publishable while withholding the edited translation until re-reviewed.

## Optional AI-assisted working edition tier (`editionTier: "ai-working"`)

The default release path publishes **human-reviewed** chapters only (`review.state: "approved"`). An explicitly separated `ai-working` tier is supported only when ALL of the following hold:

- Explicit opt-in is passed (`ALLOW_AI_WORKING_EDITION=1` locally, or `allow_ai_working_edition: true` in the manual GitHub Actions workflow). Opt-in alone never grants clearance and never falls back to drafts, previews, fixtures, or prior outputs.
- `RELEASE_TARGET` enforces the publication destination independent of `SITE_ORIGIN` and `SITE_PATH_PREFIX`. GitHub Pages and public Git payloads default to `RELEASE_TARGET=github-pages` (hard-coded in `.github/workflows/release.yml` and enforced whenever `GITHUB_ACTIONS=true`), which requires `distributionScope: "website-and-public-repo"`. Website-only static builds require an explicit local `RELEASE_TARGET=website-only` outside GitHub Actions while keeping the chapter JSON out of public Git.
- `editionTier` is `"ai-working"`, `review.state` is `"ai_reviewed_owner_authorized"`, `review.humanVerified` is explicitly `false`, and `review.rightsCleared` is `true`. Human `"approved"` and AI `"ai_reviewed"` states remain strictly distinct in both directions.
- `aiDisclosure` provides `disclosed: true`, `summaryEn`, and `summaryHi`, rendered prominently on home, chapter, direct verse visits, About, Sources, search results, print, and structured metadata.
- `ownerAuthorization` records `authorizedBy`, ISO date `authorizedAt` (`YYYY-MM-DD`), `distributionScope` (`"website-only"`, `"website-and-public-repo"`, or `"custom-verified-host"`), a short opaque `evidenceRef` (6-64 chars, letters/digits/`._:-`, no whitespace, paths, URLs, emails, credentials, or correspondence), independent `sourceRightsCleared: true`, independent `providerTermsCleared: true`, `aiDisclosureConfirmed: true`, and `authorizationSha256` binding the entire chapter, passage structure, subsections, layers, notes, tier, and distribution scope.
- Chapter 9 bilingual AI-working publication shares one completeness gate across `check-ai-candidate.mjs`, `check-public-repo.mjs`, and opt-in release: `coverage: "complete"`, exact 89 verse groups (`9.1`..`9.89`), 177 Sanskrit lines (`9.1a`..`9.89a`), 16 passages (`9-p01`..`9-p16`), 29 translation units, 16 eligible English and 16 eligible Hindi translations, 16 eligible English and 16 eligible Hindi notes, both `originalHeading` and `colophon` with `aiReviewed: true`, and zero draft, withheld, or uncleared layers. Other chapters retain partial-edition support.
- Run `npm run check:ai-candidate -- drafts/chapters/09.json` to audit readiness offline, `npm run check:pre-push` before staging, `node scripts/seal-chapter.mjs <input.json> --apply --out <dest.json>` to apply checksums onto an already-authorized candidate, and `npm run dry-run:release` for a one-command verification without touching `_site/`.

## Corrections

Record verified corrections in `content/corrections.json` with date, citation, source witness ID, page number, and summary of the fix.
