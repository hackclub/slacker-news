/**
 * Posts published in the CMS, read over HTTP and shown beside the posts in
 * the repository.
 *
 * The site never depends on the CMS. With `CMS_CONTENT_URL` unset nothing here
 * runs. With it set, every failure (CMS down, slow, wrong answer, bad entry)
 * ends in "no remote posts", so the site shows exactly what the repository
 * holds. Nothing in this file throws.
 *
 * The contract, version 1, is `GET <CMS_CONTENT_URL>/api/public/posts.json`:
 *
 *   { "version": 1, "posts": [ { "id": "news/my-post", "title": "...",
 *     "date": "2026-12-01T00:00:00.000Z", "author": "Name" | ["A", "B"],
 *     "authorSlackIds": ["U123"], "excerpt": "...", "frontPagePreview": "...",
 *     "responseTo": "news/x", "followUpTo": ["news/y"], "series": "Name",
 *     "body": "text the excerpts are cut from", "html": "the rendered post" } ] }
 *
 * An id under `changelogs/` is a long-form changelog, not a post.
 *
 * Members-only posts come the same way from `/api/protected/posts.json`, which
 * answers only with `Authorization: Bearer <CMS_PROTECTED_TOKEN>`. Without
 * that token set, none are read.
 *
 * Only published posts are served. Entries that break the contract are
 * dropped one by one; the rest still show.
 */
import sanitizeHtml from "sanitize-html";

export const CONTRACT_VERSION = 1;

/** The post a remote entry stands in for, shaped like a content-collection entry. */
export type RemoteEntry = {
  id: string;
  data: {
    id?: string;
    title: string;
    date: Date;
    author?: string | string[];
    excerpt?: string;
    frontPagePreview?: string;
    responseTo?: string | string[];
    followUpTo?: string | string[];
    series?: string;
  };
  body: string;
  /** The post, already rendered and sanitised. */
  html: string;
  authorSlackIds?: string[];
  /** Read from the protected endpoint: only for signed-in readers. */
  membersOnly?: true;
};

const YOUTUBE = ["www.youtube.com", "www.youtube-nocookie.com"];
const ID = /^(essays|news|opinion|changelogs)\/[a-z0-9][a-z0-9-]{0,120}$/;
const MAX_POSTS = 2000;
const MAX_BYTES = 8 * 1024 * 1024;

const str = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.length <= max ? value : undefined;

function names(value: unknown): string | string[] | undefined {
  if (typeof value === "string") return str(value, 200);
  if (Array.isArray(value) && value.length <= 20) {
    const all = value.map((v) => str(v, 200));
    if (all.every((v): v is string => v !== undefined)) return all;
  }
  return undefined;
}

/** What a CMS post may contain: prose, images, embeds from YouTube, and what KaTeX draws. */
export function cleanHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      "img",
      "figure",
      "figcaption",
      "iframe",
      "span",
      "h1",
      "h2",
      "details",
      "summary",
      "math",
      "semantics",
      "mrow",
      "mi",
      "mo",
      "mn",
      "msup",
      "msub",
      "mfrac",
      "annotation",
    ],
    allowedAttributes: {
      "*": ["class", "id", "aria-hidden", "title"],
      a: ["href", "name", "target", "rel"],
      img: ["src", "srcset", "alt", "width", "height", "loading"],
      iframe: ["src", "width", "height", "allowfullscreen", "title"],
      span: ["style"],
      math: ["xmlns"],
    },
    allowedStyles: {
      span: {
        height: [/^-?[\d.]+em$/],
        "vertical-align": [/^-?[\d.]+em$/],
        "margin-left": [/^-?[\d.]+em$/],
        "margin-right": [/^-?[\d.]+em$/],
        top: [/^-?[\d.]+em$/],
        width: [/^-?[\d.]+em$/],
        "min-width": [/^-?[\d.]+em$/],
      },
    },
    allowedSchemes: ["https", "http", "mailto"],
    allowedIframeHostnames: YOUTUBE,
    // An iframe from any other host is removed whole, not left empty.
    exclusiveFilter: (frame) => {
      if (frame.tag !== "iframe") return false;
      try {
        const url = new URL(frame.attribs.src ?? "");
        // Only the player (/embed/…), not any other page on those hosts.
        return (
          url.protocol !== "https:" ||
          !YOUTUBE.includes(url.hostname) ||
          !url.pathname.startsWith("/embed/")
        );
      } catch {
        return true;
      }
    },
    transformTags: {
      a: (tag, attribs) => ({
        tagName: tag,
        attribs: attribs.href?.startsWith("http")
          ? { ...attribs, rel: "noopener noreferrer" }
          : attribs,
      }),
    },
  });
}

