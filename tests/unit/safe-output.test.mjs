import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createStagingDir,
  promoteStagingDir,
  resolveSafeOutputDir
} from "../../scripts/lib/safe-output.mjs";

function makeTempProjectTree() {
  const root = mkdtempSync(path.join(os.tmpdir(), "pa-safe-out-"));
  mkdirSync(path.join(root, "src"), { recursive: true });
  mkdirSync(path.join(root, "content"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{"name":"sentinel"}');
  writeFileSync(path.join(root, "src", "sentinel.txt"), "DO_NOT_DELETE");
  writeFileSync(path.join(root, "content", "sentinel.txt"), "DO_NOT_DELETE");
  return root;
}

test("resolveSafeOutputDir rejects root, parent traversal, source dirs, non-site names, and symlinks", () => {
  const root = makeTempProjectTree();
  const outside = mkdtempSync(path.join(os.tmpdir(), "pa-outside-"));
  writeFileSync(path.join(outside, "sentinel.txt"), "OUTSIDE_INTACT");
  symlinkSync(outside, path.join(root, "_site-symlink"));

  try {
    const unsafeTargets = [
      ".",
      "..",
      "../escape",
      "src",
      "content",
      "src/_site",
      "random-dir",
      "_site-symlink",
      path.dirname(root)
    ];

    for (const target of unsafeTargets) {
      assert.throws(
        () => resolveSafeOutputDir(root, target, { allowedRoot: root }),
        /Unsafe output/,
        `expected rejection for "${target}"`
      );
    }

    assert.equal(readFileSync(path.join(root, "src", "sentinel.txt"), "utf8"), "DO_NOT_DELETE");
    assert.equal(readFileSync(path.join(root, "content", "sentinel.txt"), "utf8"), "DO_NOT_DELETE");
    assert.equal(readFileSync(path.join(outside, "sentinel.txt"), "utf8"), "OUTSIDE_INTACT");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("staging and atomic promotion replace only designated generated output after success", () => {
  const root = makeTempProjectTree();
  try {
    const target = resolveSafeOutputDir(root, "_site", { allowedRoot: root });
    mkdirSync(target, { recursive: true });
    writeFileSync(path.join(target, "old.html"), "old");

    const staging = createStagingDir(target);
    writeFileSync(path.join(staging, "index.html"), "new");
    promoteStagingDir(staging, target);

    assert.equal(readFileSync(path.join(target, "index.html"), "utf8"), "new");
    assert.equal(existsSync(path.join(target, "old.html")), false);
    assert.equal(readFileSync(path.join(root, "src", "sentinel.txt"), "utf8"), "DO_NOT_DELETE");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
