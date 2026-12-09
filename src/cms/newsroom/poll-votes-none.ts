/**
 * Stands in for poll-votes.ts when the site is built without EmDash: there are
 * no polls, and nothing here may import EmDash.
 */
import type { PollMessage } from "./slack";

type Voted = (PollMessage & { open: boolean }) | undefined;

export async function vote(
  _pollId: string,
  _option: number,
  _userId: string,
): Promise<Voted> {
  return undefined;
}
