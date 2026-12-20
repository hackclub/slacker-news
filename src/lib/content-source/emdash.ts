import {
  getEmDashCollection,
  getEmDashEntry,
  getPluginSetting,
  getRequestContext,
  getSiteSettings,
} from "emdash";
import { getDb } from "emdash/runtime";
import { sql } from "kysely";
import { jsonField } from "../../cms/sql-dialect";
import { allVotes } from "../../cms/newsroom/poll-votes";
import { pollOptions } from "../../cms/newsroom/slack";
import { portableTextToMdx } from "../../cms/rich/to-mdx";
import { renderMdx, renderPortableText, renderSlackText } from "../mdx-runtime";
import type {
  ChangelogData,
  PollData,
  PageData,
  Person,
  PostData,
  SiteSettingsData,
  SourceEntry,
} from "./types";

/** Content comes from EmDash. The schema is defined in scripts/build-emdash-seed.ts. */
export const cmsEnabled = true;

type Fields = Record<string, unknown>;

// EmDash pages results; the site wants every entry of a collection.
const PAGE_SIZE = 100;

async function loadAll(
  collection: string,
): Promise<{ id: string; data: Fields }[]> {
  const all: { id: string; data: Fields }[] = [];
  let cursor: string | undefined;
  do {
    const { entries, error, nextCursor } = await getEmDashCollection(
      collection,
      {
        limit: PAGE_SIZE,
        cursor,
        orderBy: { created_at: "desc" },
      },
    );
    if (error) throw error;
    all.push(...(entries as { id: string; data: Fields }[]));
    cursor = nextCursor;
  } while (cursor);
  // A stable order, so entries that share a date do not swap places between requests.
  return all.sort((a, b) => a.id.localeCompare(b.id));
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** "a, b" in a CMS text field means the list ["a", "b"]. */
/** Portable Text comes back as an array, or as JSON text from some paths. */
function portableText(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}

type Credit = {
  byline?: {
    displayName?: string;
    customFields?: Record<string, unknown>;
  };
};

/**
 * The people credited in the editor's Bylines section. They replace the old
 * `author` text, which still serves entries nobody has credited yet.
 */
function credits(data: Fields): { names: string[]; slackIds: string[] } {
  const names: string[] = [];
  const slackIds: string[] = [];
  for (const credit of (data.bylines as Credit[] | undefined) ?? []) {
    const name = text(credit.byline?.displayName);
    if (!name) continue;
    names.push(name);
    slackIds.push(text(credit.byline?.customFields?.slack_id) ?? "");
  }
  return { names, slackIds };
}

function authors(data: Fields): {
  author?: string | string[];
  authorSlackIds?: string[];
} {
  const { names, slackIds } = credits(data);
  if (names.length === 0) return { author: list(data.author) };
  return {
    author: names.length > 1 ? names : names[0],
    authorSlackIds: slackIds,
  };
}

function list(value: unknown): string | string[] | undefined {
  const raw = text(value);
  if (!raw) return undefined;
  const items = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 1 ? items : items[0];
}

function date(value: unknown, id: string): Date {
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(
      `CMS entry "${id}" has an unreadable date: ${JSON.stringify(value)}`,
    );
  }
  return parsed;
}

function entry<Data>(
  id: string,
  data: Data,
  fields: Fields,
): SourceEntry<Data> {
  // An article written in the rich-text editor is drawn from what the editor
  // stores, never compiled. Its MDX is only text, to cut excerpts from.
  if (fields.body_format === "rich") {
    const blocks = portableText(fields.body_rich);
    const body = portableTextToMdx(blocks);
    return { id, data, body, render: () => renderPortableText(blocks) };
  }
  const body = text(fields.body) ?? "";
  const render = fields.body_format === "slack" ? renderSlackText : renderMdx;
  return { id, data, body, render: () => render(body) };
}

/**
 * The post a preview link (`?_preview=...`) is for, draft and all. EmDash
 * serves a published post's draft in the collection by itself; a post that
 * was never published is not in it, so it is fetched on its own.
 */
