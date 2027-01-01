import { parseVerseWithinChapter } from "./text-utils.js";

const STORAGE_KEYS = {
  theme: "pa:theme",
  size: "pa:size",
  iast: "pa:iast",
  lang: "pa:lang",
  place: "pa:place"
};
const REVEAL_SESSION_KEY = "pa:reveal-once";

let storageBlocked = false;
let capturedPlaceBeforeDisplay = null;

function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch (_) {
    storageBlocked = true;
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (_) {
    storageBlocked = true;
    showStorageNotice();
    return false;
  }
}

function removeStorage(key) {
  try {
    window.localStorage.removeItem(key);
  } catch (_) {
    storageBlocked = true;
  }
}

function showStorageNotice() {
  const notice = document.getElementById("storage-notice");
  if (notice) {
    notice.hidden = false;
  }
}

function announce(message) {
  const region = document.getElementById("live-status");
  if (!region) {
    return;
  }
  region.textContent = "";
  window.setTimeout(() => {
    region.textContent = message;
  }, 20);
}

function getBasePath() {
  return document.documentElement.dataset.basePath || "/";
}

function resolveSiteUrl(urlPath) {
  const base = getBasePath();
  const cleanPath = String(urlPath || "").replace(/^\/+/, "");
  return `${base}${cleanPath}`;
}

function loadJumpData() {
  const node = document.getElementById("site-jump-data");
  if (!node) {
    return [];
  }
  try {
    return JSON.parse(node.textContent || "[]");
  } catch (_) {
    return [];
  }
}

function prefersDarkNow() {
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function effectiveTheme() {
  const explicit = document.documentElement.dataset.theme;
  if (explicit === "light" || explicit === "dark") {
    return explicit;
  }
  return prefersDarkNow() ? "dark" : "light";
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  writeStorage(STORAGE_KEYS.theme, theme);
  syncThemeControls();
}

function syncThemeControls() {
  const current = document.documentElement.dataset.theme || "system";
  const resolved = effectiveTheme();
  const toggleBtn = document.getElementById("theme-toggle");
  if (toggleBtn) {
    const nextLabel = resolved === "dark" ? "Light" : "Dark";
    const label = `Color theme: ${current}. Switch to ${nextLabel}.`;
    toggleBtn.setAttribute("aria-label", label);
    toggleBtn.setAttribute("title", label);
  }
  document.querySelectorAll('input[name="pref-theme"]').forEach((input) => {
    input.checked = input.value === current;
  });
}

function initThemeControls() {
  syncThemeControls();
  const toggleBtn = document.getElementById("theme-toggle");
  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      const next = effectiveTheme() === "dark" ? "light" : "dark";
      applyTheme(next);
      announce(`Theme changed to ${next}.`);
    });
  }

  document.querySelectorAll('input[name="pref-theme"]').forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) {
        applyTheme(input.value);
        announce(`Theme set to ${input.value}.`);
      }
    });
  });

  if (window.matchMedia) {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener?.("change", () => {
      if (document.documentElement.dataset.theme === "system") {
        syncThemeControls();
      }
    });
  }
}

function initDisplayPanel() {
  const toggle = document.getElementById("display-toggle");
  const panel = document.getElementById("display-panel");
  const closeBtn = document.getElementById("display-close");
  if (!toggle || !panel) {
    return;
  }

  const setOpen = (open) => {
    if (open) {
      capturedPlaceBeforeDisplay = findVisiblePlaceOnPage({ preferLastAtBottom: false });
    } else {
      capturedPlaceBeforeDisplay = null;
    }
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  };

  toggle.addEventListener("click", () => {
    setOpen(panel.hidden);
  });

  closeBtn?.addEventListener("click", () => {
    setOpen(false);
    toggle.focus();
  });

  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setOpen(false);
      toggle.focus();
    }
  });
}

