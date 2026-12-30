import {
  computeOwnerAuthorizationHash,
  computePassageLayerHash,
  computeSourceLinesHash
} from "../../scripts/lib/approval-hash.mjs";
import { CHAPTER_9_PUBLICATION_PROFILE } from "../../scripts/lib/release-policy.mjs";

const CH9_SUBSECTIONS = {
  "9-p02": [
    { id: "9-p02__1", from: "9.3b", to: "9.7b", paragraphIndex: 0 },
    { id: "9-p02__2", from: "9.8a", to: "9.11a", paragraphIndex: 1 }
  ],
  "9-p10": [
    { id: "9-p10__1", from: "9.24b", to: "9.28a", paragraphIndex: 0 },
    { id: "9-p10__2", from: "9.28b", to: "9.32a", paragraphIndex: 1 },
    { id: "9-p10__3", from: "9.32b", to: "9.36a", paragraphIndex: 2 }
  ],
  "9-p11": [
    { id: "9-p11__1", from: "9.36b", to: "9.39b", paragraphIndex: 0 },
    { id: "9-p11__2", from: "9.40a", to: "9.43a", paragraphIndex: 1 },
    { id: "9-p11__3", from: "9.43b", to: "9.47a", paragraphIndex: 2 },
    { id: "9-p11__4", from: "9.47b", to: "9.49b", paragraphIndex: 3 },
    { id: "9-p11__5a", from: "9.50a", to: "9.52b", paragraphIndex: 4 },
    { id: "9-p11__5b", from: "9.53a", to: "9.55b", paragraphIndex: 5 },
    { id: "9-p11__6", from: "9.56a", to: "9.59b", paragraphIndex: 6 }
  ],
  "9-p12": [
    { id: "9-p12__1", from: "9.60a", to: "9.63a", paragraphIndex: 0 },
    { id: "9-p12__2", from: "9.63b", to: "9.66a", paragraphIndex: 1 },
    { id: "9-p12__3", from: "9.66b", to: "9.69b", paragraphIndex: 2 }
  ],
  "9-p14": [
    { id: "9-p14__1", from: "9.71a", to: "9.74b", paragraphIndex: 0 },
    { id: "9-p14__2", from: "9.75a", to: "9.79b", paragraphIndex: 1 }
  ],
  "9-p16": [
    { id: "9-p16__1", from: "9.83b", to: "9.86b", paragraphIndex: 0 },
    { id: "9-p16__2", from: "9.87a", to: "9.89a", paragraphIndex: 1 }
  ]
};

export function sealSyntheticAiChapter(chapter) {
  for (const passage of chapter.passages ?? []) {
    for (const tr of passage.translations ?? []) {
      if (tr.reviewState === "ai_reviewed" && tr.rightsCleared === true) {
        tr.approvalSha256 = computePassageLayerHash(passage, tr);
      }
    }
    for (const note of passage.notes ?? []) {
      if (note.reviewState === "ai_reviewed" && note.rightsCleared === true) {
        note.approvalSha256 = computePassageLayerHash(passage, note);
      }
    }
  }
  chapter.review.sourceSha256 = computeSourceLinesHash(chapter);
  chapter.ownerAuthorization.authorizationSha256 = computeOwnerAuthorizationHash(chapter);
  return chapter;
}