async function previewedPost(): Promise<
  { id: string; dbId: string; data: Fields } | undefined
> {
  const preview = getRequestContext()?.preview;
  if (preview?.collection !== "posts") return undefined;
  const { entry } = await getEmDashEntry("posts", preview.id);
  if (!entry) return undefined;
  return {
    id: entry.id,
    dbId: preview.id,
    data: entry.data as Fields,
  };
}

function categoryOf(data: Fields): string | undefined {
  // The category is a taxonomy term, picked in the editor's sidebar.
  const terms = (data.terms as Record<string, { slug?: string }[]> | undefined)
    ?.category;
  return text(terms?.[0]?.slug);
}

/**
 * Where the post a preview link is for lives on the site, when the link is
 * for the post with this id. The editor's Preview button opens
 * /posts/<id>?_preview=..., and the article page sends it on here.
 */
export async function previewPostPath(id: string): Promise<string | undefined> {
  const post = await previewedPost();
  if (!post || (post.dbId !== id && post.id !== id)) return undefined;
  const section = categoryOf(post.data);
  return section ? `/${section}/${post.id}/` : undefined;
}

/**
 * The address of the post this request's preview token is for, if it carries
 * a valid one. EmDash's middleware has already checked the token's signature
 * and expiry, and only people who may read drafts are given one.
 */
export async function previewedPostPath(): Promise<string | undefined> {
  const post = await previewedPost();
  if (!post) return undefined;
  const section = categoryOf(post.data);
  return section ? `/${section}/${post.id}/` : undefined;
}

export async function loadPosts(): Promise<SourceEntry<PostData>[]> {
  const entries = await loadAll("posts");
  const previewed = await previewedPost();
  if (previewed && !entries.some((entry) => entry.id === previewed.id))
    entries.push({ id: previewed.id, data: previewed.data });
  return entries.flatMap(({ id: slug, data }) => {
    // An article without a category has no address, so it stays off the site.
    const category = categoryOf(data);
    if (!category) {
      console.warn(`CMS post "${slug}" has no category, so it is not shown.`);
      return [];
    }
    const id = `${category}/${slug}`;
    return entry<PostData>(
      id,
      {
        id: text(data.legacy_id),
        title: text(data.title) ?? slug,
        date: date(data.date, id),
        ...authors(data),
        excerpt: text(data.excerpt),
        responseTo: list(data.response_to),
        followUpTo: list(data.follow_up_to),
        series: text(data.series),
        // SQLite hands booleans back as 0 or 1.
        membersOnly: data.members_only === true || data.members_only === 1,
      },
      data,
    );
  });
}

export async function loadChangelogs(): Promise<SourceEntry<ChangelogData>[]> {
  const entries = await loadAll("changelogs");
  return entries.map(({ id, data }) =>
    entry<ChangelogData>(
      id,
      {
        title: text(data.title) ?? id,
        date: date(data.date, id),
        author: authors(data).author ?? "",
        authorSlackIds: authors(data).authorSlackIds,
        excerpt: text(data.excerpt),
        responseTo: list(data.response_to),
        followUpTo: list(data.follow_up_to),
      },
      data,
    ),
  );
}

export async function loadPage(
  slug: string,
): Promise<SourceEntry<PageData> | undefined> {
  const { entry: found, error } = await getEmDashEntry("pages", slug);
  if (error) throw error;
  if (!found) return undefined;
  // `emdash dev` generates types for the collections; the fields are read by
  // name here, so the generated shape is deliberately not relied on.
  const data = found.data as unknown as Fields;
  return entry<PageData>(slug, { title: text(data.title) }, data);
}

/**
 * Everyone with a byline, with the Slack ID and roles kept on it. Nothing in
 * EmDash's site API lists bylines, so this reads them from the database.
 */
/**
 * A picture the person uploaded here, which the site serves itself. Anything
 * else (their Slack picture comes from Cachet, by their Slack ID) is not kept.
 */
function ownPicture(url: string | null): string | undefined {
  return url && /^\/_emdash\/api\/media\/file\/[\w.-]+$/.test(url)
    ? url
    : undefined;
}

