import {
  getSlackColumns,
  INDIGEST_TIMEOUT_MS,
  type SlackColumnConfig,
} from "./indigest";

// Newsletters are Loops mailing lists. Like Marmalade, we reach Loops through
// a proxy: LOOPS_API_URL is the proxy's base URL and LOOPS_API_KEY the bearer
// token it expects. Loops holds the subscriptions, so this site stores nothing.

export type Newsletter = {
  // Loops mailing list id.
  listId: string;
  column: SlackColumnConfig;
};

function loopsConfigured(): boolean {
  return Boolean(
    import.meta.env.LOOPS_API_URL && import.meta.env.LOOPS_API_KEY,
  );
}

/**
 * LOOPS_NEWSLETTER_LISTS maps Slack column ids to Loops mailing list ids,
 * e.g. "happenings=cl_abc,ship-of-the-week=cl_def". A column with no entry
 * has no newsletter. Without LOOPS_API_URL and LOOPS_API_KEY there are none.
 */
export function getNewsletters(): Newsletter[] {
  if (!loopsConfigured()) return [];

  const lists = new Map<string, string>();
  for (const entry of String(
    import.meta.env.LOOPS_NEWSLETTER_LISTS ?? "",
  ).split(",")) {
    const [column, listId] = entry.split("=").map((part) => part.trim());
    if (column && listId) lists.set(column, listId);
  }

  return getSlackColumns().flatMap((column) => {
    const listId = lists.get(column.column);
    return listId ? [{ listId, column }] : [];
  });
}

async function callLoops(
  method: "GET" | "PUT",
  path: string,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${import.meta.env.LOOPS_API_KEY}`,
    Accept: "application/json",
  };
  const init: RequestInit = {
    method,
    headers,
    signal: AbortSignal.timeout(INDIGEST_TIMEOUT_MS),
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return fetch(new URL(path, import.meta.env.LOOPS_API_URL), init);
}

/** The mailing list ids this email is subscribed to. Not a contact: none. */
export async function getSubscribedListIds(
  email: string,
): Promise<Set<string>> {
  const response = await callLoops(
    "GET",
    `/api/v1/contacts/find?email=${encodeURIComponent(email)}`,
  );
  if (response.status === 404) return new Set();
  if (!response.ok)
    throw new Error(`Loops returned ${response.status} finding a contact`);

  const contacts = (await response.json()) as Array<{
    mailingLists?: Record<string, boolean>;
  }>;
  return new Set(
    Object.entries(contacts[0]?.mailingLists ?? {})
      .filter(([, subscribed]) => subscribed)
      .map(([listId]) => listId),
  );
}

/** Subscribe or unsubscribe an email. Loops creates the contact if new. */
export async function setSubscription(
  email: string,
  listId: string,
  subscribed: boolean,
): Promise<void> {
  const response = await callLoops("PUT", "/api/v1/contacts/update", {
    email,
    mailingLists: { [listId]: subscribed },
  });
  if (!response.ok)
    throw new Error(`Loops returned ${response.status} updating a contact`);
}