export function makeSyntheticFullChapter9Ai({
  sealed = true,
  distributionScope = "website-and-public-repo",
  evidenceRef = "ev-synthetic-ch09-001",
  authorizedBy = "Synthetic Owner",
  authorizedAt = "2026-12-30"
} = {}) {
  const verses = [];
  for (let v = 1; v <= 89; v += 1) {
    const pageNum = Math.min(244, 228 + Math.floor(((v - 1) * 17) / 89));
    const lines = [
      {
        id: `9.${v}a`,
        sa: `कृत्रिम संस्कृत पङ्क्तिः ९.${v}अ।`,
        iast: null,
        pages: [pageNum]
      }
    ];
    if (v < 89) {
      lines.push({
        id: `9.${v}b`,
        sa: `कृत्रिम संस्कृत पङ्क्तिः ९.${v}ब॥`,
        iast: null,
        pages: [pageNum]
      });
    }
    verses.push({
      id: `9.${v}`,
      anchor: `v${v}`,
      displayNumber: `9.${v}`,
      kind: "verse",
      lines
    });
  }

  const passages = CHAPTER_9_PUBLICATION_PROFILE.expectedPassages.map((spec, idx) => {
    const sections = CH9_SUBSECTIONS[spec.id] ? structuredClone(CH9_SUBSECTIONS[spec.id]) : undefined;
    const paraCount = sections ? sections.length : 1;

    const enParas = [];
    const hiParas = [];
    for (let pIdx = 0; pIdx < paraCount; pIdx += 1) {
      const tag = sections ? sections[pIdx].id : spec.id;
      const isV47b = tag === "9-p11__4";
      enParas.push(
        isV47b
          ? `Synthetic English section ${tag} with hearthsmoke example for deep-link search.`
          : `Synthetic English working section ${tag} for passage ${spec.id}.`
      );
      hiParas.push(
        isV47b
          ? `गहरे लिंक खोज के लिए चूल्हा उदाहरण सहित कृत्रिम हिन्दी अनुभाग ${tag}।`
          : `अनुच्छेद ${spec.id} के लिए कृत्रिम हिन्दी कार्यशील अनुभाग ${tag}।`
      );
    }

    const passage = {
      id: spec.id,
      from: spec.from,
      to: spec.to,
      speaker: idx === 0 ? "sages" : "siva",
      ...(sections ? { sections } : {}),
      translations: [
        {
          lang: "en",
          label: "English (AI-assisted working translation)",
          text: enParas.join("\n\n"),
          provenance: "synthetic-ai-working-test",
          contributor: "AI-assisted working translation (not human-scholar verified)",
          reviewState: "ai_reviewed",
          rightsCleared: true,
          authorizedBy,
          authorizedAt,
          approvalSha256: ""
        },
        {
          lang: "hi",
          label: "हिन्दी (एआई-सहायता प्राप्त कार्यशील अनुवाद)",
          text: hiParas.join("\n\n"),
          provenance: "synthetic-ai-working-test",
          contributor: "AI-assisted working translation (not human-scholar verified)",
          reviewState: "ai_reviewed",
          rightsCleared: true,
          authorizedBy,
          authorizedAt,
          approvalSha256: ""
        }
      ],
      notes: [
        {
          lang: "en",
          label: "Editorial note (English)",
          text: `[${spec.from}] Synthetic English reading note for ${spec.id}.`,
          provenance: "synthetic-ai-working-test",
          contributor: "AI-assisted editorial notes (not human-scholar verified)",
          reviewState: "ai_reviewed",
          rightsCleared: true,
          authorizedBy,
          authorizedAt,
          approvalSha256: ""
        },
        {
          lang: "hi",
          label: "संपादकीय टिप्पणी (हिन्दी)",
          text: `[${spec.from}] ${spec.id} के लिए कृत्रिम हिन्दी टिप्पणी।`,
          provenance: "synthetic-ai-working-test",
          contributor: "AI-assisted editorial notes (not human-scholar verified)",
          reviewState: "ai_reviewed",
          rightsCleared: true,
          authorizedBy,
          authorizedAt,
          approvalSha256: ""
        }
      ]
    };
    return passage;
  });

  const chapter = {
    chapter: 9,
    slug: "9",
    status: "published",
    editionTier: "ai-working",
    coverage: "complete",
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "ai_reviewed_owner_authorized",
      humanVerified: false,
      rightsCleared: true,
      sourceSha256: ""
    },
    aiDisclosure: {
      disclosed: true,
      summaryEn:
        "AI-assisted working edition: the Sanskrit transcription and translations have not completed human scholarly review, and readings may change.",
      summaryHi:
        "एआई-सहायता प्राप्त कार्यशील संस्करण: संस्कृत पाठ और अनुवाद की मानव विद्वानों द्वारा समीक्षा अभी शेष है; पाठ और अनुवाद में परिवर्तन संभव है।"
    },
    ownerAuthorization: {
      authorizedBy,
      authorizedAt,
      distributionScope,
      evidenceRef,
      sourceRightsCleared: true,
      providerTermsCleared: true,
      aiDisclosureConfirmed: true,
      authorizationSha256: ""
    },
    originalHeading: { sa: "९ प्रमाण पटलः", iast: null, pages: [228], verified: false, aiReviewed: true },
    colophon: { sa: "प्रमाण पटलः समाप्तः", iast: null, pages: [244], verified: false, aiReviewed: true },
    summary: "AI-assisted working edition of Chapter 9 (human scholarly review pending).",
    editorialGaps: [],
    verses,
    passages
  };

  return sealed ? sealSyntheticAiChapter(chapter) : chapter;
}

