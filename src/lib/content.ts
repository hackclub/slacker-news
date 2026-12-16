import { getCollection, getEntry, type CollectionEntry } from "astro:content";
import {
  getRemotePosts,
  getRemoteProtectedPosts,
  selectRemote,
  type RemoteEntry,
} from "./remote-content";
import siteData from "../data/site.json";
import changelogData from "../data/changelog.json";
import acknowledgementsData from "../data/acknowledgements.json";

export type SiteConfig = {
  title: string;
  description: string;
  headlineOverride: string | null;
};

export type PostReference = {
  slug: string;
  url: string;
  title: string;
};

export type Post = {
  id: string;
  slug: string;
  url: string;
  title: string;
  author?: string | string[];
  authorSlackIds?: (string | undefined)[];
  category?: string;
  date: Date;
  excerpt: string;
  frontPagePreview?: string[];
  paragraphs: string[];
  readingTime: number;
  leadingImage?: {
    src: string;
    alt: string;
  };
  /** A post from the repository, or one read from the CMS. */
  entry: CollectionEntry<"posts"> | RemoteEntry;
  /** The rendered post, for one read from the CMS. */
  html?: string;
  responseTo?: string[];
  followUpTo?: string[];
  responses?: PostReference[];
  followUps?: PostReference[];
  /** The series this post is in, as named by its author. */
  series?: string;
  /** Every post of that series, oldest first, this one included. */
  seriesParts?: PostReference[];
  /** A members-only post from the CMS, for signed-in readers only. */
  membersOnly?: true;
};

type ChangelogBase = {
  date: string;
  author: string | string[];
  slackIds?: (string | undefined)[];
};

export type ShortChangelogEntry = ChangelogBase & {
  kind: "short";
  change: string;
};

export type LongChangelogEntry = ChangelogBase & {
  kind: "long";
  slug: string;
  url: string;
  title: string;
  excerpt: string;
  paragraphs: string[];
  readingTime: number;
  leadingImage?: {
    src: string;
    alt: string;
  };
  /** The post's text, for the front page's lead. */
  body: string;
  /** Set for a repository file; a changelog from the CMS has `html` instead. */
  entry?: CollectionEntry<"changelogs">;
  /** A changelog from the CMS arrives rendered. */
  html?: string;
  responseTo?: PostReference[];
  followUpTo?: PostReference[];
};

export type ChangelogEntry = ShortChangelogEntry | LongChangelogEntry;

export type AcknowledgementRole = "editor" | "technical" | "content";

export type Acknowledgement = {
  name: string;
  slackId?: string;
  roles?: AcknowledgementRole[];
};

export type AcknowledgementGroups = {
  editors: Acknowledgement[];
  technical: Acknowledgement[];
  content: Acknowledgement[];
  other: Acknowledgement[];
};

function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

function truncateWords(input: string, count: number): string {
  const words = normalizeWhitespace(input).split(" ");
  const wordWeight = (word: string) => word.split(/-+/).filter(Boolean).length;
  const totalWeight = words.reduce((sum, word) => sum + wordWeight(word), 0);

  if (totalWeight <= count) {
    return words.join(" ");
  }

  const included: string[] = [];
  let usedWeight = 0;

  for (const word of words) {
    const weight = wordWeight(word);
    if (included.length > 0 && usedWeight + weight > count) break;
    included.push(word);
    usedWeight += weight;
    if (usedWeight >= count) break;
  }

  return `${included.join(" ")}...`;
}

