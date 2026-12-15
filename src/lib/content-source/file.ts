import { getCollection, getEntry, render } from "astro:content";
import type {
  PollData,
  ChangelogData,
  PageData,
  Person,
  PostData,
  SiteSettingsData,
  SourceEntry,
} from "./types";

/** Content comes from the MDX files in src/content. */
export const cmsEnabled = false;

/** Files have no drafts, so there is nothing to preview. */
export async function previewPostPath(
  _id: string,
): Promise<string | undefined> {
  return undefined;
}

export async function previewedPostPath(): Promise<string | undefined> {
  return undefined;
}

export async function loadPosts(): Promise<SourceEntry<PostData>[]> {
  const entries = await getCollection("posts");
  return entries.map((entry) => ({
    id: entry.id,
    data: entry.data,
    body: entry.body!,
    render: () => render(entry),
  }));
}

export async function loadChangelogs(): Promise<SourceEntry<ChangelogData>[]> {
  const entries = await getCollection("changelogs");
  return entries.map((entry) => ({
    id: entry.id,
    data: entry.data,
    body: entry.body!,
    render: () => render(entry),
  }));
}

export async function loadPage(
  slug: string,
): Promise<SourceEntry<PageData> | undefined> {
  const entry = await getEntry("pages", slug);
  if (!entry) return undefined;
  return {
    id: entry.id,
    data: entry.data,
    body: entry.body!,
    render: () => render(entry),
  };
}

/** The people come from src/data/acknowledgements.json, read by the caller. */
export async function loadPeople(): Promise<Person[] | undefined> {
  return undefined;
}

/** The settings come from src/data/site.json, read by the caller. */
export async function loadSiteSettings(): Promise<
  SiteSettingsData | undefined
> {
  return undefined;
}

/** Polls are set up in the CMS. */
export async function loadPolls(): Promise<PollData[]> {
  return [];
}
