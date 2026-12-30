import { normalizeSearchKey } from "../../src/assets/js/text-utils.js";

function buildAliasGroups(termsData) {
  return (termsData.groups ?? []).map((group) => ({
    id: group.id,
    canonical: group.canonical,
    terms: group.terms,
    keys: [...new Set(group.terms.map((term) => normalizeSearchKey(term)).filter(Boolean))]
  }));
}

function buildCompactField(layerLabel, layerKey, lang, display, isHeading = false) {
  if (!display || !String(display).trim()) {
    return null;
  }
  return {
    l: layerLabel,
    lk: layerKey,
    g: lang,
    d: String(display).trim(),
    h: isHeading ? 1 : 0
  };
}

export function buildSearchIndexPayload(siteData) {
  const chapters = siteData.allChapters.map((ch) => ({
    number: ch.number,
    slug: ch.slug,
    title: ch.workingTitle,
    subtitle: ch.aliases?.[0] ?? "",
    summary: ch.metaDescription ?? ch.summary ?? "",
    available: ch.available,
    verseRange: ch.verseRange ?? "",
    url: ch.urlPath
  }));

  const entries = [];
  const linesIndex = [];

  for (const chapter of siteData.readableChapters) {
    const chapterFields = [
      buildCompactField("Chapter title", "chapter", "en", chapter.workingTitle, true),
      buildCompactField(
        "Work title",
        "chapter",
        "en",
        `${siteData.edition.work} ${siteData.edition.section}`,
        true
      ),
      buildCompactField("Work title", "chapter", "sa-Deva", siteData.edition.subtitleDevanagari, true),
      buildCompactField("Tradition", "chapter", "en", "Śaiva Siddhānta · Śaiva Āgama", true)
    ];

    for (const alias of chapter.aliases ?? []) {
      chapterFields.push(buildCompactField("Chapter topic", "chapter", "en", alias, true));
    }
    if (chapter.originalHeading?.sa) {
      chapterFields.push(
        buildCompactField("Original heading", "chapter", "sa-Deva", chapter.originalHeading.sa, true)
      );
    }

    const awFlag = chapter.isAiWorking ? 1 : 0;
    entries.push({
      k: "chapter",
      g: `chapter-${chapter.number}`,
      c: chapter.number,
      ...(awFlag ? { aw: 1 } : {}),
      o: chapter.number * 100000,
      t: chapter.workingTitle,
      r: `Chapter ${chapter.number}`,
      u: chapter.urlPath,
      f: chapterFields.filter(Boolean)
    });

    // Build verse and line entries ONLY from the filtered render stream (guarantees zero unapproved IAST/text leakage)
    const verseBuckets = new Map();
    let verseCounter = 0;

    for (const item of chapter.stream) {
      if (item.type !== "verse-segment") {
        continue;
      }
      let bucket = verseBuckets.get(item.verseId);
      if (!bucket) {
        verseCounter += 1;
        bucket = {
          verseId: item.verseId,
          anchor: item.anchor,
          displayNumber: item.displayNumber,
          order: chapter.number * 100000 + verseCounter * 10,
          saLines: [],
          iastLines: [],
          lineMeta: []
        };
        verseBuckets.set(item.verseId, bucket);
      }

      for (const line of item.lines) {
        if (line.sa) {
          bucket.saLines.push(line.sa);
        }
        if (line.iast) {
          bucket.iastLines.push(line.iast);
        }
        bucket.lineMeta.push({
          id: line.id,
          anchor: line.anchor,
          sa: line.sa || "",
          iast: line.iast || ""
        });
      }
    }

    for (const bucket of verseBuckets.values()) {
      const fields = [
        buildCompactField("Sanskrit", "sa", "sa-Deva", bucket.saLines.join(" ")),
        buildCompactField("IAST", "iast", "sa-Latn", bucket.iastLines.join(" "))
      ].filter(Boolean);

      entries.push({
        k: "verse",
        g: `verse-${bucket.verseId}`,
        v: bucket.verseId,
        c: chapter.number,
        ...(awFlag ? { aw: 1 } : {}),
        o: bucket.order,
        t: chapter.workingTitle,
        r: bucket.displayNumber,
        u: `${chapter.urlPath}#${bucket.anchor}`,
        ls: bucket.lineMeta.map((l) => l.id),
        f: fields
      });

      bucket.lineMeta.forEach((lineInfo, lIdx) => {
        linesIndex.push({
          id: lineInfo.id,
          v: bucket.verseId,
          c: chapter.number,
          ...(awFlag ? { aw: 1 } : {}),
          o: bucket.order + lIdx * 0.1,
          t: chapter.workingTitle,
          u: `${chapter.urlPath}#${lineInfo.anchor}`,
          d: lineInfo.sa || lineInfo.iast || lineInfo.id,
          g: lineInfo.sa ? "sa-Deva" : "sa-Latn",
          l: lineInfo.sa ? "Sanskrit" : "IAST"
        });
      });
    }

    const passageItems = chapter.stream.filter((item) => item.type === "passage");
    passageItems.forEach((passage, pIndex) => {
      const bucket = verseBuckets.get(passage.fromVerseId);
      const startOrder = bucket ? bucket.order : chapter.number * 100000 + pIndex;
      const canSplitSections =
        Array.isArray(passage.sections) &&
        passage.sections.length > 1 &&
        passage.translations.length > 0 &&
        passage.translations.every((tr) => tr.paragraphs.length === passage.sections.length);

      if (canSplitSections) {
        // Build line-ID to section index map so line-prefixed reading notes (e.g. "[9.47b] ...")
        // attach directly to their matching subsection instead of pointing back to passage start.
        const lineToSectionIndex = new Map();
        const sectionIndicesByOrder = passage.sections.map((sec, sIdx) => ({
          sIdx,
          fromOrder: linesIndex.findIndex((l) => l.id === sec.from),
          toOrder: linesIndex.findIndex((l) => l.id === sec.to)
        }));
        for (const info of sectionIndicesByOrder) {
          if (info.fromOrder >= 0 && info.toOrder >= info.fromOrder) {
            for (let i = info.fromOrder; i <= info.toOrder; i += 1) {
              lineToSectionIndex.set(linesIndex[i].id, info.sIdx);
            }
          }
        }

        const sectionNotes = passage.sections.map(() => []);
        const passageLevelNotes = [];
        for (const note of passage.notes) {
          for (const para of note.paragraphs ?? [note.text]) {
            const bracketMatch = String(para).match(/^\[([^\]]+)\]/);
            let targetIdx = -1;
            if (bracketMatch) {
              const firstLineId = bracketMatch[1].split(/[,\s]+/)[0]?.trim();
              if (firstLineId && lineToSectionIndex.has(firstLineId)) {
                targetIdx = lineToSectionIndex.get(firstLineId);
              }
            }
            const field = buildCompactField("Reading note", "note", note.lang, para);
            if (!field) continue;
            if (targetIdx >= 0) {
              sectionNotes[targetIdx].push(field);
            } else {
              passageLevelNotes.push(field);
            }
          }
        }

        passage.sections.forEach((sec, sIdx) => {
          const secBucket = verseBuckets.get(sec.fromVerseId);
          const secOrder = secBucket ? secBucket.order + 1 + sIdx * 0.01 : startOrder + 1 + sIdx * 0.01;
          const secFields = [];
          const pIdx = Number.isInteger(sec.paragraphIndex) ? sec.paragraphIndex : sIdx;
          for (const tr of passage.translations) {
            const para = tr.paragraphs[pIdx];
            if (!para) continue;
            const shortLabel = tr.lang === "en" ? "English" : tr.lang === "hi" ? "Hindi" : tr.lang;
            secFields.push(buildCompactField(shortLabel, tr.lang, tr.lang, para));
          }
          secFields.push(...sectionNotes[sIdx]);
          if (secFields.filter(Boolean).length > 0) {
            entries.push({
              k: "passage",
              g: `passage-${passage.id}-s${sIdx + 1}`,
              v: sec.fromVerseId,
              c: chapter.number,
              ...(awFlag ? { aw: 1 } : {}),
              o: secOrder,
              t: chapter.workingTitle,
              r: sec.fromLabel || sec.fromVerseId,
              rg: sec.rangeLabel,
              u: `${chapter.urlPath}#${sec.fromAnchor}`,
              f: secFields.filter(Boolean)
            });
          }
        });

        if (passageLevelNotes.length > 0) {
          entries.push({
            k: "passage",
            g: `passage-${passage.id}-notes`,
            v: passage.fromVerseId,
            c: chapter.number,
            ...(awFlag ? { aw: 1 } : {}),
            o: startOrder + 1.5,
            t: chapter.workingTitle,
            r: passage.backTargetLabel || passage.fromVerseId,
            rg: passage.spansRange ? passage.rangeLabel : "",
            u: `${chapter.urlPath}#${passage.fromAnchor}`,
            f: passageLevelNotes
          });
        }
        return;
      }

      const fields = [];

      for (const tr of passage.translations) {
        const shortLabel = tr.lang === "en" ? "English" : tr.lang === "hi" ? "Hindi" : tr.lang;
        fields.push(buildCompactField(shortLabel, tr.lang, tr.lang, tr.text));
      }
      for (const note of passage.notes) {
        fields.push(buildCompactField("Reading note", "note", note.lang, note.text));
      }

      if (fields.filter(Boolean).length === 0) {
        return;
      }

      entries.push({
        k: "passage",
        g: passage.isMultiVerse || passage.fromAnchor !== passage.fromVerseAnchor
          ? `passage-${passage.id}`
          : `verse-${passage.fromVerseId}`,
        v: passage.fromVerseId,
        c: chapter.number,
        ...(awFlag ? { aw: 1 } : {}),
        o: startOrder + 1,
        t: chapter.workingTitle,
        r: passage.backTargetLabel || passage.fromVerseId,
        rg: passage.spansRange ? passage.rangeLabel : "",
        u: `${chapter.urlPath}#${passage.fromAnchor}`,
        f: fields.filter(Boolean)
      });
    });
  }

  return {
    version: 2,
    mode: siteData.mode,
    chapters,
    aliasGroups: buildAliasGroups(siteData.terms),
    entries,
    lines: linesIndex
  };
}