// Bylines sometimes carry a parenthetical alias, e.g. "@neven (hex4)". Drop it
// so the handle still matches the acknowledgements file and one person is not
// credited twice under two spellings.
function normalizeHandle(handle: string): string {
  return handle
    .trim()
    .replace(/^@+/, "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim()
    .toLowerCase();
}

// A byline can name several people in one string, e.g. "@eps and @zrl". Split
// on separators only, never on spaces: handles like "@Raygen Rupe" have them.
function splitAuthors(author: string): string[] {
  return author
    .split(/\s+and\s+|\s*[,&]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function getAuthorSlackId(author: string | undefined): string | undefined {
  if (!author) {
    return undefined;
  }

  const normalizedAuthor = normalizeHandle(author);
  const matchingAcknowledgement = acknowledgementsData.find(
    (person) => normalizeHandle(person.name) === normalizedAuthor,
  );

  return matchingAcknowledgement?.slackId;
}

// One entry per author, in order, undefined for an author with no known Slack
// ID: AuthorList pairs authors with IDs by position, so none may be dropped.
function getAuthorSlackIds(
  authors: string | string[] | undefined,
): (string | undefined)[] {
  if (!authors) {
    return [];
  }

  const authorArray = Array.isArray(authors) ? authors : [authors];

  return authorArray.map((author) => getAuthorSlackId(author));
}

function replaceSlackMentionComponents(input: string): string {
  return input.replace(
    /<SlackMention\s+name="([^"]+)"\s+id="([^"]+)"\s*\/?>/g,
    (_match, name) => `@${name}`,
  );
}

function replaceSlackChannelComponents(input: string): string {
  return input.replace(
    /<SlackChannel\s+id="([^"]+)"\s*\/?>/g,
    (_match, id) => `#${id}`,
  );
}

function stripMarkdown(input: string): string {
  const isBlockquote = /^\s*>/m.test(input);
  const cleaned = isBlockquote ? input.replace(/^\s*>\s?/gm, "") : input;
  const stripped = normalizeWhitespace(
    replaceSlackChannelComponents(replaceSlackMentionComponents(cleaned))
      .replace(/^import\s.+$/gm, "")
      .replace(/^export\s.+$/gm, "")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/^\s*[-*+]\s+/gm, "")
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, "")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/_{1,2}([^_]+)_{1,2}/g, "$1")
      .replace(/<[^>]+>/g, " "),
  );
  return isBlockquote ? `\u201C${stripped}` : stripped;
}

function getBodyBlocks(body: string): string[] {
  return body
    .replace(/^import\s.+$/gm, "")
    .replace(/^export\s.+$/gm, "")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
}

function getAttributeValue(tag: string, attribute: string): string | undefined {
  return tag.match(new RegExp(`${attribute}=["']([^"']*)["']`, "i"))?.[1];
}

function extractImageFromBlock(
  block: string,
): { src: string; alt: string } | undefined {
  const markdownImage = block.match(
    /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/s,
  );
  if (markdownImage) {
    return {
      alt: markdownImage[1],
      src: markdownImage[2],
    };
  }

  const imgTag = block.match(/<img\b[^>]*>/i);
  if (!imgTag) {
    return undefined;
  }

  const tag = imgTag[0];
  const src = getAttributeValue(tag, "src");
  if (!src) {
    return undefined;
  }

  return {
    src,
    alt: getAttributeValue(tag, "alt") ?? "",
  };
}

function isTableBlock(block: string): boolean {
  return block
    .split("\n")
    .some(
      (line) =>
        /^\s*\|?[\s\-:|]+\|[\s\-:|]+\|?\s*$/.test(line) && /-/.test(line),
    );
}

function isListBlock(block: string): boolean {
  const listLines = block
    .split("\n")
    .filter((line) => /^\s*([-*+]|\d+\.)\s+/.test(line));
  return listLines.length >= 2;
}

