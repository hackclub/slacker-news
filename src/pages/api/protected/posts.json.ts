/**
 * The published members-only posts, for the public site to show to its
 * signed-in readers. Same shape as /api/public/posts.json, without changelogs.
 *
 * Only a caller holding CMS_PROTECTED_TOKEN gets them, as
 * `Authorization: Bearer <token>`. With the token unset this answers 404, so
 * nothing is served until both sides are configured. The answer is never
 * stored by a shared cache.
 */
import type { APIRoute } from "astro";
import { cmsEnabled } from "#content-source";
import { bearerMatches } from "../../../lib/bearer";
import { buildServedPosts } from "../../../lib/served-posts";

export const prerender = false;

const CACHE_MS = 60_000;
let cached: { at: number; body: string } | undefined;

const PRIVATE = { "cache-control": "private, no-store" };

export const GET: APIRoute = async ({ request }) => {
  const token = process.env.CMS_PROTECTED_TOKEN;
  if (!cmsEnabled || !token)
    return new Response("Not found", { status: 404, headers: PRIVATE });
  if (!bearerMatches(request.headers.get("authorization"), token)) {
    return new Response("Unauthorized", { status: 401, headers: PRIVATE });
  }
  if (!cached || Date.now() - cached.at > CACHE_MS) {
    cached = {
      at: Date.now(),
      body: await buildServedPosts((e) => e.data.membersOnly === true, false),
    };
  }
  return new Response(cached.body, {
    headers: { "content-type": "application/json; charset=utf-8", ...PRIVATE },
  });
};
