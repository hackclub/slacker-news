/**
 * Slack messages from the newsroom, free of EmDash types so they can be tested
 * on their own. plugin.ts decides when to send; this file decides what is sent
 * and talks to Slack.
 *
 * Two kinds of message:
 *  - to the newsroom channel: one message per article, posted when a submitter
 *    starts a draft, with the rest of the article's review as replies under it;
 *  - to a person, as a direct message from the bot, when something needs them.
 *
 * It needs a Slack app's bot token with the `chat:write` scope, and the bot in
 * the channel (or `chat:write.public`). Without a token nothing is sent.
 */

const POST_MESSAGE = "https://slack.com/api/chat.postMessage";

/** Slack reads `&`, `<` and `>` as markup. */
export function escape(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function link(url: string, label: string): string {
  // A `|` or `>` in the address would end the link early.
  return `<${url.replaceAll("|", "%7C").replaceAll(">", "%3E")}|${escape(label)}>`;
}

const SLACK_ID = /^[UW][A-Z0-9]{6,}$/;

/** A real mention when the person's Slack ID is known, else their name. */
export function mention(name: string, slackId?: string | null): string {
  return slackId && SLACK_ID.test(slackId) ? `<@${slackId}>` : escape(name);
}

/** A passage or note, cut short and quoted. */
export function quote(text: string, max = 280): string {
  const flat = text.trim().replaceAll(/\s+/g, " ");
  if (!flat) return "";
  const cut = flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  return `\n>${escape(cut)}`;
}

export type Article = { title: string; url: string };
export type Person = { name: string; slackId?: string | null };

const article = (a: Article) => link(a.url, a.title || "Untitled");
const by = (p: Person) => mention(p.name, p.slackId);

/** What each event says. `channel` texts go under the article's message. */
export const say = {
  draft: (a: Article, author: Person) =>
    `New draft: ${article(a)} by ${by(author)}`,
  submitted: (a: Article, author: Person) =>
    `${by(author)} sent ${article(a)} for review.`,
  changesRequested: (a: Article, editor: Person, note: string) =>
    `${by(editor)} asked for changes on ${article(a)}.${quote(note)}`,
  approvalRecorded: (a: Article, editor: Person, have: number, need: number) =>
    `${by(editor)} approved ${article(a)} (${have} of ${need}).`,
  approved: (a: Article, editor: Person) =>
    `${by(editor)} approved ${article(a)}. An editor can publish it.`,
  voided: (a: Article, editor: Person) =>
    `${by(editor)} edited ${article(a)} after it was approved. It is back in review.`,
  published: (a: Article) => `${article(a)} is published.`,
  comment: (a: Article, from: Person, body: string, passage: string) =>
    `${by(from)} commented on ${article(a)}.${quote(passage, 120)}${quote(body)}`,
  reply: (a: Article, from: Person, body: string) =>
    `${by(from)} replied in a thread on ${article(a)}.${quote(body)}`,
  suggested: (a: Article, from: Person) =>
    `${by(from)} suggested edits to ${article(a)}.`,
  decided: (a: Article, from: Person, accepted: boolean, passage: string) =>
    `${by(from)} ${accepted ? "accepted" : "rejected"} your suggestion on ${article(a)}.${quote(passage, 120)}`,
  added: (a: Article, from: Person) =>
    `${by(from)} added you to ${article(a)}. You can read it, comment and suggest edits.`,
};

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type Sent = { channel: string; ts: string };

/**
 * Posts one message. `channel` is a channel ID, or a person's Slack ID for a
 * direct message. Returns where it landed, or undefined when Slack refused;
 * `fail` hears why.
 */
export async function post(
  fetcher: Fetch,
  token: string,
  message: {
    channel: string;
    text: string;
    threadTs?: string;
    blocks?: unknown[];
  },
  fail: (reason: string) => void = () => {},
): Promise<Sent | undefined> {
  try {
    const response = await fetcher(POST_MESSAGE, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        channel: message.channel,
        text: message.text,
        ...(message.blocks ? { blocks: message.blocks } : {}),
        ...(message.threadTs ? { thread_ts: message.threadTs } : {}),
        // An article's address is not worth a preview card.
        unfurl_links: false,
        unfurl_media: false,
      }),
      signal: AbortSignal.timeout(5000),
    });
    const answer = (await response.json()) as {
      ok?: boolean;
      error?: string;
      channel?: string;
      ts?: string;
    };
    if (!answer.ok || !answer.channel || !answer.ts) {
      fail(answer.error ?? `HTTP ${response.status}`);
      return undefined;
    }
    return { channel: answer.channel, ts: answer.ts };
  } catch (error) {
    fail(String(error));
    return undefined;
  }
}

