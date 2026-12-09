import type { APIRoute } from "astro";
import { vote } from "#poll-votes";
import { cmsEnabled } from "#content-source";
import {
  parseVote,
  pollBlocks,
  pollSummary,
  POLL_ACTION,
  respond,
  validSignature,
} from "../../../cms/newsroom/slack";

export const prerender = false;

/**
 * POST /api/slack/interactions: where Slack sends a click on a poll's vote
 * button. Set it as the Interactivity Request URL of the Slack app. Slack signs
 * every request with the app's signing secret (SLACK_SIGNING_SECRET), which is
 * checked before anything else is read.
 *
 * Slack's own origin check is off for this route only (see src/middleware.ts),
 * because Slack does not send an Origin header.
 */
export const POST: APIRoute = async ({ request }) => {
  const secret = process.env.SLACK_SIGNING_SECRET;
  if (!cmsEnabled || !secret) return new Response("Not found", { status: 404 });

  const body = await request.text();
  const signed = await validSignature(
    secret,
    request.headers.get("x-slack-request-timestamp"),
    request.headers.get("x-slack-signature"),
    body,
  );
  if (!signed) return new Response("Bad signature", { status: 401 });

  let payload: {
    type?: string;
    user?: { id?: string };
    response_url?: string;
    actions?: { action_id?: string; value?: string }[];
  };
  try {
    payload = JSON.parse(new URLSearchParams(body).get("payload") ?? "");
  } catch {
    return new Response("Bad payload", { status: 400 });
  }

  const action = payload.actions?.find(
    (item) => item.action_id === POLL_ACTION,
  );
  const choice = parseVote(action?.value ?? "");
  // Anything else Slack sends (a different button, a closed dialog) is fine
  // to ignore.
  if (payload.type !== "block_actions" || !choice || !payload.user?.id)
    return new Response(null, { status: 200 });

  const poll = await vote(choice.pollId, choice.option, payload.user.id);
  if (poll && payload.response_url) {
    try {
      await respond((url, init) => fetch(url, init), payload.response_url, {
        text: pollSummary(poll.title),
        blocks: pollBlocks(poll),
      });
    } catch (error) {
      console.warn("[polls] Could not update the poll in Slack:", error);
    }
  }
  return new Response(null, { status: 200 });
};
