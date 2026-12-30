export default {
  eleventyComputed: {
    pageTitle: (data) => `${data.site.ui.pages.aboutTitle} | ${data.site.edition.work}`,
    pageDescription: () =>
      "Scope, editorial method, review workflow, IAST explanation, and design credits for the Pauṣkara Āgama Vidyāpāda digital reader.",
    canonicalUrl: (data) => data.site.canonicalUrlFor("/about/")
  }
};