/** Who a token belongs to, or why Slack will not say. */
export async function whoAmI(
  fetcher: Fetch,
  token: string,
): Promise<{ bot?: string; workspace?: string; error?: string }> {
  try {
    const response = await fetcher("https://slack.com/api/auth.test", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    const answer = (await response.json()) as {
      ok?: boolean;
      error?: string;
      user?: string;
      team?: string;
    };
    return answer.ok
      ? { bot: answer.user, workspace: answer.team }
      : { error: answer.error ?? `HTTP ${response.status}` };
  } catch (error) {
    return { error: String(error) };
  }
}

// ---------------------------------------------------------------------------
// Polls
//
// A poll is a message with one button per option, the way other Slack polls
// work. A click reaches the site's interactivity URL (/api/slack/interactions),
// which records the vote and answers with the message as it now should be.
// Votes are anonymous: the message shows counts, not names.
// ---------------------------------------------------------------------------

/** Slack allows ten answers; so does the CMS. */
export const POLL_MAX_OPTIONS = 10;
/** The action every vote button carries. */
export const POLL_ACTION = "poll_vote";

/** The options of a poll, one to a line, as many as there can be. */
export function pollOptions(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, POLL_MAX_OPTIONS);
}

export type PollMessage = {
  /** The poll's id in the CMS, which the buttons carry. */
  id: string;
  title: string;
  description?: string;
  options: string[];
  /** Votes for each option. */
  votes: number[];
  url: string;
  endsAt: Date;
  closed: boolean;
};

/** Slack shows the time in each reader's own zone. */
function when(date: Date): string {
  const unix = Math.floor(date.getTime() / 1000);
  return `<!date^${unix}^{date_long_pretty} at {time}|${date.toISOString()}>`;
}

const BAR_WIDTH = 10;

/** "▰▰▰▱▱▱▱▱▱▱ 3 votes (30%)" */
function bar(count: number, total: number): string {
  const filled = total ? Math.round((count / total) * BAR_WIDTH) : 0;
  const share = total ? Math.round((count / total) * 100) : 0;
  return `${"▰".repeat(filled)}${"▱".repeat(BAR_WIDTH - filled)}  ${count} ${count === 1 ? "vote" : "votes"} (${share}%)`;
}

/** The text of a message that cannot show blocks, and of notifications. */
export function pollSummary(title: string): string {
  return `Poll: ${title}`;
}

export function pollBlocks(poll: PollMessage): unknown[] {
  const total = poll.votes.reduce((sum, count) => sum + count, 0);
  const blocks: unknown[] = [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: [
          `:bar_chart: *${link(poll.url, poll.title)}*`,
          ...(poll.description?.trim()
            ? [escape(poll.description.trim())]
            : []),
        ].join("\n"),
      },
    },
  ];
  poll.options.forEach((option, index) => {
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*${escape(option)}*\n${bar(poll.votes[index] ?? 0, total)}`,
      },
      ...(poll.closed
        ? {}
        : {
            accessory: {
              type: "button",
              action_id: POLL_ACTION,
              text: { type: "plain_text", text: "Vote" },
              value: `${poll.id}:${index}`,
            },
          }),
    });
  });
  blocks.push({
    type: "context",
    elements: [
      {
        type: "mrkdwn",
        text: poll.closed
          ? `Closed. ${total} ${total === 1 ? "vote" : "votes"}.`
          : `${total} ${total === 1 ? "vote" : "votes"} so far. Open until ${when(poll.endsAt)}. Click your choice again to take your vote back.`,
      },
    ],
  });
  return blocks;
}

/** Reads the id and option a vote button carries. */
export function parseVote(
  value: string,
): { pollId: string; option: number } | undefined {
  const at = value.lastIndexOf(":");
  const option = Number(value.slice(at + 1));
  if (at < 1 || !Number.isInteger(option) || option < 0) return undefined;
  return { pollId: value.slice(0, at), option };
}

/**
 * Checks that a request is from Slack: it signs `v0:<timestamp>:<body>` with
 * the app's signing secret. Requests older than five minutes are refused, so a
 * captured one cannot be sent again later.
 */
export async function validSignature(
  secret: string,
  timestamp: string | null,
  signature: string | null,
  body: string,
  now = Date.now(),
): Promise<boolean> {
  if (!timestamp || !signature) return false;
  const sent = Number(timestamp);
  if (!Number.isFinite(sent) || Math.abs(now / 1000 - sent) > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`v0:${timestamp}:${body}`),
  );
  const expected = `v0=${[...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")}`;
  // Compared without stopping at the first difference.
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++)
    diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

/** Replaces a message, such as a poll that has closed. */
export async function update(
  fetcher: Fetch,
  token: string,
  sent: Sent,
  message: { text: string; blocks: unknown[] },
  fail: (reason: string) => void = () => {},
): Promise<boolean> {
  try {
    const response = await fetcher("https://slack.com/api/chat.update", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({ channel: sent.channel, ts: sent.ts, ...message }),
      signal: AbortSignal.timeout(5000),
    });
    const answer = (await response.json()) as { ok?: boolean; error?: string };
    if (!answer.ok) fail(answer.error ?? `HTTP ${response.status}`);
    return Boolean(answer.ok);
  } catch (error) {
    fail(String(error));
    return false;
  }
}

/** Answers a click by replacing the message it was on. */
export async function respond(
  fetcher: Fetch,
  responseUrl: string,
  message: { text: string; blocks: unknown[] },
): Promise<void> {
  // Only Slack's own addresses: the URL came in a request body.
  const target = new URL(responseUrl);
  if (target.protocol !== "https:" || target.hostname !== "hooks.slack.com")
    throw new Error("Not a Slack response URL");
  await fetcher(target.href, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ replace_original: true, ...message }),
    signal: AbortSignal.timeout(2500),
  });
}