function syncLayerAccessibility() {
  const root = document.documentElement;
  const mode = root.dataset.translation || "en";
  const iastOn = root.dataset.iast === "on";

  document.querySelectorAll(".layer-iast").forEach((el) => {
    if (iastOn) {
      el.removeAttribute("aria-hidden");
    } else {
      el.setAttribute("aria-hidden", "true");
    }
  });

  document.querySelectorAll(".layer-translation, .layer-missing, .reading-note").forEach((el) => {
    let visible = true;
    if (mode === "none") {
      visible = false;
    } else if (mode === "en") {
      visible = !(
        el.classList.contains("layer-trans-hi") ||
        el.classList.contains("layer-missing-hi") ||
        el.classList.contains("layer-note-hi")
      );
    } else if (mode === "hi") {
      visible = !(
        el.classList.contains("layer-trans-en") ||
        el.classList.contains("layer-missing-en") ||
        el.classList.contains("layer-note-en")
      );
    }
    if (visible) {
      el.removeAttribute("aria-hidden");
    } else {
      el.setAttribute("aria-hidden", "true");
    }
  });
}

function syncReadingPreferenceControls() {
  const root = document.documentElement;
  const iastInput = document.getElementById("pref-iast");
  if (iastInput) {
    iastInput.checked = root.dataset.iast === "on";
  }
  const activeLang = root.dataset.translation || "en";
  document.querySelectorAll('input[name="pref-translation"]').forEach((input) => {
    input.checked = input.value === activeLang;
  });
  const activeSize = root.dataset.textSize || "medium";
  document.querySelectorAll('input[name="pref-size"]').forEach((input) => {
    input.checked = input.value === activeSize;
  });
  syncLayerAccessibility();
}

function initReadingPreferences() {
  const root = document.documentElement;
  syncReadingPreferenceControls();

  const iastInput = document.getElementById("pref-iast");
  if (iastInput) {
    iastInput.addEventListener("change", () => {
      const state = iastInput.checked ? "on" : "off";
      root.dataset.iast = state;
      writeStorage(STORAGE_KEYS.iast, state);
      syncLayerAccessibility();
      announce(iastInput.checked ? "IAST transliteration shown." : "IAST transliteration hidden.");
    });
  }

  document.querySelectorAll('input[name="pref-translation"]').forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) {
        root.dataset.translation = input.value;
        writeStorage(STORAGE_KEYS.lang, input.value);
        syncLayerAccessibility();
        announce("Translation display updated.");
      }
    });
  });

  document.querySelectorAll('input[name="pref-size"]').forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) {
        root.dataset.textSize = input.value;
        writeStorage(STORAGE_KEYS.size, input.value);
        announce(`Text size set to ${input.value}.`);
      }
    });
  });
}

function initOneShotLayerReveal() {
  let rawHint = null;
  try {
    rawHint = window.sessionStorage.getItem(REVEAL_SESSION_KEY);
    if (rawHint) {
      window.sessionStorage.removeItem(REVEAL_SESSION_KEY);
    }
  } catch (_) {
    return;
  }
  if (!rawHint) {
    return;
  }

  let hint;
  try {
    hint = JSON.parse(rawHint);
  } catch (_) {
    return;
  }

  const currentPath = window.location.pathname.replace(/\/index\.html$/, "/");
  if (!hint || hint.path !== currentPath) {
    return;
  }

  const root = document.documentElement;
  const banner = document.getElementById("reveal-layer-banner");
  const textEl = document.getElementById("reveal-layer-text");
  const keepBtn = document.getElementById("reveal-layer-keep");
  const hideBtn = document.getElementById("reveal-layer-hide");
  if (!banner || !textEl) {
    return;
  }

  const prevIast = root.dataset.iast || "off";
  const prevLang = root.dataset.translation || "en";
  let appliedKind = null;
  let newLang = prevLang;

  if (hint.layer === "iast" && root.dataset.hasIast === "true" && prevIast !== "on") {
    root.dataset.iast = "on";
    appliedKind = "iast";
  } else if (hint.layer === "hi" || hint.layer === "en") {
    const avail = (root.dataset.availableLangs || "").split(",").filter(Boolean);
    const alreadyShown = prevLang === hint.layer || prevLang === "both";
    if (avail.includes(hint.layer) && !alreadyShown) {
      newLang = prevLang === "none" ? hint.layer : "both";
      root.dataset.translation = newLang;
      appliedKind = "lang";
    }
  }

  if (!appliedKind) {
    return;
  }

  syncReadingPreferenceControls();
  textEl.textContent = `Showing ${hint.label} for this visit to display your search match.`;
  banner.hidden = false;

  keepBtn?.addEventListener("click", () => {
    if (appliedKind === "iast") {
      writeStorage(STORAGE_KEYS.iast, "on");
    } else {
      writeStorage(STORAGE_KEYS.lang, newLang);
    }
    banner.hidden = true;
    announce(`${hint.label} saved as your display preference.`);
  });

  hideBtn?.addEventListener("click", () => {
    if (appliedKind === "iast") {
      root.dataset.iast = prevIast;
    } else {
      root.dataset.translation = prevLang;
    }
    syncReadingPreferenceControls();
    banner.hidden = true;
    announce(`Restored previous display settings.`);
  });
}

