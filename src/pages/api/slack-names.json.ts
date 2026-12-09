import type { APIRoute } from "astro";
import { getSlackUserDisplayName } from "../../lib/slack-users";

// Display names for a handful of Slack users in one request. Comments show the
// name a message came with straight away, then ask here for the looked-up one,
// so they never wait for the lookups. The names are the same for every reader,
// so the answer is cached publicly.
const MAX_IDS = 50;

export const GET: APIRoute = async ({ url }) => {
  const ids = [
    ...new Set(
      (url.searchParams.get("ids") ?? "")
        .split(",")
        .filter((id) => /^[UW][A-Z0-9]+$/.test(id)),
    ),
  ]
    .sort()
    .slice(0, MAX_IDS);

  const entries = await Promise.all(
    ids.map(async (id) => [id, await getSlackUserDisplayName(id)] as const),
  );

  return Response.json(
    Object.fromEntries(entries.filter(([, name]) => name)),
    { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } },
  );
};
