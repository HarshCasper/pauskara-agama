import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildChapterStream } from "../../scripts/lib/render-stream.mjs";

const repoRoot = process.cwd();
const edition = JSON.parse(readFileSync(path.join(repoRoot, "content/edition.json"), "utf8"));
const ui = JSON.parse(readFileSync(path.join(repoRoot, "content/ui.en.json"), "utf8"));
const previewCh9 = JSON.parse(
  readFileSync(path.join(repoRoot, "fixtures/preview/chapters/09.json"), "utf8")
);
const releaseTestCh9 = JSON.parse(
  readFileSync(path.join(repoRoot, "fixtures/release-test/chapters/09.json"), "utf8")
);

test("renders each Sanskrit line once, splits 9.3, and points reply backlink to #v3b", () => {
  const { stream, capabilities } = buildChapterStream(previewCh9, edition, ui, false);
  assert.equal(capabilities.hasIast, true);
  assert.deepEqual(capabilities.availableTranslations, ["en", "hi"]);

  const renderedLineIds = stream
    .filter((item) => item.type === "verse-segment")
    .flatMap((seg) => seg.lines.map((line) => line.id));

  assert.deepEqual(renderedLineIds, [
    "9.1a", "9.1b",
    "9.2a", "9.2b",
    "9.3a", "9.3b",
    "9.4a", "9.4b",
    "9.5a", "9.5b"
  ]);

  const v3Segments = stream.filter(
    (item) => item.type === "verse-segment" && item.anchor === "v3"
  );
  assert.equal(v3Segments.length, 2);
  assert.equal(v3Segments[0].domId, "v3");
  assert.equal(v3Segments[1].domId, null);
  assert.equal(v3Segments[1].isContinuation, true);
  assert.equal(v3Segments[1].lines[0].anchor, "v3b");

  // Reply starting mid-verse at 9.3b links back to #v3b, not #v3
  const reply = stream.find((item) => item.type === "passage" && item.id === "9-reply-demo");
  assert.equal(reply.fromAnchor, "v3b");
  assert.equal(reply.backTargetLabel, "9.3b");
  assert.deepEqual(reply.missingLangs, ["hi"]);
});

test("retains continuation speaker across multi-line continuations (9.3b + 9.3c)", () => {
  const extended = structuredClone(previewCh9);
  const v3 = extended.verses.find((v) => v.id === "9.3");
  v3.lines.push({
    id: "9.3c",
    sa: "अतिरिक्त उत्तर पङ्क्तिः ९.३स॥",
    iast: "atirikta uttara paṅktiḥ 9.3c.",
    pages: [228]
  });

  const { stream } = buildChapterStream(extended, edition, ui, false);
  const continuation = stream.find(
    (item) => item.type === "verse-segment" && item.anchor === "v3" && item.isContinuation
  );
  assert.equal(continuation.lines.length, 2);
  assert.equal(continuation.continuationSpeakerLabel, "Śiva");
});

test("groups page citations by effective line witness source", () => {
  const twoWitnessEdition = structuredClone(edition);
  twoWitnessEdition.sources.push({
    id: "second-witness",
    shortLabel: "Witness B",
    shortCredit: "Second witness credit",
    pageCount: 10
  });
  const ch = structuredClone(previewCh9);
  ch.verses[0].lines[1].sourceId = "second-witness";
  ch.verses[0].lines[1].pages = [2];

  const { stream } = buildChapterStream(ch, twoWitnessEdition, ui, false);
  const seg1 = stream.find((item) => item.type === "verse-segment" && item.verseId === "9.1");
  assert.equal(seg1.sourceCitations.length, 2);
  assert.equal(seg1.sourceCombinedLabel, "Vidyāpāda, PDF p. 228; Witness B p. 2");
});

test("release mode strips unapproved translations, notes, and unapproved IAST", () => {
  const noIastApproval = structuredClone(releaseTestCh9);
  delete noIastApproval.iastApproval;

  const { stream, capabilities } = buildChapterStream(noIastApproval, edition, ui, true, {
    allowTestFixtures: true
  });
  assert.equal(capabilities.hasIast, false);
  const seg = stream.find((item) => item.type === "verse-segment");
  assert.equal(seg.lines[0].iast, null);

  const passage = stream.find((item) => item.type === "passage");
  assert.equal(passage.translations.length, 1);
  assert.equal(passage.translations[0].lang, "en");
  assert.equal(passage.notes.length, 0);
});
