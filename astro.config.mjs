import { defineConfig } from "astro/config";
import node from "@astrojs/node";
import vercel from "@astrojs/vercel";
import mdx from "@astrojs/mdx";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { legacyRedirects } from "./src/data/legacy-redirects.mjs";

export default defineConfig({
  site: "https://news.hackclub.com",
  output: "server",
  adapter: process.env.VERCEL ? vercel() : node({ mode: "standalone" }),
  server: { port: 4000 },
  markdown: {
    remarkPlugins: [[remarkMath, { singleDollarTextMath: false }]],
    rehypePlugins: [rehypeKatex],
  },
  integrations: [mdx()],
  // Needed for src/lib/story-prefetch.ts, which decides itself which links to
  // fetch early. No link opts in to Astro's own strategies.
  prefetch: { prefetchAll: false },
  image: {
    domains: ["cdn.hackclub.com", "user-cdn.hackclub-assets.com"],
  },
  redirects: legacyRedirects,
  // sanitize-html is CommonJS and requires htmlparser2, which is ES-only.
  // Vercel's Node cannot require() an ES module, so bundle both instead of
  // leaving them to load at run time.
  vite: {
    ssr: {
      noExternal: [
        "sanitize-html",
        "htmlparser2",
        "domhandler",
        "domutils",
        "dom-serializer",
        "domelementtype",
        "entities",
        "parse-srcset",
        "deepmerge",
        "is-plain-object",
      ],
    },
  },
});
