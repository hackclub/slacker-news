/**
 * Where the votes of Slack polls are kept, and how a click on a vote button is
 * handled. It reads and writes EmDash's database directly, because Slack's
 * request reaches the site's own route (src/pages/api/slack/interactions.ts),
 * not the plugin.
 *
 *  - `polls` in the newsroom plugin's storage: where each poll was posted;
 *  - `pollVotes`: one row per voter, keyed `<poll id>:<Slack user id>`.
 *
 * A person has one vote per poll. Choosing another option moves it, and
 * choosing the same one again takes it back.
 */
import { getDb } from "emdash/runtime";
import { sql } from "kysely";
import { jsonField, nowText } from "../sql-dialect";
import { pollOptions, type PollMessage } from "./slack";

/** What the plugin remembers about a poll it posted. */
export type PollRecord = {
  id: string;
  slug: string;
  channel: string;
  ts: string;
  /** The poll's page on the site, which the message links to. */
  url: string;
  closed?: boolean;
};

const PLUGIN = "newsroom";

/** Votes for each of `count` options, by poll id. */
export async function allVotes(): Promise<Map<string, number[]>> {
  const { rows } = await sql<{ poll: string; option: number; votes: number }>`
    select ${jsonField("data", "pollId")} as poll,
           ${jsonField("data", "option")} as option,
           count(*) as votes
      from _plugin_storage
     where plugin_id = ${PLUGIN} and collection = 'pollVotes'
     group by 1, 2
  `.execute(await getDb());
  const byPoll = new Map<string, number[]>();
  for (const { poll, option, votes } of rows) {
    const counts = byPoll.get(poll) ?? [];
    counts[option] = Number(votes);
    byPoll.set(poll, counts);
  }
  return byPoll;
}

/** Votes for each option of a poll, zero where nobody chose it. */
export async function tally(
  pollId: string,
  optionCount: number,
): Promise<number[]> {
  const counts = (await allVotes()).get(pollId) ?? [];
  return Array.from({ length: optionCount }, (_, index) => counts[index] ?? 0);
}

/** The poll as the message should show it, if it is a published poll. */
export async function pollMessage(
  pollId: string,
  now = new Date(),
): Promise<(PollMessage & { open: boolean }) | undefined> {
  const db = await getDb();
  const found = await sql<{
    title: string;
    description: string | null;
    options: string;
    starts_at: string;
    ends_at: string;
  }>`
    select title, description, options, starts_at, ends_at from ec_polls
     where id = ${pollId} and status = 'published' and deleted_at is null
  `.execute(db);
  const row = found.rows[0];
  if (!row) return undefined;
  const record = await sql<{ data: string }>`
    select data from _plugin_storage
     where plugin_id = ${PLUGIN} and collection = 'polls' and id = ${pollId}
  `.execute(db);
  if (!record.rows[0]) return undefined;
  const posted = JSON.parse(record.rows[0].data) as PollRecord;
  const options = pollOptions(row.options);
  const endsAt = new Date(row.ends_at);
  const open =
    !posted.closed &&
    new Date(row.starts_at) <= now &&
    endsAt > now &&
    options.length >= 2;
  return {
    id: pollId,
    title: row.title,
    description: row.description ?? undefined,
    options,
    votes: await tally(pollId, options.length),
    url: posted.url,
    endsAt,
    closed: !open,
    open,
  };
}

/**
 * Records a vote and returns how it now stands, or undefined when the poll is
 * closed or the option does not exist.
 */
export async function vote(
  pollId: string,
  option: number,
  userId: string,
  now = new Date(),
) {
  const poll = await pollMessage(pollId, now);
  if (!poll) return undefined;
  if (!poll.open || option >= poll.options.length) return poll;
  const key = `${pollId}:${userId}`;
  const db = await getDb();
  const had = await sql<{ option: number }>`
    select ${jsonField("data", "option")} as option from _plugin_storage
     where plugin_id = ${PLUGIN} and collection = 'pollVotes' and id = ${key}
  `.execute(db);
  if (had.rows[0] && Number(had.rows[0].option) === option) {
    await sql`
      delete from _plugin_storage
       where plugin_id = ${PLUGIN} and collection = 'pollVotes' and id = ${key}
    `.execute(db);
  } else {
    const data = JSON.stringify({ pollId, option, userId });
    await sql`
      insert into _plugin_storage (plugin_id, collection, id, data)
      values (${PLUGIN}, 'pollVotes', ${key}, ${data})
      on conflict (plugin_id, collection, id)
      do update set data = excluded.data, updated_at = ${nowText()}
    `.execute(db);
  }
  return { ...poll, votes: await tally(pollId, poll.options.length) };
}
