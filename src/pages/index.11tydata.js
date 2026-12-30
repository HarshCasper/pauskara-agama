export default {
  eleventyComputed: {
    pageTitle: (data) => `${data.site.edition.work} · ${data.site.edition.section}`,
    pageDescription: (data) => data.site.adaptiveSiteDescription,
    canonicalUrl: (data) => data.site.canonicalUrlFor("/"),
    structuredData: (data) => ({
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: `${data.site.edition.work} · ${data.site.edition.section}`,
      alternateName: data.site.chapterMap?.titleAliases ?? [],
      ...(data.site.hasAiWorkingChapters
        ? { creativeWorkStatus: "Includes AI-assisted working edition chapters (human scholarly review pending; readings may change)" }
        : {}),
      inLanguage: ["sa", "en", "hi"],
      about: ["Śaiva Siddhānta", "Śaiva Āgama", "Pauṣkara Āgama"],
      url: data.site.siteUrl,
      description: data.site.adaptiveSiteDescription
    })
  }
};
