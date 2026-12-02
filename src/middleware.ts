import type { APIContext } from "astro";
import { defineMiddleware } from "astro:middleware";
import { cmsEnabled } from "#content-source";
import { submitterGate } from "#submitter-gate";
import { hackClubOnly } from "./cms/hackclub-auth/only";
import { getAuth } from "./lib/auth";

// Slack posts its button clicks here as a form, with no Origin header, and
// proves who it is with a signature (src/pages/api/slack/interactions.ts).
const SLACK_INTERACTIONS = "/api/slack/interactions";

/**
 * Astro's own check, which this takes over so that one route can be left out:
 * a form posted from another site is refused.
 */
function crossSiteForm(context: APIContext): Response | undefined {
  const { request, url } = context;
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  if (url.pathname === SLACK_INTERACTIONS) return;
  if (request.headers.get("origin") === url.origin) return;
  const type = request.headers.get("content-type");
  const form =
    !type ||
    /application\/x-www-form-urlencoded|multipart\/form-data|text\/plain/i.test(
      type,
    );
  if (form)
    return new Response(
      `Cross-site ${request.method} form submissions are forbidden`,
      {
        status: 403,
      },
    );
}

export const onRequest = defineMiddleware(async (context, next) => {
  if (!context.isPrerendered) {
    const refused = crossSiteForm(context);
    if (refused) return refused;
  }

  // EmDash's own middleware has already signed its user in for these routes,
  // and it keeps that user in `locals.user` too. Leave it alone.
  if (context.url.pathname.startsWith("/_emdash/")) {
    if (!cmsEnabled) return next();
    // Then, for people below Editor, only their own articles.
    const refused = hackClubOnly(context);
    if (refused) return refused;
    return submitterGate(context, next);
  }

  if (context.isPrerendered) {
    context.locals.user = null;
    context.locals.session = null;
    return next();
  }

  const session = await getAuth().api.getSession({
    headers: context.request.headers,
  });

  context.locals.user = session?.user ?? null;
  context.locals.session = session?.session ?? null;
  return next();
});