function syncTargetedVerse() {
  const hash = window.location.hash.replace(/^#/, "");
  document.querySelectorAll(".verse-segment.is-targeted").forEach((el) => {
    el.classList.remove("is-targeted");
  });
  document.querySelectorAll(".sanskrit-line.is-targeted-line").forEach((el) => {
    el.classList.remove("is-targeted-line");
  });
  if (!hash) {
    return null;
  }

  const escaped = CSS.escape(hash);
  const verseSegments = document.querySelectorAll(`.verse-segment[data-anchor="${escaped}"]`);
  if (verseSegments.length > 0) {
    verseSegments.forEach((el) => el.classList.add("is-targeted"));
    return document.getElementById(hash);
  }

  const targetEl = document.getElementById(hash);
  if (targetEl && targetEl.classList.contains("sanskrit-line")) {
    targetEl.classList.add("is-targeted-line");
    targetEl.closest(".verse-segment")?.classList.add("is-targeted");
    return targetEl;
  }
  return targetEl;
}

function syncHeaderHeightVar() {
  const header = document.querySelector(".site-header");
  if (!header) {
    return 56;
  }
  const height = Math.ceil(header.getBoundingClientRect().height);
  if (height > 0) {
    document.documentElement.style.setProperty("--header-height", `${height}px`);
  }
  return height || 56;
}

function scrollTargetCleanly(targetEl) {
  if (!targetEl) {
    return;
  }
  const headerHeight = syncHeaderHeightVar();
  const margin = 12;
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 680;
  const seg = targetEl.classList.contains("sanskrit-line")
    ? targetEl.closest(".verse-segment")
    : null;

  if (seg) {
    const segRect = seg.getBoundingClientRect();
    const lineRect = targetEl.getBoundingClientRect();
    const span = lineRect.bottom - segRect.top;
    const available = viewportHeight - headerHeight - margin * 2;
    if (span <= available) {
      const top = Math.max(0, Math.round(window.scrollY + segRect.top - headerHeight - margin));
      window.scrollTo({ top, behavior: "auto" });
      return;
    }
    let top = Math.max(0, Math.round(window.scrollY + lineRect.top - headerHeight - margin));
    window.scrollTo({ top, behavior: "auto" });
    const meta = seg.querySelector(".verse-meta-row");
    if (meta) {
      const metaRect = meta.getBoundingClientRect();
      if (metaRect.bottom > 0 && metaRect.top < headerHeight) {
        const nudge = Math.ceil(metaRect.bottom + 4);
        const lineAfter = targetEl.getBoundingClientRect();
        if (lineAfter.top - nudge >= headerHeight + 4) {
          window.scrollTo({ top: window.scrollY + nudge, behavior: "auto" });
        }
      }
    }
    return;
  }

  const rect = targetEl.getBoundingClientRect();
  const top = Math.max(0, Math.round(window.scrollY + rect.top - headerHeight - margin));
  window.scrollTo({ top, behavior: "auto" });
}

function initHashTracking() {
  let userScrolled = false;
  let internalScroll = false;
  const runInternalScroll = (el) => {
    if (!el) return;
    internalScroll = true;
    scrollTargetCleanly(el);
    window.requestAnimationFrame(() => {
      internalScroll = false;
    });
  };

  window.addEventListener(
    "scroll",
    () => {
      if (!internalScroll) {
        userScrolled = true;
      }
    },
    { passive: true }
  );

  syncHeaderHeightVar();
  window.addEventListener("resize", syncHeaderHeightVar, { passive: true });

  const initialTarget = syncTargetedVerse();
  if (initialTarget) {
    runInternalScroll(initialTarget);
    window.addEventListener(
      "load",
      () => {
        if (!userScrolled) {
          runInternalScroll(initialTarget);
        }
      },
      { once: true }
    );
  }
  window.addEventListener("hashchange", () => {
    const nextTarget = syncTargetedVerse();
    if (nextTarget) {
      runInternalScroll(nextTarget);
    }
  });

  if (initialTarget && document.fonts?.ready) {
    document.fonts.ready.then(() => {
      if (!userScrolled) {
        runInternalScroll(initialTarget);
      }
    });
  }
}

function buildVersePermalink(anchor) {
  const cleanUrl = new URL(window.location.href);
  cleanUrl.search = "";
  cleanUrl.pathname = cleanUrl.pathname.replace(/\/index\.html$/, "/");
  cleanUrl.hash = anchor;
  return cleanUrl.toString();
}

function showCopyFallback(anchor, url, verseId) {
  const box = document.querySelector(`[data-copy-fallback="${CSS.escape(anchor)}"]`);
  if (!box) {
    return;
  }
  const input = box.querySelector("input");
  box.hidden = false;
  if (input) {
    input.value = url;
    input.addEventListener(
      "focus",
      () => {
        input.select();
      },
      { once: true }
    );
  }
  announce(`Clipboard unavailable. Selectable link shown for verse ${verseId}.`);
}

function initCopyButtons() {
  document.querySelectorAll(".copy-link-btn").forEach((button) => {
    button.addEventListener("click", async () => {
      const anchor = button.dataset.copyAnchor;
      const verseId = button.dataset.verseId || anchor;
      const permalink = buildVersePermalink(anchor);
      const originalText = button.textContent;

      if (!navigator.clipboard?.writeText) {
        showCopyFallback(anchor, permalink, verseId);
        return;
      }

      try {
        await navigator.clipboard.writeText(permalink);
        button.textContent = "Copied";
        announce(`Link to verse ${verseId} copied.`);
        window.setTimeout(() => {
          button.textContent = originalText;
        }, 2000);
      } catch (_) {
        showCopyFallback(anchor, permalink, verseId);
      }
    });
  });

  document.querySelectorAll(".copy-citation-btn").forEach((button) => {
    button.addEventListener("click", async () => {
      const anchor = button.dataset.copyCitation;
      const verseId = button.dataset.verseId || anchor;
      const sourceLabel = button.dataset.sourceLabel || "";
      const permalink = buildVersePermalink(anchor);
      const originalText = button.textContent;
      const segments = document.querySelectorAll(
        `.verse-segment[data-verse-id="${CSS.escape(verseId)}"] .sanskrit-line`
      );
      const sanskrit = [...segments]
        .map((el) =>
          [...el.childNodes]
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent)
            .join("")
            .trim()
        )
        .filter(Boolean)
        .join("\n");
      const citationText = [
        `Pauṣkara Āgama, Vidyāpāda ${verseId}${sourceLabel ? ` (${sourceLabel})` : ""}`,
        sanskrit,
        permalink
      ]
        .filter(Boolean)
        .join("\n");

      if (!navigator.clipboard?.writeText) {
        showCopyFallback(anchor, citationText, verseId);
        return;
      }

      try {
        await navigator.clipboard.writeText(citationText);
        button.textContent = "Citation copied";
        announce(`Citation for verse ${verseId} copied.`);
        window.setTimeout(() => {
          button.textContent = originalText;
        }, 2000);
      } catch (_) {
        showCopyFallback(anchor, citationText, verseId);
      }
    });
  });
}

