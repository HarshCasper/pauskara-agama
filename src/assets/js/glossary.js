import { normalizeSearchKey } from "./text-utils.js";

function initGlossary() {
  const input = document.getElementById("glossary-input");
  const clearBtn = document.getElementById("glossary-clear");
  const statusEl = document.getElementById("glossary-status");
  const list = document.getElementById("glossary-list");
  if (!input || !list) {
    return;
  }

  const form = document.getElementById("glossary-filter-form");
  form?.addEventListener("submit", (event) => event.preventDefault());

  const chips = [...document.querySelectorAll("[data-glossary-chapter]")];
  const items = [...list.querySelectorAll(".glossary-entry")].map((el) => ({
    el,
    chapters: (el.dataset.chapters || "").split(",").filter(Boolean),
    saKey: normalizeSearchKey(el.dataset.searchSa || ""),
    latinKey: normalizeSearchKey(el.dataset.searchLatin || ""),
    hiKey: normalizeSearchKey(el.dataset.searchHi || "")
  }));

  let activeChapter = "all";
  let isComposing = false;

  const params = new URLSearchParams(window.location.search);
  const initialQ = (params.get("q") || "").trim();
  const initialCh = (params.get("ch") || "").trim();
  if (initialQ) {
    input.value = initialQ;
  }
  if (initialCh && chips.some((c) => c.dataset.glossaryChapter === initialCh)) {
    activeChapter = initialCh;
  }

  const syncChipState = () => {
    for (const chip of chips) {
      const selected = chip.dataset.glossaryChapter === activeChapter;
      chip.classList.toggle("is-active", selected);
      chip.setAttribute("aria-pressed", String(selected));
    }
  };

  const applyFilter = () => {
    const raw = input.value.trim();
    const key = normalizeSearchKey(raw);
    const tokens = key ? key.split(/\s+/).filter(Boolean) : [];
    if (clearBtn) {
      clearBtn.hidden = !raw;
    }

    let visible = 0;
    for (const item of items) {
      const chMatch = activeChapter === "all" || item.chapters.includes(activeChapter);
      let textMatch = true;
      if (tokens.length > 0) {
        const combined = `${item.saKey} ${item.latinKey} ${item.hiKey}`;
        textMatch = tokens.every((tok) => combined.includes(tok));
      }
      const show = chMatch && textMatch;
      item.el.hidden = !show;
      if (show) {
        visible += 1;
      }
    }

    if (statusEl) {
      const total = items.length;
      const chNote = activeChapter === "all" ? "" : ` in Chapter ${activeChapter}`;
      statusEl.textContent = raw
        ? `Showing ${visible} of ${total} terms matching "${raw}"${chNote}`
        : `Showing ${visible} of ${total} terms${chNote}`;
    }
  };

  syncChipState();
  applyFilter();

  input.addEventListener("compositionstart", () => {
    isComposing = true;
  });
  input.addEventListener("compositionend", () => {
    isComposing = false;
    applyFilter();
  });
  input.addEventListener("input", () => {
    if (!isComposing) {
      applyFilter();
    }
  });

  clearBtn?.addEventListener("click", () => {
    input.value = "";
    applyFilter();
    input.focus();
  });

  for (const chip of chips) {
    chip.addEventListener("click", () => {
      activeChapter = chip.dataset.glossaryChapter || "all";
      syncChipState();
      applyFilter();
    });
  }
}

initGlossary();
