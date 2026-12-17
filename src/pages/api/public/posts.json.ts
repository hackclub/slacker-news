/**
 * The published posts, for another site to show beside its own. The contract
 * is written out in `src/lib/remote-content.ts` (version 1); the site that
 * reads this keeps working, on its own posts, when this endpoint is down.
 *
 * Each field is copied by name, so a field added to a post later is not
 * served until someone adds it here. Members-only posts are never served
 * here (the site reads them from /api/protected/posts.json), and drafts are
 * not either: the CMS only lists published posts to a reader who is not
 * signed in.
 */
import type { APIRoute } from "astro";
import { cmsEnabled } from "#content-source";
import { buildServedPosts } from "../../../lib/served-posts";

export const prerender = false;

const CACHE_MS = 60_000;
let cached: { at: number; body: string } | undefined;

export const GET: APIRoute = async () => {
  if (!cmsEnabled) return new Response("Not found", { status: 404 });
  if (!cached || Date.now() - cached.at > CACHE_MS) {
    cached = {
      at: Date.now(),
      body: await buildServedPosts((e) => !e.data.membersOnly),
    };
  }
  return new Response(cached.body, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, s-maxage=60, stale-while-revalidate=600",
    },
  });
};