function initReadingProgress() {
  const bar = document.getElementById("reading-progress-bar");
  if (!bar) {
    return;
  }
  const update = () => {
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, window.scrollY / maxScroll)) : 0;
    bar.style.width = `${(ratio * 100).toFixed(1)}%`;
  };
  update();
  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update, { passive: true });
}

function initKeyboardShortcuts() {
  const isChapter = Boolean(document.documentElement.dataset.chapter);
  if (!isChapter) {
    return;
  }
  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const tag = event.target?.tagName;
    if (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      event.target?.isContentEditable
    ) {
      return;
    }
    if (event.key === "[") {
      const prev = document.querySelector(".pagination-prev a.pagination-link");
      if (prev) {
        window.location.href = prev.href;
      }
    } else if (event.key === "]") {
      const next = document.querySelector(".pagination-next a.pagination-link");
      if (next) {
        window.location.href = next.href;
      }
    } else if (event.key === "g") {
      const disc = document.getElementById("jump-disclosure");
      const refInput = document.getElementById("jump-ref-input");
      if (disc) {
        event.preventDefault();
        disc.open = true;
        refInput?.focus();
      }
    } else if (event.key === "/") {
      event.preventDefault();
      window.location.href = resolveSiteUrl("search/");
    } else if (event.key === "d") {
      document.getElementById("display-toggle")?.click();
    } else if (event.key === "t") {
      document.getElementById("theme-toggle")?.click();
    }
  });
}

