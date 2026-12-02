# Comments plan

Comments on articles, viewable only while logged in, limited per account per day (two by default, Eastern time) and optionally in all. A comment is a Slack thread reply under the article's card in #news. Posting happens in Slack; the site only reads.

Status: planning. The site side is behind `COMMENTS_CHANNEL_ID` and does nothing until it is set.

## How it fits together

- **slacker-news-rss** posts a card for each new article to #news. The card carries the canonical article URL in its text (today it is only in the blocks) and a line telling readers that thread replies appear on the site.
- **Indigest** ingests thread replies in the comments channel. It stores the card as the parent, extracts the article key (`/news/slug/`, path only) at ingest, and exposes `GET /api/threads?channel=&key=`.
- **Limits** are off unless `COMMENT_LIMITS_ENABLED` is `1` or `true` on the site; the site sends them to Indigest only then, and Indigest holds nothing back without them. When on, they are a pure function of a user's history: replies on article cards ordered by Slack ts, valid while within both limits: `COMMENT_LIMIT_PER_DAY` per day (default 2) in `COMMENT_LIMIT_TIME_ZONE` (default America/New_York), and `COMMENT_LIMIT_TOTAL` ever (default no limit). Deleted comments still count. The site hides anything over a limit whether or not Slack deletion succeeds.
- **Enforcement**: with `COMMENT_OVER_LIMIT=hide` (the default) over-limit replies are only hidden on the site. With `remove`, the site asks Indigest (`overLimit=remove`) to also delete them from Slack through the Prometheus API, using a key owned by a #news channel manager (matmanna/indigest#42). Indigest does so only when its `PROMETHEUS_API_KEY`, `PROMETHEUS_CHANNEL` and `COMMENT_REMOVAL_KEY_IDS` (which must list the site's Indigest key) are set, and only when the comments are next requested. Visibility never depends on that call succeeding.
- **Site** shows the comments on the article page itself, under the "Have something to add to the conversation?" box. Markdown articles stay prerendered: the comments are a deferred server island (`<Comments server:defer />`, one small script fetches it), rendered per request with `Cache-Control: private, no-store`. Logged-out readers see a login link. Slack-sourced articles are already server rendered and include the same component directly. Each comment shows its date and time, links to itself (`#comment-<ts>`, scrolled to once the comments load) and has a "Reply in Slack" link into its thread. A comment that pastes a link to an earlier comment in the same thread is shown nested under it ("replying to @name", with the link itself dropped from its text), three levels deep at most; a thread in Slack is flat, so that link is all there is to go on. Links to the card, to a hidden or deleted comment, or to a later one are ignored. Logged-in readers see a skeleton while the comments load: the prerendered page cannot know who is reading, so the comments section sets a non-HttpOnly `sn_in` marker cookie (cleared on logout) that a small inline script checks.

## Deletes and edits

- `message_deleted` events set `deleted_at` on the row. The content stays in the database but no query, API or feed returns it; a tombstone query exposes only the ts and user so the limit count is stable.
- `message_changed` updates the text and sets `editedAt`; the site shows "edited".
- A `reconcileThread` primitive (also behind `/in rescan`, an API call, and a tiered cron) pages `conversations.replies` to add missed replies, apply edits and tombstone anything Slack no longer returns. It only tombstones after a complete fetch.

## Moderation

All moderation happens in Slack: channel managers delete through Prometheus or the Slack UI, and the resulting `message_deleted` event hides the comment on the site. The site has no reporting or moderation controls of its own.

## Failure modes

- Comments are read through one `getComments(key)` that returns `ok` or `unavailable`, so "no comments" is never confused with "could not check".
- When Indigest is unreachable, times out, rejects the key, or the channel is not in the key's scope, the comments section says comments are unavailable. It responds normally, never with a 500, and the article itself is unaffected.
- No stale answers: unlike the Slack columns, the comments section does not serve a cached result past its TTL while revalidating, because a stale list could show a comment that has since been deleted.
- With `COMMENTS_CHANNEL_ID` unset the section is not rendered at all.
- Indigest never marks a comment deleted from a failed or incomplete Slack lookup (`reconcileThreadDeletions`).
- Existing history is not backfilled: only replies posted after the channel is set up are stored.

## Reply modes and the queue channel

`replyMode` per channel and per user: `off`, `auto`, `review` (publish, and post a Remove card to the queue channel), `manual` (hold until approved in the queue channel). In manual mode an edit sends a published comment back to pending. Limits are checked first, so over-limit replies never enter the queue.

## Testing

Point `COMMENTS_CHANNEL_ID` at a test channel. Vercel previews of the `comments-from-news-channel` branch use `C0CDSH7G760`.