export async function loadPeople(): Promise<Person[] | undefined> {
  const { rows } = await sql<{
    display_name: string;
    bio: string | null;
    avatar_url: string | null;
    slack_id: string | null;
    roles: string | null;
  }>`
    select b.display_name, b.bio, u.avatar_url, s.value as slack_id, r.value as roles
      from _emdash_bylines b
      left join users u on u.id = b.user_id
      left join _emdash_byline_fields sf on sf.slug = 'slack_id'
      left join _emdash_byline_field_values s
        on s.byline_id = b.id and s.field_id = sf.id
      left join _emdash_byline_fields rf on rf.slug = 'roles'
      left join _emdash_byline_field_values r
        on r.byline_id = b.id and r.field_id = rf.id
     order by lower(b.display_name)
  `.execute(await getDb());
  if (rows.length === 0) return undefined;
  // A byline field's value is stored as JSON.
  const stored = (value: string | null): string | undefined => {
    if (value === null) return undefined;
    try {
      return text(JSON.parse(value));
    } catch {
      return undefined;
    }
  };
  return rows.map((row) => ({
    name: row.display_name,
    bio: text(row.bio),
    picture: ownPicture(row.avatar_url),
    slackId: stored(row.slack_id),
    roles: (stored(row.roles) ?? "")
      .split(",")
      .map((role) => role.trim())
      .filter(Boolean),
  }));
}

/**
 * The site's title and description are EmDash's own site settings (Settings,
 * General). The front page headline is a setting of the newsroom plugin.
 */
export async function loadSiteSettings(): Promise<SiteSettingsData> {
  const [settings, headline] = await Promise.all([
    getSiteSettings(),
    getPluginSetting<string>("newsroom", "headline"),
  ]);
  return {
    title: text(settings.title),
    description: text(settings.tagline),
    headlineOverride: text(headline) ?? null,
  };
}

/**
 * Published polls. The newsroom plugin remembers where it posted each one in
 * Slack (`polls` in its storage, with the poll's slug); that is the link to
 * the message.
 */
export async function loadPolls(): Promise<PollData[]> {
  const [entries, posted, voted] = await Promise.all([
    loadAll("polls"),
    sql<{
      id: string;
      channel: string | null;
      ts: string | null;
      slug: string | null;
    }>`
      select ${jsonField("data", "id")} as id,
             ${jsonField("data", "channel")} as channel,
             ${jsonField("data", "ts")} as ts,
             ${jsonField("data", "slug")} as slug
        from _plugin_storage
       where plugin_id = 'newsroom' and collection = 'polls'
    `
      .execute(await getDb())
      .then((result) => result.rows),
    allVotes(),
  ]);
  const messages = new Map(
    posted.flatMap((row) =>
      row.slug && row.channel && row.ts
        ? [
            [
              row.slug,
              {
                id: row.id,
                url: `https://hackclub.slack.com/archives/${encodeURIComponent(row.channel)}/p${row.ts.replace(".", "")}`,
              },
            ] as const,
          ]
        : [],
    ),
  );
  return entries.flatMap(({ id: slug, data }) => {
    const options = pollOptions(text(data.options) ?? "");
    const startsAt = new Date(String(data.starts_at));
    const endsAt = new Date(String(data.ends_at));
    // A poll that cannot be shown is left out, not an error for the whole site.
    if (
      options.length < 2 ||
      Number.isNaN(startsAt.getTime()) ||
      Number.isNaN(endsAt.getTime())
    ) {
      console.warn(`CMS poll "${slug}" is incomplete, so it is not shown.`);
      return [];
    }
    const message = messages.get(slug);
    // The votes are the ones cast in Slack; a poll never posted has none.
    const counts = message ? (voted.get(message.id) ?? []) : undefined;
    return {
      slug,
      title: text(data.title) ?? slug,
      description: text(data.description),
      options,
      startsAt,
      endsAt,
      channel: data.slack_channel === "meta" ? "meta" : "news",
      slackUrl: message?.url,
      votes: counts && options.map((_, index) => counts[index] ?? 0),
    };
  });
}
