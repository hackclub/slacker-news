import type { APIContext } from "astro";
import { defineMiddleware } from "astro:middleware";
import { cmsEnabled } from "#content-source";
import { submitterGate } from "#submitter-gate";
import { hackClubOnly } from "./cms/hackclub-auth/only";
import { getAuth } from "./lib/auth";
import { LOGGED_IN_COOKIE } from "./lib/comments";

// Slack posts its button clicks here as a form, with no Origin header, and
// proves who it is with a signature (src/pages/api/slack/interactions.ts).
const SLACK_INTERACTIONS = "/api/slack/interactions";

/**
 * Behind a proxy that ends TLS (Orchard), the server sees http://host while
 * the browser sends `Origin: https://host`, so `url.origin` never matches and
 * every form-like request fails: deleting a post (a DELETE with no body) and
 * uploading a picture. The origin the browser used is the proxy's forwarded
 * scheme and the Host header. A page on another site cannot make a browser send
 * this site's Origin, so accepting it is as safe as the exact match.
 */
function sameSite({ request, url }: APIContext): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  if (origin === url.origin) return true;
  const host = request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  return Boolean(host && proto && origin === `${proto}://${host}`);
}

/**
 * Astro's own check, which this takes over so that one route can be left out:
 * a form posted from another site is refused.
 */
function crossSiteForm(context: APIContext): Response | undefined {
  const { request, url } = context;
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  if (url.pathname === SLACK_INTERACTIONS) return;
  if (sameSite(context)) return;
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

  const response = await next();

  // Finishing the OAuth login is the moment a reader becomes logged in. Mark
  // it, so prerendered pages can show "Log out" without waiting for comments.
  const startedSession = response.headers
    .getSetCookie()
    .some((cookie) => /session_token=[^;]/.test(cookie));
  if (
    context.url.pathname.startsWith("/api/auth/callback/") &&
    startedSession
  ) {
    const marked = new Response(response.body, response);
    marked.headers.append(
      "Set-Cookie",
      `${LOGGED_IN_COOKIE}=1; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax${
        import.meta.env.PROD ? "; Secure" : ""
      }`,
    );
    return marked;
  }
  return response;
});
