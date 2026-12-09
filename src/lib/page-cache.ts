// Pages that differ only for signed-in readers (they show the protected
// columns) may be shared from the CDN for everyone else. The response varies
// on Cookie, so a signed-in reader's cookie never matches the copy kept for
// readers without one; and a page rendered for a signed-in reader is marked
// private, so it is never stored at all. Readers who send no cookies, which is
// nearly everyone who is signed out, share a single copy.
//
// A copy is fresh for a minute and may be served stale for ten more while a
// new one is built, so a page is at most about eleven minutes behind.
export function cacheForSignedOutReaders(
  response: { headers: Headers },
  user: unknown,
): void {
  response.headers.set("Vary", "Cookie");
  response.headers.set(
    "Cache-Control",
    user
      ? "private, no-store"
      : "public, s-maxage=60, stale-while-revalidate=600",
  );
}
