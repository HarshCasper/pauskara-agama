export default {
  eleventyComputed: {
    pageTitle: (data) => `Glossary · ${data.site.edition.work} · ${data.site.edition.section}`,
    pageDescription: (data) =>
      `Searchable Sanskrit, English, and Hindi philosophical glossary for the ${data.site.edition.work} ${data.site.edition.section}.`,
    canonicalUrl: (data) => data.site.canonicalUrlFor("/glossary/"),
    pageNoindex: (data) => Boolean(data.site.noindexSite || !data.site.glossary.available)
  }
};
