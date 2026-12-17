const MEDIA_PATH = /(["'(])\/_emdash\/api\/media\//g;

/** Point the CMS's root-relative media paths at `origin`, so they load from another site. */
export function absoluteMediaUrls(text: string, origin: string | undefined): string {
  if (!origin) return text;
  const base = origin.replace(/\/+$/, "");
  return text.replace(MEDIA_PATH, `$1${base}/_emdash/api/media/`);
}
