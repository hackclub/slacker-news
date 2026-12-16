import type { APIRoute } from "astro";
import { getPosts } from "../../../lib/content";
import { getSlackColumns } from "../../../lib/indigest";
import {
  getSlackColumnHeadlines,
  MAX_HEADLINES_PER_SOURCE,
  MEMBERS_TICKER_SOURCE,
} from "../../../lib/ticker-headlines";

// The newswire renders article headlines with the page, then fetches each
// Slack column here so they stream in one by one as Indigest answers.
export const GET: APIRoute = async ({ params, locals }) => {
  if (params.column === MEMBERS_TICKER_SOURCE) {
    if (!locals.user) return new Response("Not found", { status: 404 });
    const headlines = (
      await getPosts({ includeProtected: true }).catch(() => [])
    )
      .filter((post) => post.membersOnly)
      .slice(0, MAX_HEADLINES_PER_SOURCE)
      .map((post) => ({
        title: post.title,
        href: post.url,
        date: post.date.getTime(),
      }));
    return Response.json(headlines, {
      headers: { "Cache-Control": "private, max-age=300" },
    });
  }
  const column = getSlackColumns().find(
    (candidate) => candidate.column === params.column,
  );
  if (!column || (column.authRequired && !locals.user)) {
    return new Response("Not found", { status: 404 });
  }

  const headlines = await getSlackColumnHeadlines(column).catch(() => []);
  return Response.json(headlines, {
    headers: {
      // Protected columns must not land in a shared cache.
      "Cache-Control": column.authRequired
        ? "private, max-age=300"
        : "public, max-age=300, s-maxage=300, stale-while-revalidate=600",
    },
  });
};
