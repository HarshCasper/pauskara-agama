import { hydrateSearchIndex, runSearch } from "./search-core.js";

const PAGE_SIZE = 20;
const REVEAL_SESSION_KEY = "pa:reveal-once";

let hydratedIndex = null;
let inFlightIndexPromise = null;
let requestSeq = 0;
let lastQuery = "";
let allResults = [];
let visibleCount = PAGE_SIZE;
let isComposing = false;

function getBasePath() {
  return document.documentElement.dataset.basePath || "/";
}

function resolveUrl(urlPath) {
  const base = getBasePath();
  const clean = String(urlPath || "").replace(/^\/+/, "");
  return `${base}${clean}`;
}

function buildQueryUrl(query) {
  const url = new URL(window.location.href);
  if (query) {
    url.searchParams.set("q", query);
  } else {
    url.searchParams.delete("q");
  }
  return url.toString();
}

function getQueryFromLocation() {
  const params = new URLSearchParams(window.location.search);
  return (params.get("q") || "").trim();
}

function fetchSearchIndex() {
  if (hydratedIndex) {
    return Promise.resolve(hydratedIndex);
  }
  if (!inFlightIndexPromise) {
    const indexUrl = resolveUrl("search-index.json");
    inFlightIndexPromise = fetch(indexUrl, { headers: { Accept: "application/json" } })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return response.json();
      })
      .then((payload) => {
        hydratedIndex = hydrateSearchIndex(payload);
        return hydratedIndex;
      })
      .catch((error) => {
        inFlightIndexPromise = null;
        throw error;
      });
  }
  return inFlightIndexPromise;
}

function recordLayerRevealHint(result, href) {
  const targetLayer =
    result.layerKey === "note" && ["en", "hi"].includes(result.layerLang)
      ? result.layerLang
      : result.layerKey;
  if (!["iast", "hi", "en"].includes(targetLayer)) {
    return;
  }
  try {
    const targetUrl = new URL(href, window.location.origin);
    window.sessionStorage.setItem(
      REVEAL_SESSION_KEY,
      JSON.stringify({
        path: targetUrl.pathname.replace(/\/index\.html$/, "/"),
        layer: targetLayer,
        label: result.layerLabel
      })
    );
  } catch (_) {}
}

function syncCurrentQueryIntoHistory(query) {
  const nextUrl = buildQueryUrl(query);
  if (nextUrl !== window.location.href) {
    window.history.replaceState({ q: query }, "", nextUrl);
  }
}

function createSnippetElement(snippet, lang) {
  const p = document.createElement("p");
  p.className = "result-snippet";
  if (lang) {
    p.lang = lang;
  }
  if (snippet.before) {
    p.appendChild(document.createTextNode(snippet.before));
  }
  if (snippet.match) {
    const mark = document.createElement("mark");
    mark.textContent = snippet.match;
    p.appendChild(mark);
  }
  if (snippet.after) {
    p.appendChild(document.createTextNode(snippet.after));
  }
  return p;
}

function createResultItem(result, currentQuery) {
  const li = document.createElement("li");
  li.className = "search-result-item";
  const href = resolveUrl(result.url);

  const onNavigate = () => {
    syncCurrentQueryIntoHistory(currentQuery);
    recordLayerRevealHint(result, href);
  };

  const meta = document.createElement("div");
  meta.className = "result-meta";

  const citationLink = document.createElement("a");
  citationLink.className = "result-citation-link";
  citationLink.href = href;
  citationLink.textContent = result.rangeLabel
    ? `${result.citation} (${result.rangeLabel})`
    : result.citation;
  citationLink.addEventListener("click", onNavigate);
  meta.appendChild(citationLink);

  const sep = document.createElement("span");
  sep.className = "source-sep";
  sep.setAttribute("aria-hidden", "true");
  sep.textContent = "·";
  meta.appendChild(sep);

  const label = document.createElement("span");
  label.className = "result-layer";
  label.textContent = result.matchLabel || result.layerLabel;
  meta.appendChild(label);

  if (result.aiWorking) {
    const aiBadge = document.createElement("span");
    aiBadge.className = "ai-working-badge";
    aiBadge.textContent =
      result.layerLang === "hi"
        ? "AI-assisted working edition · एआई-सहायता प्राप्त कार्यशील संस्करण"
        : "AI-assisted working edition";
    meta.appendChild(aiBadge);
  }

  li.appendChild(meta);
  li.appendChild(createSnippetElement(result.snippet, result.layerLang));

  const chapterLine = document.createElement("p");
  chapterLine.className = "result-chapter-title";
  chapterLine.textContent = result.title;
  li.appendChild(chapterLine);

  const link = document.createElement("a");
  link.className = "result-link";
  link.href = href;
  link.textContent = result.ctaKind === "chapter" ? "Start chapter →" : "Read in context →";
  link.addEventListener("click", onNavigate);
  li.appendChild(link);

  return li;
}