function initJumpForm(jumpData) {
  const form = document.getElementById("jump-form");
  if (!form || jumpData.length === 0) {
    return;
  }

  const currentChapter = Number(document.documentElement.dataset.chapter || 0);
  const refInput = document.getElementById("jump-ref-input");
  const chapterSelect = document.getElementById("jump-chapter-select");
  const verseSelect = document.getElementById("jump-verse-select");
  const selectBtn = document.getElementById("jump-select-btn");
  const feedback = document.getElementById("jump-feedback");
  const disclosure = document.getElementById("jump-disclosure");

  const byChapter = new Map(jumpData.map((ch) => [ch.number, ch]));
  const readableNums = jumpData.map((ch) => ch.number).join(", ");

  const populateVerses = (chapterNum) => {
    const ch = byChapter.get(Number(chapterNum));
    if (!ch || !verseSelect) {
      return;
    }
    verseSelect.textContent = "";
    for (const verse of ch.verses) {
      const opt = document.createElement("option");
      opt.value = verse.anchor;
      opt.textContent = verse.label;
      verseSelect.appendChild(opt);
    }
  };

  chapterSelect?.addEventListener("change", () => {
    populateVerses(chapterSelect.value);
    if (refInput) refInput.value = "";
    if (feedback) feedback.textContent = "";
  });

  verseSelect?.addEventListener("change", () => {
    if (refInput) refInput.value = "";
    if (feedback) feedback.textContent = "";
  });

  const goToTarget = (chapterMeta, anchor) => {
    if (feedback) feedback.textContent = "";
    if (refInput) refInput.value = "";
    if (chapterMeta.number === currentChapter) {
      if (anchor) {
        const targetHash = `#${anchor}`;
        if (window.location.hash !== targetHash) {
          window.location.hash = targetHash;
        }
        const targetEl = syncTargetedVerse();
        targetEl?.scrollIntoView({ behavior: "auto", block: "start" });
      }
      if (disclosure) {
        disclosure.open = false;
      }
      return;
    }
    const baseTarget = resolveSiteUrl(chapterMeta.urlPath);
    window.location.href = anchor ? `${baseTarget}#${anchor}` : baseTarget;
  };

  const jumpFromSelects = () => {
    const selectedChapter = byChapter.get(Number(chapterSelect?.value));
    if (selectedChapter) {
      goToTarget(selectedChapter, verseSelect?.value || "");
    }
  };

  selectBtn?.addEventListener("click", jumpFromSelects);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const rawRef = (refInput?.value || "").trim();

    if (!rawRef) {
      jumpFromSelects();
      return;
    }

    const parsed = parseVerseWithinChapter(rawRef, currentChapter);
    if (!parsed) {
      feedback.textContent = `Reference "${rawRef}" is not valid. Use 9.2, 9.3b, ९.२, or v2 in this chapter.`;
      return;
    }

    const chapterMeta = byChapter.get(parsed.chapter);
    if (!chapterMeta) {
      feedback.textContent = `Chapter ${parsed.chapter} is not available yet. Readable chapters: ${readableNums}.`;
      return;
    }

    if (parsed.kind === "chapter") {
      goToTarget(chapterMeta, "");
      return;
    }

    const verseMatch = chapterMeta.verses.find(
      (v) => v.id === parsed.verseId || v.anchor === (parsed.verseAnchor || parsed.anchor)
    );
    if (!verseMatch) {
      feedback.textContent = `Verse ${parsed.verseId} is not available. Available verses in chapter ${chapterMeta.number}: ${chapterMeta.verseRange}.`;
      return;
    }

    if (parsed.kind === "line") {
      const lineMatch = (verseMatch.lines ?? []).find(
        (line) => line.id === parsed.lineId || line.anchor === parsed.anchor
      );
      if (!lineMatch) {
        const lineIds = (verseMatch.lines ?? []).map((l) => l.id).join(", ");
        feedback.textContent = `Line ${parsed.lineId} is not available. Available lines in verse ${verseMatch.id}: ${lineIds}.`;
        return;
      }
      goToTarget(chapterMeta, lineMatch.anchor);
      return;
    }

    goToTarget(chapterMeta, verseMatch.anchor);
  });
}

