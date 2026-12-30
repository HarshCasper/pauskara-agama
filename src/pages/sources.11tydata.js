export default {
  eleventyComputed: {
    pageTitle: (data) => `${data.site.ui.pages.sourcesTitle} | ${data.site.edition.work}`,
    pageDescription: () =>
      "Source bibliography, local edition identifier, pagination conventions, attribution, and corrections process for the Pauṣkara Āgama Vidyāpāda.",
    canonicalUrl: (data) => data.site.canonicalUrlFor("/sources/")
  }
};
