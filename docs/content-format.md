# Content Format Guide

This guide explains how to draft and approve a chapter or passage without editing Eleventy templates.

## Where files live

- `content/edition.json`: edition title, source witness records, default origin and base path, and correction link configuration.
- `content/chapter-map.json`: ordered list of the ten Vidyāpāda chapters, provisional working titles, page ranges, and search aliases.
- `content/terms.json`: curated search alias groups across Romanized spellings, IAST, and Devanagari.
- `content/ui.en.json`: all English interface strings.
- `drafts/chapters/NN.json`: private local work-in-progress directory (gitignored, read by `npm run dev:editorial` and `npm run build:editorial`). Keep unreviewed transcriptions here so unpublished material never enters public Git history.
- `content/chapters/NN.json`: canonical approved snapshots (empty until approved content is ready for release). Filenames must use two digits matching the chapter number (for example `09.json`).

## Drafting and approving a chapter

1. Create `drafts/chapters/09.json` using the draft template below. Run `npm run dev:editorial` to proofread at `http://localhost:8081/` without affecting release output.
2. Add verses in reading order inside `verses`. Standard verses use exact `id` format `"9.2"`, variant verses use `"9.2-alt"` (requiring `editorialNote`), and unnumbered prose uses `"9.p1"` (`kind: "prose"`). Each verse has a stable HTML `anchor` (`"v2"`, never reusing reserved UI IDs).
3. Each line ID must match its exact parent verse: `"9.2a"` / `"9.2b"` under `"9.2"` (letter suffix only), `"9.2-alt.a"` under `"9.2-alt"`, and `"9.p1.1"` or `"9.p1a"` under prose `"9.p1"`. Lines such as `"9.10a"` cannot be placed under `"9.1"`.
4. For an explicitly reviewed omission in a published chapter where `sa` is `null`, attach `"omission": { "reason": "...", "reviewedBy": "...", "reviewedAt": "YYYY-MM-DD" }`.
5. Attach translations and reading notes inside `passages` pointing `from` and `to` at line IDs. Long passages may declare `sections` (`id`, `from`, `to`, optional `paragraphIndex`) providing ordered, non-overlapping, gap-free coverage of the parent passage in 1-to-1 correspondence with translation paragraphs (or explicit `sectionIds` on a translation). Every non-empty layer requires `contributor` and `provenance`; approved layers also require `reviewedBy`, ISO `reviewedAt`, and `approvalSha256` binding the layer text, contributor, passage range, ordered subsection mapping, and speaker.
6. IAST approval can be chapter-wide (`iastApproval` with `iastSha256`) or per-line (`line.iastReview` with `contributor`, `provenance`, `reviewedBy`, `reviewedAt`, and `iastSha256`). An explicit line restriction (`state: "draft"` or `rightsCleared: false`) always overrides chapter-wide IAST approval.
7. Run `node scripts/seal-chapter.mjs content/chapters/09.json` to print `sourceSha256` (covering source lines, passage ranges, ordered subsections, speakers, and verified or AI-reviewed heading or colophon metadata), `iastSha256`, per-line IAST hashes, per-layer `approvalSha256` values, and (for `editionTier: "ai-working"`) `ownerAuthorizationSha256`. To apply those checksums to a separate already-authorized candidate without altering any rights, clearance, or review flags, run `node scripts/seal-chapter.mjs <input.json> --apply --out content/chapters/09.json --target github-pages`.
8. Audit a local candidate against target rules and completeness with `node scripts/check-ai-candidate.mjs --target github-pages drafts/chapters/09.json`, audit the public repository payload before staging with `npm run check:pre-push`, and run a one-command non-mutating release dry run with `npm run dry-run:release`.

## Minimal draft template (draft by default)

```json
{
  "chapter": 9,
  "slug": "9",
  "status": "draft",
  "coverage": "partial",
  "sourceId": "pauskara-vidya-local-v2",
  "review": {
    "state": "unreviewed",
    "rightsCleared": false,
    "reviewedBy": null,
    "reviewedAt": null,
    "sourceSha256": null
  },
  "iastApproval": {
    "state": "draft",
    "rightsCleared": false,
    "method": "manual",
    "contributor": null,
    "provenance": null,
    "reviewedBy": null,
    "reviewedAt": null,
    "iastSha256": null
  },
  "originalHeading": {
    "sa": null,
    "iast": null,
    "verified": false
  },
  "summary": "",
  "editorialGaps": [],
  "verses": [
    {
      "id": "9.2",
      "anchor": "v2",
      "displayNumber": "9.2",
      "kind": "verse",
      "lines": [
        { "id": "9.2a", "sa": null, "iast": null, "pages": [228] },
        { "id": "9.2b", "sa": null, "iast": null, "pages": [228] }
      ]
    }
  ],
  "passages": [
    {
      "id": "9-p-2",
      "from": "9.2a",
      "to": "9.2b",
      "speaker": "sages",
      "translations": [],
      "notes": []
    }
  ]
}
```
