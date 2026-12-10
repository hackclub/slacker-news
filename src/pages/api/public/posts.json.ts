/**
 * The published posts, for another site to show beside its own. The contract
 * is written out in `src/lib/remote-content.ts` (version 1); the site that
 * reads this keeps working, on its own posts, when this endpoint is down.
 *
 * Each field is copied by name, so a field added to a post later is not
 * served until someone adds it here. Members-only posts are never served, and
 * drafts are not either: the CMS only lists published posts to a reader who
 * is not signed in.
 */
import type { APIRoute } from "astro";
import mdxRenderer from "@astrojs/mdx/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { cmsEnabled, loadChangelogs, loadPosts } from "#content-source";
import { CONTRACT_VERSION } from "../../../lib/remote-content";

export const prerender = false;

const CACHE_MS = 60_000;
let cached: { at: number; body: string } | undefined;

async function build(): Promise<string> {
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/mdx", renderer: mdxRenderer });
  const entries = (await loadPosts()).filter((e) => !e.data.membersOnly);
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
        body: entry.body,
        html: await container.renderToString(Content),
      });
    } catch (error) {
      // One post that will not render must not take the others with it.
      console.warn(`public posts: skipped ${entry.id}: ${error}`);
    }
  }
  // Long-form changelogs go in the same list, under `changelogs/`. A changelog
  // with no text is one of the short entries kept in a data file, not an
  // article, so it is left out.
  for (const entry of (await loadChangelogs()).filter((e) => e.body.trim())) {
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
        body: entry.body,
        html: await container.renderToString(Content),
      });
    } catch (error) {
      console.warn(`public posts: skipped changelog ${entry.id}: ${error}`);
    }
  }
  return JSON.stringify({ version: CONTRACT_VERSION, posts });
}

export const GET: APIRoute = async () => {
  if (!cmsEnabled) return new Response("Not found", { status: 404 });
  if (!cached || Date.now() - cached.at > CACHE_MS) {
    cached = { at: Date.now(), body: await build() };
  }
  return new Response(cached.body, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, s-maxage=60, stale-while-revalidate=600",
    },
  });
};