/** Keeps the valid entries of a response. Never throws. */
export function parseRemotePosts(json: unknown): RemoteEntry[] {
  if (typeof json !== "object" || json === null) return [];
  const { version, posts } = json as { version?: unknown; posts?: unknown };
  if (version !== CONTRACT_VERSION || !Array.isArray(posts)) return [];
  const seen = new Set<string>();
  const entries: RemoteEntry[] = [];
  for (const raw of posts.slice(0, MAX_POSTS)) {
    if (typeof raw !== "object" || raw === null) continue;
    const post = raw as Record<string, unknown>;
    const id = str(post.id, 140);
    const title = str(post.title, 300);
    const html = str(post.html, 2_000_000);
    const body = str(post.body, 2_000_000);
    const date = new Date(String(post.date));
    if (!id || !ID.test(id) || seen.has(id)) continue;
    if (!title?.trim() || html === undefined || body === undefined) continue;
    if (Number.isNaN(date.getTime())) continue;
    seen.add(id);
    const slackIds = Array.isArray(post.authorSlackIds)
      ? post.authorSlackIds.map((v) => str(v, 40) ?? "")
      : undefined;
    entries.push({
      id,
      data: {
        title,
        date,
        author: names(post.author),
        excerpt: str(post.excerpt, 1000),
        frontPagePreview: str(post.frontPagePreview, 4000),
        responseTo: names(post.responseTo),
        followUpTo: names(post.followUpTo),
        series: str(post.series, 200)?.trim() || undefined,
      },
      body,
      html: cleanHtml(html),
      authorSlackIds: slackIds?.length ? slackIds : undefined,
    });
  }
  return entries;
}

/**
 * Which CMS posts to show. By default only ones the repository does not have:
 * a post that exists as a file keeps its file, so turning the CMS on changes
 * nothing about published articles. Set `CMS_OVERRIDE_FILES=1` and a CMS post
 * replaces the file with the same id.
 */
export function selectRemote(
  remote: RemoteEntry[],
  fileIds: Iterable<string>,
  override = process.env.CMS_OVERRIDE_FILES === "1",
): RemoteEntry[] {
  if (override) return remote;
  const files = new Set(fileIds);
  return remote.filter((entry) => !files.has(entry.id));
}

export type RemoteOptions = {
  url?: string;
  /** Where the posts are, under `url`. */
  path?: string;
  /** Sent as a bearer token. When given and empty, nothing is fetched. */
  token?: () => string | undefined;
  /** Fetch implementation, for tests. */
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  /** How long an answer is used before asking again. After that it is still
   * used while the new one loads. */
  freshMs?: number;
  /** How long to leave the CMS alone after a failure. */
  backoffMs?: number;
  warn?: (message: string) => void;
};

/** A client with its own memory: the last good answer, and when it last failed. */
export function remotePosts(options: RemoteOptions = {}) {
  let lastGood: { at: number; posts: RemoteEntry[] } | undefined;
  let failedAt: number | undefined;
  let inFlight: Promise<RemoteEntry[]> | undefined;

  const url = () => options.url ?? process.env.CMS_CONTENT_URL;
  const now = () => (options.now ?? Date.now)();
  const warn = options.warn ?? ((m: string) => console.warn(m));

  async function load(base: string, token?: string): Promise<RemoteEntry[]> {
    const timeoutMs =
      options.timeoutMs ?? Number(process.env.CMS_CONTENT_TIMEOUT_MS || 2500);
    const response = await (options.fetch ?? fetch)(
      `${base.replace(/\/+$/, "")}${options.path ?? "/api/public/posts.json"}`,
      {
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        // A members-only answer must never be kept by a cache on the way.
        ...(token ? { cache: "no-store" as const } : {}),
      },
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > MAX_BYTES) throw new Error("response too large");
    const entries = parseRemotePosts(JSON.parse(text));
    return token
      ? entries.map((entry) => ({ ...entry, membersOnly: true as const }))
      : entries;
  }

  return async function get(): Promise<RemoteEntry[]> {
    const base = url();
    if (!base) return [];
    const token = options.token?.();
    if (options.token && !token) return [];
    const t = now();
    const freshMs = options.freshMs ?? 60_000;
    const backoffMs = options.backoffMs ?? 30_000;
    if (lastGood && t - lastGood.at < freshMs) return lastGood.posts;
    if (failedAt !== undefined && t - failedAt < backoffMs) {
      return lastGood?.posts ?? [];
    }
    const refresh = (inFlight ??= load(base, token)
      .then((posts) => {
        lastGood = { at: now(), posts };
        failedAt = undefined;
        return posts;
      })
      .catch((error) => {
        failedAt = now();
        warn(
          `CMS content unavailable, using the repository only: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return lastGood?.posts ?? [];
      })
      .finally(() => {
        inFlight = undefined;
      }));
    // Once there is an answer, an old one is used while a new one loads, so a
    // reader never waits on the CMS after the first request.
    return lastGood ? lastGood.posts : refresh;
  };
}

/** The client the site uses. */
export const getRemotePosts = remotePosts();

/** The members-only posts. Callers show them only to signed-in readers. */
export const getRemoteProtectedPosts = remotePosts({
  path: "/api/protected/posts.json",
  token: () => process.env.CMS_PROTECTED_TOKEN,
});