function getPlaceFromSegment(seg) {
  if (!seg) {
    return null;
  }
  const verseId = seg.dataset.verseId;
  const isContinuation = seg.classList.contains("verse-segment--continuation");
  if (isContinuation) {
    const firstLine = seg.querySelector(".sanskrit-line[id]");
    if (firstLine) {
      return {
        verseId: firstLine.dataset.lineId || verseId,
        anchor: firstLine.id
      };
    }
  }
  return {
    verseId,
    anchor: seg.id || seg.dataset.anchor
  };
}

function findVisiblePlaceOnPage({ preferLastAtBottom = false } = {}) {
  const segments = [...document.querySelectorAll(".verse-segment[data-verse-id]")];
  if (segments.length === 0) {
    return null;
  }

  const headerHeight = document.querySelector(".site-header-inner")?.getBoundingClientRect().height || 56;
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  const nearBottom =
    window.scrollY + viewportHeight >= document.documentElement.scrollHeight - 120;

  const visible = segments.filter((seg) => {
    const rect = seg.getBoundingClientRect();
    return rect.bottom > headerHeight + 8 && rect.top < viewportHeight - 16;
  });

  if (preferLastAtBottom || nearBottom) {
    if (visible.length > 0) {
      return getPlaceFromSegment(visible[visible.length - 1]);
    }
    return getPlaceFromSegment(segments[segments.length - 1]);
  }

  if (visible.length > 0) {
    const hash = window.location.hash.replace(/^#/, "");
    if (hash) {
      const visibleHashSeg = visible.find(
        (seg) => seg.id === hash || Boolean(seg.querySelector(`[id="${CSS.escape(hash)}"]`))
      );
      if (visibleHashSeg) {
        const rect = visibleHashSeg.getBoundingClientRect();
        if (rect.top >= headerHeight - 8 && rect.top <= viewportHeight * 0.45) {
          return getPlaceFromSegment(visibleHashSeg);
        }
      }
    }
    return getPlaceFromSegment(visible[0]);
  }

  let closestAbove = segments[0];
  for (const seg of segments) {
    if (seg.getBoundingClientRect().top <= headerHeight + 24) {
      closestAbove = seg;
    }
  }
  return getPlaceFromSegment(closestAbove);
}

function readValidSavedPlace(jumpData) {
  const raw = readStorage(STORAGE_KEYS.place);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    const chapter = jumpData.find((ch) => ch.number === Number(parsed.chapter));
    if (!chapter) {
      return null;
    }
    for (const verse of chapter.verses) {
      if (verse.anchor === parsed.anchor && verse.id === parsed.verseId) {
        return {
          chapter: chapter.number,
          verseId: verse.id,
          anchor: verse.anchor,
          url: `${resolveSiteUrl(chapter.urlPath)}#${verse.anchor}`
        };
      }
      for (const line of verse.lines ?? []) {
        if (line.anchor === parsed.anchor && line.id === parsed.verseId) {
          return {
            chapter: chapter.number,
            verseId: line.id,
            anchor: line.anchor,
            url: `${resolveSiteUrl(chapter.urlPath)}#${line.anchor}`
          };
        }
      }
    }
    return null;
  } catch (_) {
    return null;
  }
}

