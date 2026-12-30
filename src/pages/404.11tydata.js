export default {
  eleventyComputed: {
    pageTitle: (data) => `${data.site.ui.pages.notFoundTitle} | ${data.site.edition.work}`,
    pageDescription: () =>
      "The requested page could not be found in the Pauṣkara Āgama Vidyāpāda reader."
  }
};
