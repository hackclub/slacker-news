/**
 * Asks the public site to rebuild after a post is published or taken down.
 *
 * The public site builds its story pages at deploy time, so a post reaches
 * its own page with the next deploy. `SITE_DEPLOY_HOOK_URL` is a Vercel deploy
 * hook. Unset, nothing happens. Several changes close together become one
 * request, and a failed request is logged and dropped: publishing in the CMS
 * must never fail because the site could not be told.
 */

type Options = {
  url?: string;
  fetch?: typeof fetch;
  delayMs?: number;
  warn?: (message: string) => void;
};

/**
 * Longer than the 60 s the public posts list is kept for (src/pages/api/public/
 * posts.json.ts), so the build that follows a publish reads a list that has it.
 */
const DEFAULT_DELAY_MS = 75_000;

export function siteRebuilder(options: Options = {}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const warn = options.warn ?? ((m: string) => console.warn(m));

  async function send(url: string) {
    try {
      const response = await (options.fetch ?? fetch)(url, {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok)
        warn(`Site rebuild request failed: HTTP ${response.status}`);
    } catch (error) {
      warn(`Site rebuild request failed: ${error}`);
    }
  }

  return function requestRebuild(): boolean {
    const url = options.url ?? process.env.SITE_DEPLOY_HOOK_URL;
    if (!url) return false;
    if (timer) return true;
    timer = setTimeout(() => {
      timer = undefined;
      void send(url);
    }, options.delayMs ?? DEFAULT_DELAY_MS);
    // Do not keep a process alive just for this.
    (timer as { unref?: () => void }).unref?.();
    return true;
  };
}

export const requestSiteRebuild = siteRebuilder();