function formatReferenceError(err) {
  if (err.code === "unavailable_chapter") {
    return `Chapter ${err.chapter} is not available yet. Readable chapters: ${err.availableChapters}.`;
  }
  if (err.code === "unavailable_line") {
    return `Line ${err.ref} is not available. Available lines in verse ${err.verseId}: ${err.availableLines}.`;
  }
  if (err.code === "unavailable_verse") {
    return `Verse ${err.ref} is not available. Available verses in chapter ${err.chapter}: ${err.availableRange}.`;
  }
  return "The requested reference could not be found.";
}

function renderList(listEl, moreRowEl, moreBtnEl, query) {
  listEl.textContent = "";
  const slice = allResults.slice(0, visibleCount);
  for (const item of slice) {
    listEl.appendChild(createResultItem(item, query));
  }
  const hasMore = allResults.length > visibleCount;
  moreRowEl.hidden = !hasMore;
  if (hasMore) {
    moreBtnEl.textContent = `Show more results (showing ${slice.length} of ${allResults.length})`;
  }
}

function initSearchPage() {
  const form = document.getElementById("search-form");
  const input = document.getElementById("search-input");
  const clearBtn = document.getElementById("search-clear");
  const statusEl = document.getElementById("search-status");
  const errorBox = document.getElementById("search-error");
  const errorMessage = document.getElementById("search-error-message");
  const retryBtn = document.getElementById("search-retry");
  const resultsEl = document.getElementById("search-results");
  const moreRow = document.getElementById("search-more-row");
  const moreBtn = document.getElementById("search-more-btn");

  if (!form || !input || !resultsEl) {
    return;
  }

  const updateClearVisibility = () => {
    if (clearBtn) {
      clearBtn.hidden = input.value.length === 0;
    }
  };

  const executeQuery = async (rawQuery, { historyMode = "replace" } = {}) => {
    requestSeq += 1;
    const seq = requestSeq;
    const query = String(rawQuery || "").trim();
    lastQuery = query;
    visibleCount = PAGE_SIZE;
    updateClearVisibility();

    if (historyMode === "push") {
      const nextUrl = buildQueryUrl(query);
      if (nextUrl !== window.location.href) {
        window.history.pushState({ q: query }, "", nextUrl);
      }
    } else if (historyMode === "replace") {
      syncCurrentQueryIntoHistory(query);
    }

    errorBox.hidden = true;

    if (!query) {
      allResults = [];
      resultsEl.textContent = "";
      moreRow.hidden = true;
      statusEl.textContent = "Enter a reference or term to search the available chapters.";
      return;
    }

    try {
      const indexData = await fetchSearchIndex();
      if (seq !== requestSeq) {
        return;
      }
      const outcome = runSearch(query, indexData);

      if (outcome.referenceError) {
        allResults = [];
        resultsEl.textContent = "";
        moreRow.hidden = true;
        statusEl.textContent = formatReferenceError(outcome.referenceError);
        return;
      }

      allResults = outcome.results;
      if (allResults.length === 0) {
        resultsEl.textContent = "";
        moreRow.hidden = true;
        statusEl.textContent = `No matches found for "${query}".`;
        return;
      }

      statusEl.textContent =
        allResults.length === 1 ? "1 result" : `${allResults.length} results`;
      renderList(resultsEl, moreRow, moreBtn, query);
    } catch (_) {
      if (seq !== requestSeq) {
        return;
      }
      allResults = [];
      resultsEl.textContent = "";
      moreRow.hidden = true;
      statusEl.textContent = "";
      errorMessage.textContent = "Could not load the search index.";
      errorBox.hidden = false;
    }
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    executeQuery(input.value, { historyMode: "push" });
  });

  input.addEventListener("compositionstart", () => {
    isComposing = true;
  });

  input.addEventListener("compositionend", () => {
    isComposing = false;
    executeQuery(input.value, { historyMode: "replace" });
  });

  input.addEventListener("input", () => {
    updateClearVisibility();
    if (!isComposing) {
      executeQuery(input.value, { historyMode: "replace" });
    }
  });

  clearBtn?.addEventListener("click", () => {
    input.value = "";
    executeQuery("", { historyMode: "push" });
    input.focus();
  });

  moreBtn?.addEventListener("click", () => {
    visibleCount += PAGE_SIZE;
    renderList(resultsEl, moreRow, moreBtn, lastQuery);
  });

  retryBtn?.addEventListener("click", () => {
    hydratedIndex = null;
    inFlightIndexPromise = null;
    executeQuery(input.value || lastQuery, { historyMode: "none" });
  });

  document.querySelectorAll(".search-example-link").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const example = link.dataset.query || "";
      input.value = example;
      executeQuery(example, { historyMode: "push" });
    });
  });

  window.addEventListener("popstate", () => {
    const q = getQueryFromLocation();
    input.value = q;
    executeQuery(q, { historyMode: "none" });
  });

  const initialQuery = getQueryFromLocation();
  if (initialQuery) {
    input.value = initialQuery;
    executeQuery(initialQuery, { historyMode: "none" });
  } else {
    updateClearVisibility();
  }
}

initSearchPage();
