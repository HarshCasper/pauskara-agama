import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { toDevanagariDigits } from "../src/assets/js/text-utils.js";

const LONG_COMPOUNDS = [
  "अनादिमलसंरुद्धचैतन्यप्रकाशविस्तारपरीक्षणपङ्क्तिः",
  "प्रमाणाप्रमेयप्रमातृप्रमितिविभागसन्दर्भप्रदर्शनम्",
  "विद्यापादान्तर्गततत्त्वपरम्पराविमर्शसंहितापरीक्षणम्",
  "क्षत्रियज्ञेयश्रुतिस्मृतिसंयुक्तवर्णविस्तारसन्दर्भः"
];

const COMBINING_SAMPLES = [
  "ऋषिपृथिवीसृष्टिः · क्ृष्‍णः · ॐ श्रीः · द्द्योतः · अँशुकम्।",
  "मायामयविवेकः · प्रकृत्यादिविस्तारः · शृङ्खलापरीक्षणम्॥",
  "नृसिंहकृपा · वृत्त्यनुक्रमः · ञ्ञ्‌छत्रं · सँस्कारः।"
];

export function createStressChapterFixture() {
  const verses = [];
  const passages = [];
  const editorialGaps = [
    {
      afterVerse: "4.24",
      beforeVerse: "4.26",
      note: "Intentional documented editorial gap in development stress fixture (verse 4.25 omitted to test gap handling)."
    }
  ];

  // Generate 170 numbered entries (4.1..4.24, 4.26..4.171 -> 170 entries total)
  const verseNumbers = [];
  for (let n = 1; n <= 171; n += 1) {
    if (n === 25) {
      continue;
    }
    verseNumbers.push(n);
  }

  for (let i = 0; i < verseNumbers.length; i += 1) {
    const num = verseNumbers[i];
    const page = Math.min(104, 63 + Math.floor((i * 42) / 170));
    const devNum = toDevanagariDigits(num);
    const compound = LONG_COMPOUNDS[i % LONG_COMPOUNDS.length];
    const combining = COMBINING_SAMPLES[i % COMBINING_SAMPLES.length];
    const lines = [
      {
        id: `4.${num}a`,
        sa: `तनाव परीक्षण ४.${devNum}अ · ${compound}।`,
        iast: `tanāva parīkṣaṇa 4.${num}a · anādi-mala-saṃruddha-caitanya-prakāśa-vistāra.`,
        pages: num % 17 === 0 && page < 104 ? [page, page + 1] : [page]
      },
      {
        id: `4.${num}b`,
        sa: `संयुक्त स्वर नमूना ४.${devNum}ब · ${combining}`,
        iast: `saṃyukta svara namūnā 4.${num}b · ṛṣi-pṛthivī-sṛṣṭiḥ · pramāṇa-parīkṣaṇam.`,
        pages: [num % 17 === 0 && page < 104 ? page + 1 : page]
      }
    ];

    if (num % 29 === 0) {
      lines.push({
        id: `4.${num}c`,
        sa: `तृतीय पाद परीक्षण ४.${devNum}स · त्रिपङ्क्ति विस्तार नमूना॥`,
        iast: `tṛtīya pāda parīkṣaṇa 4.${num}c · tripaṅkti vistāra namūnā.`,
        pages: [page]
      });
    }

    verses.push({
      id: `4.${num}`,
      anchor: `v${num}`,
      displayNumber: num === 50 ? "4.50 (var.)" : `4.${num}`,
      ...(num === 50 ? { editorialNote: "Variant printed number in development stress fixture." } : {}),
      kind: "verse",
      lines
    });
  }

  // Group passages cleanly including multi-verse ranges, split verse at 4.10, and missing layers
  let idx = 0;
  while (idx < verses.length) {
    const verse = verses[idx];
    const num = Number(verse.id.split(".")[1]);

    if (num === 9 && idx + 1 < verses.length) {
      const nextVerse = verses[idx + 1];
      passages.push({
        id: "4-split-question",
        from: "4.9a",
        to: "4.10a",
        speaker: "sages",
        translations: [
          {
            lang: "en",
            label: "English stress sample",
            text: "English stress sample (4.9a–4.10a): Multi-verse question crossing into the first half of 4.10.\n\nSecond paragraph testing multi-paragraph layout stability under long chapters.",
            provenance: "stress-fixture",
            contributor: "stress-generator",
            reviewState: "draft",
            rightsCleared: false
          }
        ],
        notes: [
          {
            lang: "en",
            label: "Reading note",
            text: "Stress test note checking split-verse boundary highlight on 4.10.",
            provenance: "stress-fixture",
            contributor: "stress-generator",
            reviewState: "draft",
            rightsCleared: false
          }
        ]
      });
      passages.push({
        id: "4-split-reply",
        from: "4.10b",
        to: nextVerse.lines[nextVerse.lines.length - 1].id,
        speaker: "siva",
        translations: [
          {
            lang: "en",
            label: "English stress sample",
            text: "English stress sample (4.10b): Reply starting in the second half of 4.10.",
            provenance: "stress-fixture",
            contributor: "stress-generator",
            reviewState: "draft",
            rightsCleared: false
          }
        ],
        notes: []
      });
      idx += 2;
      continue;
    }

    const lastLineId = verse.lines[verse.lines.length - 1].id;
    const translations = [];

    if (num % 11 !== 0) {
      translations.push({
        lang: "en",
        label: "English stress sample",
        text: `English stress sample (${verse.id}): Synthetic layout text for stress testing 170 entries, pagination, and warm search latency on terms such as Pramāṇa and Māyā.`,
        provenance: "stress-fixture",
        contributor: "stress-generator",
        reviewState: "draft",
        rightsCleared: false
      });
    }
    if (num % 3 !== 0) {
      translations.push({
        lang: "hi",
        label: "हिन्दी तनाव नमूना",
        text: `हिन्दी तनाव नमूना (${toDevanagariDigits(verse.id)}): १७० प्रविष्टियों के प्रदर्शन और देवनागरी लेआउट की जांच के लिए परीक्षण वाक्य।`,
        provenance: "stress-fixture",
        contributor: "stress-generator",
        reviewState: "draft",
        rightsCleared: false
      });
    }

    passages.push({
      id: `4-p-${num}`,
      from: verse.lines[0].id,
      to: lastLineId,
      speaker: num % 2 === 0 ? "siva" : "sages",
      translations,
      notes:
        num % 20 === 0
          ? [
              {
                lang: "en",
                label: "Reading note",
                text: `Multi-line editorial note for ${verse.id}.\n\nChecks spacing and visual separation when notes recur across a long chapter.`,
                provenance: "stress-fixture",
                contributor: "stress-generator",
                reviewState: "draft",
                rightsCleared: false
              }
            ]
          : []
    });

    idx += 1;
  }

  return {
    chapter: 4,
    slug: "4",
    status: "stress",
    coverage: "stress",
    testOnly: true,
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "unreviewed",
      rightsCleared: false,
      reviewedBy: null,
      reviewedAt: null
    },
    originalHeading: {
      sa: null,
      iast: null,
      verified: false
    },
    summary: "Development-only stress fixture for Chapter 4 with 170 numbered entries, long compounds, combining marks, multi-line explanations, and an intentional gap.",
    editorialGaps,
    verses,
    passages
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const outPath = path.resolve(process.cwd(), "fixtures/stress/chapters/04.json");
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(createStressChapterFixture(), null, 2)}\n`, "utf8");
  console.log(`Wrote stress fixture with 170 entries to ${outPath}`);
}
