/**
 * One piece of content, wherever it is stored. `src/lib/content.ts` turns
 * these into the Post / changelog shapes the pages use.
 */
export type SourceEntry<Data> = {
  /** `<category>/<slug>` for posts, `<slug>` for changelogs and pages. */
  id: string;
  data: Data;
  /** MDX source, without frontmatter. */
  body: string;
  render(): Promise<{ Content: any }>;
  /** For a post read from another site's CMS: the post already rendered and sanitised, shown in place of `render()`. */
  html?: string;
};

export type PostData = {
  id?: string;
  title: string;
  date: Date;
  author?: string | string[];
  /** One per author, in order; empty where a person has no Slack ID. From the CMS bylines. */
  authorSlackIds?: string[];
  excerpt?: string;
  /** What the front page shows when this is the headline, paragraphs separated by a blank line. From an MDX article's front matter. */
  frontPagePreview?: string;
  responseTo?: string | string[];
  followUpTo?: string | string[];
  /** The series this post is part of, by name. */
  series?: string;
  /** Only readers who are signed in may see this post. Set in the CMS. */
  membersOnly?: boolean;
};

export type ChangelogData = {
  title: string;
  date: Date;
  author: string | string[];
  authorSlackIds?: string[];
  excerpt?: string;
  responseTo?: string | string[];
  followUpTo?: string | string[];
};

export type PageData = {
  title?: string;
};

/** The front page and site settings an editor can change. */
export type SiteSettingsData = {
  title?: string;
  description?: string;
  /** The article that leads the front page, as `<category>/<slug>`. */
  headlineOverride?: string | null;
};

/** Someone the site credits. In the CMS they are bylines. */
export type Person = {
  name: string;
  slackId?: string;
  bio?: string;
  /** The person's own picture, uploaded in the CMS. */
  picture?: string;
  roles?: string[];
};

/** A poll, as the CMS has it. */
export type PollData = {
  /** The address after /polls/. */
  slug: string;
  title: string;
  description?: string;
  options: string[];
  startsAt: Date;
  endsAt: Date;
  /** Which Slack channel it was posted to. */
  channel: "news" | "meta";
  /** The poll's message in Slack, once it has been posted. */
  slackUrl?: string;
  /** Votes for each option so far, from the poll in Slack. */
  votes?: number[];
};
