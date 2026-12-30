export default {
  eleventyComputed: {
    permalink: (data) => (data.site?.isRelease ? "/sitemap.xml" : false)
  }
};
