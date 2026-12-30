export default {
  eleventyComputed: {
    pageTitle: (data) => `Search | ${data.site.edition.work} · ${data.site.edition.section}`,
    pageDescription: () =>
      "Search chapters, verse and line references, Devanagari terms, and translations in the Pauṣkara Āgama Vidyāpāda.",
    canonicalUrl: (data) => data.site.canonicalUrlFor("/search/")
  }
};
