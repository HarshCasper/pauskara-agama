# Independent Review Checklist

Use this checklist before starting full transcription, translation, or public deployment.

## Architecture and safety

- [ ] `npm run build` stops cleanly when `content/chapters/` has no approved chapters.
- [ ] `npm run verify` passes at both `/` and `/pauskara-agama/` with zero leaked preview or draft strings.
- [ ] Preview builds show an unmistakable banner and `<meta name="robots" content="noindex, nofollow">`.
- [ ] GitHub Pages release workflow runs only on manual trigger and builds release mode only.

## Reading and typography

- [ ] Desktop (1280, 1440) and mobile (320, 390, 768) layouts render without horizontal overflow.
- [ ] Paired Devanagari and Arabic numerals (`९.२ · 9.2`) appear cleanly and read as one label.
- [ ] Direct link `/vidyapada/9/#v2` and split-verse link `/vidyapada/9/#v3` highlight the target passage with scripts on and with scripts disabled.
- [ ] Devanagari conjuncts and vowel marks render cleanly in Noto Serif Devanagari and local fallbacks.
- [ ] Display settings separate Script (IAST) from Translation language, hide unavailable controls, and preserve Sanskrit when a translation is missing on one passage.
- [ ] Light, Dark, System, and Print views maintain contrast and readability.

## Search and navigation

- [ ] Reference queries (`9.2`, `९.२`, `09:02`), diacritic-folded queries (`pramana`, `pramāṇa`), Devanagari queries (`प्रमाण`), and aliases (`Poshkara`) return ranked results with clear match reasons.
- [ ] `माया` remains distinct from `मय`.
- [ ] Invalid references report available ranges without jumping silently to a neighbour.
- [ ] Browser Back restores prior scroll/hash position and prior search query.

## Remaining editorial and rights decisions before publication

- [ ] Confirm witness provenance and page correspondence against `pauskara-agama-vidya-pada_v2.pdf` and publisher download.
- [ ] Confirm copyright and license clearance for Sanskrit edition, English translation, and Hindi translation.
- [ ] Configure `edition.corrections.issueUrlBase` if an issue tracker destination is desired.
- [ ] Choose final production origin and base path before first manual release.