function initSavedPlace(jumpData) {
  const homeBanner = document.getElementById("saved-place-banner");
  const homeLink = document.getElementById("saved-place-link");
  const homeClear = document.getElementById("saved-place-clear");

  if (homeBanner && homeLink) {
    const saved = readValidSavedPlace(jumpData);
    if (saved) {
      homeLink.href = saved.url;
      homeLink.textContent = `Continue reading · ${saved.verseId} →`;
      homeBanner.hidden = false;
    }
    homeClear?.addEventListener("click", () => {
      removeStorage(STORAGE_KEYS.place);
      homeBanner.hidden = true;
      announce("Saved reading place removed.");
    });
  }

  const chapterNum = Number(document.documentElement.dataset.chapter || 0);
  if (!chapterNum) {
    return;
  }

  const displaySaveBtn = document.getElementById("save-place-btn");
  const footerSaveBtns = [...document.querySelectorAll("[data-save-place-trigger]")];
  const removeBtn = document.getElementById("remove-place-btn");
  const statusEl = document.getElementById("save-place-status");
  const footerStatusEl = document.getElementById("footer-save-status");

  const refreshPlaceUi = () => {
    const saved = readValidSavedPlace(jumpData);
    if (saved) {
      if (removeBtn) removeBtn.hidden = false;
      if (statusEl) statusEl.textContent = `Saved: ${saved.verseId}`;
      if (footerStatusEl) footerStatusEl.textContent = `Saved: ${saved.verseId}`;
    } else {
      if (removeBtn) removeBtn.hidden = true;
      if (statusEl) statusEl.textContent = "";
      if (footerStatusEl) footerStatusEl.textContent = "";
    }
  };

  refreshPlaceUi();

  const savePlace = (place) => {
    if (!place) {
      return;
    }
    const ok = writeStorage(
      STORAGE_KEYS.place,
      JSON.stringify({
        chapter: chapterNum,
        verseId: place.verseId,
        anchor: place.anchor
      })
    );
    if (ok) {
      refreshPlaceUi();
      announce(`Reading place saved at ${place.verseId}.`);
    }
  };

  displaySaveBtn?.addEventListener("click", () => {
    const target =
      capturedPlaceBeforeDisplay || findVisiblePlaceOnPage({ preferLastAtBottom: false });
    savePlace(target);
  });

  footerSaveBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = findVisiblePlaceOnPage({ preferLastAtBottom: true });
      savePlace(target);
    });
  });

  removeBtn?.addEventListener("click", () => {
    removeStorage(STORAGE_KEYS.place);
    refreshPlaceUi();
    announce("Saved reading place removed.");
  });
}

function init() {
  const jumpData = loadJumpData();
  initThemeControls();
  initDisplayPanel();
  initReadingPreferences();
  initOneShotLayerReveal();
  initHashTracking();
  initCopyButtons();
  initReadingProgress();
  initKeyboardShortcuts();
  initJumpForm(jumpData);
  initSavedPlace(jumpData);
  if (storageBlocked) {
    showStorageNotice();
  }
}

init();
