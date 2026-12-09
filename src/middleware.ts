import { defineMiddleware } from "astro:middleware";
import { getAuth } from "./lib/auth";
import { LOGGED_IN_COOKIE } from "./lib/comments";

export const onRequest = defineMiddleware(async (context, next) => {
  if (context.isPrerendered) {
    context.locals.user = null;
    context.locals.session = null;
    return next();
  }

  // A reader with no cookies has no session, so skip the lookup (and setting
  // the auth up at all) for them.
  const session = context.request.headers.get("cookie")
    ? await getAuth().api.getSession({ headers: context.request.headers })
    : null;

  context.locals.user = session?.user ?? null;
  context.locals.session = session?.session ?? null;

  const response = await next();

  // Finishing the OAuth login is the moment a reader becomes logged in. Mark
  // it, so prerendered pages can show "Log out" without waiting for comments.
  const startedSession = response.headers
    .getSetCookie()
    .some((cookie) => /session_token=[^;]/.test(cookie));
  if (
    context.url.pathname.startsWith("/api/auth/oauth2/callback/") &&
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