function extractTextBlocks(body: string): string[] {
  const blocks = getBodyBlocks(body);
  const leadingImage = extractImageFromBlock(blocks[0] ?? "");

  return blocks
    .slice(leadingImage ? 1 : 0)
    .filter((block) => {
      if (/^#{1,6}\s+/.test(block.trim())) return false;
      if (/^[=-]{3,}\s*$/.test(block.trim())) return false;
      if (isTableBlock(block)) return false;
      if (isListBlock(block)) return false;
      if (/^<Caption[\s>]/i.test(block.trim())) return false;
      return true;
    })
    .map((block) => stripMarkdown(block))
    .filter(Boolean);
}

function toExcerpt(entry: {
  body: string;
  data: { excerpt?: string };
}): string {
  const explicitExcerpt = entry.data.excerpt;
  if (explicitExcerpt) {
    return stripMarkdown(explicitExcerpt);
  }

  const blocks = extractTextBlocks(entry.body);
  const substantial = blocks.find((b) => {
    const cleaned = stripMarkdown(b);
    const wordCount = cleaned.split(/\s+/).filter(Boolean).length;
    return wordCount >= 8 && cleaned.length >= 60;
  });

  const source = substantial ?? blocks[0] ?? "";
  return stripMarkdown(source);
}

export async function getSiteConfig(): Promise<SiteConfig> {
  return {
    title: siteData.title,
    description: siteData.description,
    headlineOverride: siteData.headlineOverride ?? null,
  };
}

/**
 * `includeRemote: false` leaves out posts read from the CMS. The feed uses it
 * (see feed.xml.js): a bot posts every new feed item to Slack.
 *
 * Members-only posts from the CMS are left out unless `includeProtected` is
 * set, which only a page for a signed-in reader (or a feed whose token may
 * read protected articles) does. Like protected articles from Slack, they are
 * never prerendered and never in search, archives or the sitemap.
 */
export async function getPosts({
  includeRemote = true,
  includeProtected = false,
}: { includeRemote?: boolean; includeProtected?: boolean } = {}): Promise<
  Post[]
> {
  // One page render asks for the posts several times (the page, the newswire,
  // the Slack columns), and each answer means sorting and reading every post.
  // Share one answer for a few seconds. Not in development, where content
  // changes as it is edited.
  const key = `${includeRemote ? "all" : "repository"}${includeRemote && includeProtected ? "+protected" : ""}`;
  const cached = postsCache.get(key);
  if (cached && Date.now() - cached.at < POSTS_MEMO_MS) {
    return [...(await cached.posts)];
  }
  const posts = buildPosts(includeRemote, includeRemote && includeProtected);
  if (!import.meta.env.DEV) {
    postsCache.set(key, { at: Date.now(), posts });
    posts.catch(() => postsCache.delete(key));
  }
  return [...(await posts)];
}

const POSTS_MEMO_MS = 5_000;
const postsCache = new Map<string, { at: number; posts: Promise<Post[]> }>();

async function buildPosts(
  includeRemote: boolean,
  includeProtected: boolean,
): Promise<Post[]> {
  const files = await getCollection("posts");
  // Posts from the CMS join the ones in the repository. A CMS post whose id
  // is also a file is ignored unless CMS_OVERRIDE_FILES=1. If the CMS is down
  // there are none, and nothing changes.
  const [shared, protectedOnes] = await Promise.all([
    includeRemote ? getRemotePosts() : [],
    includeProtected ? getRemoteProtectedPosts() : [],
  ]);
  const sharedIds = new Set(shared.map((entry) => entry.id));
  const remote = includeRemote
    ? selectRemote(
        [
          ...shared,
          ...protectedOnes.filter((entry) => !sharedIds.has(entry.id)),
        ].filter((entry) => !isChangelogId(entry.id)),
        files.map((entry) => entry.id),
      )
    : [];
  const replaced = new Set(remote.map((entry) => entry.id));
  const posts: (CollectionEntry<"posts"> | RemoteEntry)[] = [
    ...files.filter((entry) => !replaced.has(entry.id)),
    ...remote,
  ];

  const processedPosts: Post[] = posts
    .sort((a, b) => b.data.date.getTime() - a.data.date.getTime())
    .map((entry) => {
      const bodyBlocks = getBodyBlocks(entry.body!);
      const leadingImage = extractImageFromBlock(bodyBlocks[0] ?? "");
      const paragraphs = extractTextBlocks(entry.body!);
      const [category] = entry.id.split("/", 1);

      const responseTo = entry.data.responseTo
        ? Array.isArray(entry.data.responseTo)
          ? entry.data.responseTo
          : [entry.data.responseTo]
        : undefined;

      const followUpTo = entry.data.followUpTo
        ? Array.isArray(entry.data.followUpTo)
          ? entry.data.followUpTo
          : [entry.data.followUpTo]
        : undefined;

      const wordCount = paragraphs.reduce(
        (sum, p) => sum + p.split(/\s+/).filter(Boolean).length,
        0,
      );

      return {
        id: entry.data.id ?? entry.id,
        slug: entry.id,
        url: `/${entry.id}/`,
        title: entry.data.title,
        author: entry.data.author,
        authorSlackIds:
          "html" in entry
            ? entry.authorSlackIds?.map((id) => id || undefined)
            : getAuthorSlackIds(entry.data.author),
        category,
        date: entry.data.date,
        html: "html" in entry ? entry.html : undefined,
        excerpt: toExcerpt({ body: entry.body!, data: entry.data }),
        frontPagePreview: entry.data.frontPagePreview
          ? entry.data.frontPagePreview
              .split(/\n{2,}/)
              .map((p: string) => stripMarkdown(p))
              .filter(Boolean)
          : undefined,
        paragraphs,
        readingTime: Math.max(1, Math.ceil(wordCount / 200)),
        leadingImage,
        entry,
        responseTo,
        followUpTo,
        series: entry.data.series?.trim() || undefined,
        ...("membersOnly" in entry && entry.membersOnly
          ? { membersOnly: true as const }
          : {}),
      } satisfies Post;
    });

  // A series is every post that gives the same name, in the order written.
  const seriesKey = (name: string) => name.trim().toLowerCase();
  const inSeries = new Map<string, Post[]>();
  for (const post of processedPosts) {
    if (!post.series) continue;
    const key = seriesKey(post.series);
    inSeries.set(key, [...(inSeries.get(key) ?? []), post]);
  }
  for (const parts of inSeries.values()) {
    if (parts.length < 2) continue;
    const ordered = [...parts]
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .map((part) => ({ slug: part.slug, url: part.url, title: part.title }));
    for (const part of parts) part.seriesParts = ordered;
  }

  for (const post of processedPosts) {
    for (const otherPost of processedPosts) {
      if (otherPost.responseTo?.some((ref) => sameArticle(ref, post.slug))) {
        if (!post.responses) post.responses = [];
        const exists = post.responses.some((r) => r.slug === otherPost.slug);
        if (!exists) {
          post.responses.push({
            slug: otherPost.slug,
            url: otherPost.url,
            title: otherPost.title,
          });
        }
      }
      if (otherPost.followUpTo?.some((ref) => sameArticle(ref, post.slug))) {
        if (!post.followUps) post.followUps = [];
        const exists = post.followUps.some((f) => f.slug === otherPost.slug);
        if (!exists) {
          post.followUps.push({
            slug: otherPost.slug,
            url: otherPost.url,
            title: otherPost.title,
          });
        }
      }
    }
  }

  return processedPosts;
}

const CHANGELOG_PREFIX = "changelogs/";
const isChangelogId = (id: string) => id.startsWith(CHANGELOG_PREFIX);

/** `includeRemote: false` leaves out changelogs read from the CMS (see getPosts). */
export async function getChangelogEntries({
  includeRemote = true,
}: { includeRemote?: boolean } = {}): Promise<ChangelogEntry[]> {
  const shortEntries: ShortChangelogEntry[] = changelogData.map((entry) => ({
    kind: "short",
    change: entry.change,
    date: entry.date,
    author: entry.author,
    slackIds: getAuthorSlackIds(entry.author),
  }));

  const longCollection = await getCollection("changelogs");
  const posts = await getPosts();
  const resolveSlugs = (
    raw: string | string[] | undefined,
  ): PostReference[] | undefined => {
    if (!raw) return undefined;
    const slugs = Array.isArray(raw) ? raw : [raw];
    const refs = slugs
      .map((slug) => posts.find((p) => p.slug === slug))
      .filter((p): p is Post => Boolean(p))
      .map((p) => ({ slug: p.slug, url: p.url, title: p.title }));
    return refs.length ? refs : undefined;
  };
  const longEntries: LongChangelogEntry[] = longCollection.map((entry) => {
    const bodyBlocks = getBodyBlocks(entry.body!);
    const leadingImage = extractImageFromBlock(bodyBlocks[0] ?? "");
    const paragraphs = extractTextBlocks(entry.body!);
    const dateString = entry.data.date.toISOString().slice(0, 10);
    const wordCount = paragraphs.reduce(
      (sum, p) => sum + p.split(/\s+/).filter(Boolean).length,
      0,
    );
    return {
      kind: "long",
      slug: entry.id,
      url: `/changelogs/${entry.id}/`,
      title: entry.data.title,
      date: dateString,
      author: entry.data.author,
      slackIds: getAuthorSlackIds(entry.data.author),
      excerpt: toExcerpt({ body: entry.body!, data: entry.data }),
      paragraphs,
      readingTime: Math.max(1, Math.ceil(wordCount / 200)),
      leadingImage,
      body: entry.body!,
      entry,
      responseTo: resolveSlugs(entry.data.responseTo),
      followUpTo: resolveSlugs(entry.data.followUpTo),
    };
  });

  // A changelog from the CMS joins the ones in the repository. As with posts,
  // one whose id is also a file is ignored unless CMS_OVERRIDE_FILES=1.
  const remote = includeRemote
    ? selectRemote(
        (await getRemotePosts()).filter((entry) => isChangelogId(entry.id)),
        longCollection.map((entry) => `${CHANGELOG_PREFIX}${entry.id}`),
      )
    : [];
  const remoteEntries: LongChangelogEntry[] = remote.map((entry) => {
    const slug = entry.id.slice(CHANGELOG_PREFIX.length);
    const bodyBlocks = getBodyBlocks(entry.body);
    const paragraphs = extractTextBlocks(entry.body);
    const wordCount = paragraphs.reduce(
      (sum, p) => sum + p.split(/\s+/).filter(Boolean).length,
      0,
    );
    return {
      kind: "long",
      slug,
      url: `/changelogs/${slug}/`,
      title: entry.data.title,
      date: entry.data.date.toISOString().slice(0, 10),
      author: entry.data.author ?? [],
      slackIds:
        entry.authorSlackIds?.map((id) => id || undefined) ??
        getAuthorSlackIds(entry.data.author),
      excerpt: toExcerpt({ body: entry.body, data: entry.data }),
      paragraphs,
      readingTime: Math.max(1, Math.ceil(wordCount / 200)),
      leadingImage: extractImageFromBlock(bodyBlocks[0] ?? ""),
      body: entry.body,
      html: entry.html,
      responseTo: resolveSlugs(entry.data.responseTo),
      followUpTo: resolveSlugs(entry.data.followUpTo),
    };
  });
  const replaced = new Set(remoteEntries.map((entry) => entry.slug));

  return [
    ...shortEntries,
    ...longEntries.filter((entry) => !replaced.has(entry.slug)),
    ...remoteEntries,
  ].sort(
    (a, b) =>
      new Date(`${b.date}T00:00:00Z`).getTime() -
      new Date(`${a.date}T00:00:00Z`).getTime(),
  );
}

export async function getAcknowledgements(): Promise<Acknowledgement[]> {
  return acknowledgementsData as Acknowledgement[];
}

function hasRole(person: Acknowledgement, role: AcknowledgementRole): boolean {
  return (person.roles ?? []).includes(role);
}

function byName(a: Acknowledgement, b: Acknowledgement): number {
  return normalizeHandle(a.name).localeCompare(normalizeHandle(b.name));
}

// Editors keep their order from the acknowledgements file; every other section
// is sorted by handle. Sections may overlap: someone who writes and ships code
// belongs in both lists. Content contributors are everyone with the content
// role plus every article author.
export async function getAcknowledgementGroups(): Promise<AcknowledgementGroups> {
  const people = await getAcknowledgements();
  const editors = people.filter((person) => hasRole(person, "editor"));
  const editorHandles = new Set(
    editors.map((person) => normalizeHandle(person.name)),
  );

  const posts = await getPosts();
  const submitterHandles = new Map<string, Acknowledgement>();

  for (const post of posts) {
    const bylines = Array.isArray(post.author)
      ? post.author
      : post.author
        ? [post.author]
        : [];

    for (const [index, byline] of bylines.entries()) {
      const names = splitAuthors(byline);
      // A post from the CMS brings a Slack ID for each byline. One byline that
      // names several people has a single ID, which cannot be told apart.
      const postSlackId =
        names.length === 1 ? post.authorSlackIds?.[index] : undefined;
      for (const author of names) {
        const handle = normalizeHandle(author);
        if (
          !handle ||
          editorHandles.has(handle) ||
          submitterHandles.has(handle)
        ) {
          continue;
        }

        // Authors missing from the acknowledgements file are still credited.
        // They get a Slack mention only if their post carries an ID.
        const known = people.find(
          (person) => normalizeHandle(person.name) === handle,
        );
        submitterHandles.set(
          handle,
          known
            ? { ...known, slackId: known.slackId ?? postSlackId }
            : { name: author, slackId: postSlackId },
        );
      }
    }
  }

  // A declared role always places someone, editors included: an editor who also
  // writes the code should be credited for both. Only the byline-derived list
  // excludes them, or the editors would dominate it by sheer byline count.
  const byDeclaredRole = (role: AcknowledgementRole) =>
    people.filter((person) => hasRole(person, role));

  const technical = byDeclaredRole("technical").sort(byName);

  const contentHandles = new Map(submitterHandles);
  for (const person of byDeclaredRole("content")) {
    contentHandles.set(normalizeHandle(person.name), person);
  }
  const content = [...contentHandles.values()].sort(byName);

  const credited = new Set([
    ...editorHandles,
    ...technical.map((person) => normalizeHandle(person.name)),
    ...contentHandles.keys(),
  ]);

  const other = people
    .filter((person) => !credited.has(normalizeHandle(person.name)))
    .sort(byName);

  return { editors, technical, content, other };
}

// How many stories each person has a byline on, by normalised handle.
export async function getStoryCounts(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const post of await getPosts()) {
    const bylines = Array.isArray(post.author)
      ? post.author
      : post.author
        ? [post.author]
        : [];
    const handles = new Set(
      bylines.flatMap(splitAuthors).map(normalizeHandle).filter(Boolean),
    );
    for (const handle of handles)
      counts.set(handle, (counts.get(handle) ?? 0) + 1);
  }
  return counts;
}