export function makeSyntheticPartialAiChapter(
  chapterNumber = 10,
  pageNum = 245,
  {
    sealed = true,
    distributionScope = "website-and-public-repo",
    evidenceRef = "ev-synthetic-ch10-001",
    authorizedBy = "Synthetic Owner",
    authorizedAt = "2026-12-30"
  } = {}
) {
  const chapter = {
    chapter: chapterNumber,
    slug: String(chapterNumber),
    status: "published",
    editionTier: "ai-working",
    coverage: "partial",
    sourceId: "pauskara-vidya-local-v2",
    review: {
      state: "ai_reviewed_owner_authorized",
      humanVerified: false,
      rightsCleared: true,
      sourceSha256: ""
    },
    aiDisclosure: {
      disclosed: true,
      summaryEn:
        "AI-assisted working edition: the Sanskrit transcription and translations have not completed human scholarly review, and readings may change.",
      summaryHi:
        "एआई-सहायता प्राप्त कार्यशील संस्करण: संस्कृत पाठ और अनुवाद की मानव विद्वानों द्वारा समीक्षा अभी शेष है; पाठ और अनुवाद में परिवर्तन संभव है।"
    },
    ownerAuthorization: {
      authorizedBy,
      authorizedAt,
      distributionScope,
      evidenceRef,
      sourceRightsCleared: true,
      providerTermsCleared: true,
      aiDisclosureConfirmed: true,
      authorizationSha256: ""
    },
    originalHeading: { sa: "कृत्रिम शीर्षकः", iast: null, pages: [pageNum], verified: false, aiReviewed: true },
    colophon: { sa: "कृत्रिम समाप्तिः", iast: null, pages: [pageNum], verified: false, aiReviewed: true },
    summary: `AI-assisted working edition of Chapter ${chapterNumber} (human scholarly review pending).`,
    editorialGaps: [],
    verses: [
      {
        id: `${chapterNumber}.1`,
        anchor: "v1",
        displayNumber: `${chapterNumber}.1`,
        kind: "verse",
        lines: [
          { id: `${chapterNumber}.1a`, sa: `कृत्रिम पङ्क्तिः ${chapterNumber}.1a।`, iast: null, pages: [pageNum] },
          { id: `${chapterNumber}.1b`, sa: `कृत्रिम पङ्क्तिः ${chapterNumber}.1b॥`, iast: null, pages: [pageNum] }
        ]
      }
    ],
    passages: [
      {
        id: `${chapterNumber}-p01`,
        from: `${chapterNumber}.1a`,
        to: `${chapterNumber}.1b`,
        speaker: "siva",
        sections: [
          { id: `${chapterNumber}-p01__1`, from: `${chapterNumber}.1a`, to: `${chapterNumber}.1a`, paragraphIndex: 0 },
          { id: `${chapterNumber}-p01__2`, from: `${chapterNumber}.1b`, to: `${chapterNumber}.1b`, paragraphIndex: 1 }
        ],
        translations: [
          {
            lang: "en",
            label: "English (AI-assisted working translation)",
            text: "First working English section.\n\nSecond working English section.",
            provenance: "synthetic-ai-working-partial",
            contributor: "AI-assisted working translation (not human-scholar verified)",
            reviewState: "ai_reviewed",
            rightsCleared: true,
            authorizedBy,
            authorizedAt,
            approvalSha256: ""
          },
          {
            lang: "hi",
            label: "हिन्दी (एआई-सहायता प्राप्त कार्यशील अनुवाद)",
            text: "प्रथम कार्यशील हिन्दी अनुभाग।\n\nद्वितीय कार्यशील हिन्दी अनुभाग।",
            provenance: "synthetic-ai-working-partial",
            contributor: "AI-assisted working translation (not human-scholar verified)",
            reviewState: "ai_reviewed",
            rightsCleared: true,
            authorizedBy,
            authorizedAt,
            approvalSha256: ""
          }
        ],
        notes: [
          {
            lang: "en",
            label: "Editorial note (English)",
            text: `[${chapterNumber}.1a] Synthetic English note.`,
            provenance: "synthetic-ai-working-partial",
            contributor: "AI-assisted editorial notes (not human-scholar verified)",
            reviewState: "ai_reviewed",
            rightsCleared: true,
            authorizedBy,
            authorizedAt,
            approvalSha256: ""
          }
        ]
      }
    ]
  };
  return sealed ? sealSyntheticAiChapter(chapter) : chapter;
}
