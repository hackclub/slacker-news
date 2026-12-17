/** Posts rendered for another site, as `src/lib/remote-content.ts` (version 1) reads them. */
import mdxRenderer from "@astrojs/mdx/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { loadChangelogs, loadPosts } from "#content-source";
import { absoluteMediaUrls } from "./media-urls";
import { CONTRACT_VERSION } from "./remote-content";

/**
 * The posts `keep` lets through, rendered in the version 1 contract. Long-form
 * changelogs go in too unless `changelogs` is false.
 */
export async function buildServedPosts(
  keep: (entry: { data: { membersOnly?: boolean } }) => boolean,
  changelogs = true,
): Promise<string> {
  const origin = process.env.EMDASH_SITE_URL;
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/mdx", renderer: mdxRenderer });
  const entries = (await loadPosts()).filter(keep);
  const posts = [];
  for (const entry of entries) {
    try {
      const { Content } = await entry.render();
      posts.push({
        id: entry.id,
        title: entry.data.title,
        date: entry.data.date.toISOString(),
        author: entry.data.author,
        authorSlackIds: entry.data.authorSlackIds,
        excerpt: entry.data.excerpt,
        frontPagePreview: entry.data.frontPagePreview,
        responseTo: entry.data.responseTo,
        followUpTo: entry.data.followUpTo,
        series: entry.data.series,
        body: absoluteMediaUrls(entry.body, origin),
        html: absoluteMediaUrls(await container.renderToString(Content), origin),
      });
    } catch (error) {
      // One post that will not render must not take the others with it.
      console.warn(`public posts: skipped ${entry.id}: ${error}`);
    }
  }
  // Long-form changelogs go in the same list, under `changelogs/`. A changelog
  // with no text is one of the short entries kept in a data file, not an
  // article, so it is left out.
  const longChangelogs = changelogs
    ? (await loadChangelogs()).filter((e) => e.body.trim())
    : [];
  for (const entry of longChangelogs) {
    try {
      const { Content } = await entry.render();
      posts.push({
        id: `changelogs/${entry.id}`,
        title: entry.data.title,
        date: entry.data.date.toISOString(),
        author: entry.data.author,
        authorSlackIds: entry.data.authorSlackIds,
        excerpt: entry.data.excerpt,
        responseTo: entry.data.responseTo,
        followUpTo: entry.data.followUpTo,
        body: absoluteMediaUrls(entry.body, origin),
        html: absoluteMediaUrls(await container.renderToString(Content), origin),
      });
    } catch (error) {
      console.warn(`public posts: skipped changelog ${entry.id}: ${error}`);
    }
  }
  return JSON.stringify({ version: CONTRACT_VERSION, posts });
}
