import type { APIRoute } from "astro";
import { getComments } from "../../lib/comments";

// Comment counts for many articles in one request, so the homepage asks once
// instead of once per card. Only numbers are returned, the same for every
// reader, so the response is cached publicly; a stale copy is served while a
// fresh one loads.
const MAX_KEYS = 40;

export const GET: APIRoute = async ({ url }) => {
  const keys = [
    ...new Set(
      (url.searchParams.get("keys") ?? "")
        .split(",")
        .filter((key) => key.startsWith("/") && !key.startsWith("//")),
    ),
  ].slice(0, MAX_KEYS);

  const entries = await Promise.all(
    keys.map(async (key) => {
      const result = await getComments(key);
      const count = result.status === "ok" && result.card ? result.comments.length : 0;
      return [key, count] as const;
    }),
  );

  return Response.json(Object.fromEntries(entries), {
    headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400" },
  });
};
