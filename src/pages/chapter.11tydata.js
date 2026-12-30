export default {
  eleventyComputed: {
    pageTitle: (data) => data.chapter?.pageTitle ?? data.site.edition.work,
    pageDescription: (data) =>
      data.chapter?.metaDescription || data.site.adaptiveSiteDescription,
    canonicalUrl: (data) => data.chapter?.canonicalUrl || data.site.siteUrl,
    structuredData: (data) => {
      if (!data.chapter) {
        return null;
      }
      const inLanguage = ["sa", ...(data.chapter.capabilities?.availableTranslations ?? [])];
      const alternateName = [
        ...(data.chapter.aliases ?? []),
        ...(data.chapter.originalHeading?.sa ? [data.chapter.originalHeading.sa] : [])
      ];
      return {
        "@context": "https://schema.org",
        "@type": "Chapter",
        name: data.chapter.workingTitle,
        ...(alternateName.length > 0 ? { alternateName } : {}),
        ...(data.chapter.isAiWorking
          ? { creativeWorkStatus: "AI-assisted working edition (human scholarly review pending; readings may change)" }
          : {}),
        inLanguage,
        position: data.chapter.number,
        isPartOf: {
          "@type": "Book",
          name: `${data.site.edition.work} · ${data.site.edition.section}`,
          alternateName: data.site.chapterMap?.titleAliases ?? [],
          url: data.site.siteUrl
        },
        url: data.chapter.canonicalUrl,
        description: data.chapter.metaDescription || data.site.adaptiveSiteDescription
      };
    }
  }
};