export function handleKey(name: string): string {
  return normalizeHandle(name);
}

export async function getRecentChangelogEntries(
  days: number,
): Promise<ChangelogEntry[]> {
  const nowTimestamp = Date.now();
  const threshold = nowTimestamp - days * 24 * 60 * 60 * 1000;

  return (await getChangelogEntries()).filter(
    (entry) => new Date(`${entry.date}T00:00:00Z`).getTime() >= threshold,
  );
}

export function formatStoryDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export async function getPageEntry(
  slug: string,
): Promise<CollectionEntry<"pages">> {
  const entry = await getEntry("pages", slug);
  if (!entry) {
    throw new Error(`Missing required content entry pages/${slug}`);
  }

  return entry;
}

export { truncateWords };

// A linked story with who wrote it, for the follow-up and response lists on
// an article page. Slugs that match nothing are dropped.
export type LinkedStory = PostReference & {
  authors?: string | string[];
  slackIds?: string[];
};

/**
 * Whether a reference ("response to", "follow-up to") names an article. The
 * CMS picker stores the slug alone, which survives a change of category; the
 * MDX files write `category/slug`, sometimes with a trailing slash. Any of
 * them matches.
 */
export function sameArticle(reference: string, slug: string): boolean {
  const last = (text: string) =>
    text.trim().replace(/\/+$/, "").split("/").pop();
  return last(reference) === last(slug);
}

export function linkedStories(
  slugs: string[] | undefined,
  posts: Post[],
  changelogs: ChangelogEntry[],
): LinkedStory[] {
  return (slugs ?? []).flatMap((slug): LinkedStory[] => {
    const post = posts.find((entry) => sameArticle(slug, entry.slug));
    if (post) {
      return [
        {
          slug: post.slug,
          title: post.title,
          url: post.url,
          authors: post.author,
          slackIds: post.authorSlackIds,
        },
      ];
    }
    const changelog = changelogs.find(
      (entry): entry is LongChangelogEntry =>
        entry.kind === "long" && sameArticle(slug, entry.slug),
    );
    if (changelog) {
      return [
        {
          slug: changelog.slug,
          title: changelog.title,
          url: changelog.url,
          authors: changelog.author,
          slackIds: changelog.slackIds,
        },
      ];
    }
    return [];
  });
}
