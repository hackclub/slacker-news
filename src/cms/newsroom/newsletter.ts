/**
 * Emailing a published article to a Loops mailing list, free of EmDash types so
 * it can be tested on its own. plugin.ts decides when to send; this file builds
 * the email and talks to Loops. The plan and its open questions are in
 * slacker-news-happenings/docs/cms-newsletter-sending-via-loops.md.
 *
 * Subscriptions are kept by Loops (readers manage them on /feeds/), so nothing
 * here stores who is subscribed. One article is one Loops campaign:
 *
 *   create a draft campaign -> set its subject and body (LMX) -> point it at
 *   the list and schedule it "now"
 *
 * The last step is the only one that sends. In "draft" mode it is skipped and an
 * editor presses Send in Loops, which is the documented way. In "send" mode the
 * API call does it, if Loops' API sends on `scheduling: now`; that is
 * unconfirmed, so test it on a list of one address before relying on it.
 *
 * Loops is reached through a proxy, as on the site: LOOPS_API_URL is its base
 * address and LOOPS_API_KEY the bearer token.
 */

export type NewsletterMode = "off" | "draft" | "send";

export function newsletterMode(value: unknown): NewsletterMode {
  return value === "off" || value === "send" ? value : "draft";
}

/**
 * LOOPS_NEWSLETTER_LISTS maps a column to a Loops mailing list id, as on the
 * site: "news=cl_abc,opinion=cl_def". For articles the column is the category.
 */
export function newsletterLists(
  value: string | undefined,
): Map<string, string> {
  const lists = new Map<string, string>();
  for (const entry of (value ?? "").split(",")) {
    const [column, listId] = entry.split("=").map((part) => part.trim());
    if (column && listId) lists.set(column, listId);
  }
  return lists;
}

/**
 * Whether articles can be emailed at all: Loops is reachable and some column
 * has a list. Without that the "Email to subscribers" box does nothing, so the
 * admin hides it.
 */
export function loopsConfigured(
  env: Record<string, string | undefined>,
): boolean {
  return Boolean(
    env.LOOPS_API_URL &&
    env.LOOPS_API_KEY &&
    newsletterLists(env.LOOPS_NEWSLETTER_LISTS).size > 0,
  );
}

/** LMX is XML: text in it must not carry markup. */
export function xml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export type NewsletterArticle = {
  title: string;
  /** The summary the site shows in lists; may have several paragraphs. */
  excerpt?: string;
  /** Where the article is on the site, as an absolute address. */
  url: string;
  /** The column it appears in, such as "news". */
  column: string;
};

/** The email: the title, the summary, and a button to the article. */
export function articleLmx(article: NewsletterArticle): string {
  const paragraphs = (article.excerpt ?? "")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replaceAll(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((paragraph) => `<Paragraph>${xml(paragraph)}</Paragraph>`);
  return [
    `<H1>${xml(article.title)}</H1>`,
    ...paragraphs,
    `<Button href="${xml(article.url)}">Read it on Slacker News</Button>`,
  ].join("\n");
}

/** A line or so of the article, for the inbox preview. */
export function previewText(article: NewsletterArticle): string {
  const first = (article.excerpt ?? "").replaceAll(/\s+/g, " ").trim();
  return first.length > 140 ? `${first.slice(0, 139)}…` : first;
}

/** Where an article's campaign got to; kept so a retry resumes, not repeats. */
export type NewsletterRecord = {
  slug: string;
  column: string;
  listId: string;
  campaignId?: string;
  emailMessageId?: string;
  /** The message's current revision, which an update must quote. */
  revisionId?: string;
  contentSet?: boolean;
  /** The campaign is pointed at the list. */
  targeted?: boolean;
  /** Sent, or left as a draft on purpose. Nothing more to do. */
  done: boolean;
  mode: NewsletterMode;
  error?: string;
};

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class LoopsError extends Error {}

export class Loops {
  constructor(
    private fetcher: Fetch,
    private base: string,
    private key: string,
  ) {}

  private async call<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await this.fetcher(new URL(path, this.base).href, {
      method,
      headers: {
        Authorization: `Bearer ${this.key}`,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    if (!response.ok) {
      let why = text.slice(0, 200);
      try {
        why = (JSON.parse(text) as { message?: string }).message ?? why;
      } catch {
        // Not JSON; the start of it will do.
      }
      throw new LoopsError(`Loops answered ${response.status}: ${why}`);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  createCampaign(name: string) {
    return this.call<{
      id: string;
      emailMessageId: string | null;
      emailMessageContentRevisionId?: string | null;
    }>("POST", "/api/v1/campaigns", { name });
  }

  setContent(
    emailMessageId: string,
    content: {
      expectedRevisionId?: string;
      subject: string;
      previewText: string;
      lmx: string;
    },
  ) {
    return this.call<{ contentRevisionId?: string }>(
      "POST",
      `/api/v1/email-messages/${encodeURIComponent(emailMessageId)}`,
      content,
    );
  }

  /** Points a draft at a list, and sends it now if `send`. */
  target(campaignId: string, listId: string, send: boolean) {
    return this.call<unknown>(
      "POST",
      `/api/v1/campaigns/${encodeURIComponent(campaignId)}`,
      {
        mailingListId: listId,
        ...(send ? { scheduling: { method: "now" } } : {}),
      },
    );
  }
}

/**
 * Carries an article as far as its mode allows, resuming from `record`. Each
 * step is saved through `save` as it completes, so a failure leaves a record
 * that the next try picks up. A failure is recorded and returned, not thrown.
 */
export async function sendArticle(
  loops: Loops,
  input: {
    mode: Exclude<NewsletterMode, "off">;
    listId: string;
    slug: string;
    article: NewsletterArticle;
    record?: NewsletterRecord | null;
  },
  save: (record: NewsletterRecord) => Promise<void>,
): Promise<NewsletterRecord> {
  const record: NewsletterRecord = input.record ?? {
    slug: input.slug,
    column: input.article.column,
    listId: input.listId,
    done: false,
    mode: input.mode,
  };
  record.mode = input.mode;
  try {
    if (!record.campaignId) {
      const made = await loops.createCampaign(input.article.title);
      record.campaignId = made.id;
      record.emailMessageId = made.emailMessageId ?? undefined;
      record.revisionId = made.emailMessageContentRevisionId ?? undefined;
      await save(record);
    }
    if (!record.emailMessageId)
      throw new LoopsError("Loops made a campaign with no email message.");
    if (!record.contentSet) {
      const set = await loops.setContent(record.emailMessageId, {
        ...(record.revisionId ? { expectedRevisionId: record.revisionId } : {}),
        subject: input.article.title,
        previewText: previewText(input.article),
        lmx: articleLmx(input.article),
      });
      record.contentSet = true;
      record.revisionId = set.contentRevisionId ?? record.revisionId;
      await save(record);
    }
    if (!record.targeted) {
      await loops.target(
        record.campaignId,
        input.listId,
        input.mode === "send",
      );
      record.targeted = true;
    }
    record.done = true;
    record.error = undefined;
  } catch (error) {
    record.error = error instanceof Error ? error.message : String(error);
  }
  await save(record);
  return record;
}
