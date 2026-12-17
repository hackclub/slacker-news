import { describe, expect, test } from "bun:test";
import {
  articleLmx,
  Loops,
  loopsConfigured,
  newsletterLists,
  newsletterMode,
  sendArticle,
  xml,
  type NewsletterRecord,
} from "./newsletter";

const article = {
  title: "Prizes & <rules>",
  excerpt: "First paragraph.\n\nSecond   paragraph.",
  url: "https://news.example/news/prizes/?a=1&b=2",
  column: "news",
};

describe("settings", () => {
  test("the mode defaults to draft", () => {
    expect(newsletterMode(undefined)).toBe("draft");
    expect(newsletterMode("nonsense")).toBe("draft");
    expect(newsletterMode("send")).toBe("send");
    expect(newsletterMode("off")).toBe("off");
  });
  test("lists are read as the site reads them", () => {
    const lists = newsletterLists(" news = a1 ,opinion=b2,broken,=x");
    expect([...lists]).toEqual([
      ["news", "a1"],
      ["opinion", "b2"],
    ]);
    expect(newsletterLists(undefined).size).toBe(0);
  });
  test("Loops counts as set up only with an address, a key and a list", () => {
    const full = {
      LOOPS_API_URL: "https://loops.test",
      LOOPS_API_KEY: "k",
      LOOPS_NEWSLETTER_LISTS: "news=a1",
    };
    expect(loopsConfigured(full)).toBe(true);
    expect(loopsConfigured({ ...full, LOOPS_API_KEY: undefined })).toBe(false);
    expect(loopsConfigured({ ...full, LOOPS_API_URL: "" })).toBe(false);
    expect(loopsConfigured({ ...full, LOOPS_NEWSLETTER_LISTS: "broken" })).toBe(
      false,
    );
  });
});

describe("the email", () => {
  test("text is escaped and paragraphs are kept apart", () => {
    const lmx = articleLmx(article);
    expect(lmx).toContain("<H1>Prizes &amp; &lt;rules&gt;</H1>");
    expect(lmx).toContain("<Paragraph>First paragraph.</Paragraph>");
    expect(lmx).toContain("<Paragraph>Second paragraph.</Paragraph>");
    expect(lmx).toContain(
      'href="https://news.example/news/prizes/?a=1&amp;b=2"',
    );
    expect(xml('"x"')).toBe("&quot;x&quot;");
  });
});

/** A Loops that answers like the spec says, and keeps what it was sent. */
function fake(options: { failOn?: string } = {}) {
  const calls: { method: string; path: string; body: any }[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method ?? "GET", path, body });
    if (options.failOn && path.includes(options.failOn))
      return new Response(JSON.stringify({ message: "nope" }), { status: 401 });
    if (path === "/api/v1/campaigns")
      return Response.json(
        { id: "c1", emailMessageId: "m1", emailMessageContentRevisionId: "r1" },
        { status: 201 },
      );
    if (path.startsWith("/api/v1/email-messages/"))
      return Response.json({ contentRevisionId: "r2" });
    return Response.json({ id: "c1", status: "Scheduled" });
  };
  return { calls, loops: new Loops(fetcher, "https://proxy.test", "key") };
}

const run = (
  loops: Loops,
  mode: "draft" | "send",
  record?: NewsletterRecord | null,
) => {
  const saved: NewsletterRecord[] = [];
  return {
    saved,
    done: sendArticle(
      loops,
      { mode, listId: "L1", slug: "prizes", article, record },
      async (r) => void saved.push(structuredClone(r)),
    ),
  };
};

describe("sending", () => {
  test("send mode creates, fills and schedules it now", async () => {
    const { calls, loops } = fake();
    const { done } = run(loops, "send");
    const record = await done;
    expect(record.done).toBe(true);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /api/v1/campaigns",
      "POST /api/v1/email-messages/m1",
      "POST /api/v1/campaigns/c1",
    ]);
    expect(calls[1].body.expectedRevisionId).toBe("r1");
    expect(calls[1].body.subject).toBe(article.title);
    expect(calls[2].body).toEqual({
      mailingListId: "L1",
      scheduling: { method: "now" },
    });
  });
  test("draft mode points it at the list but does not schedule", async () => {
    const { calls, loops } = fake();
    await run(loops, "draft").done;
    expect(calls[2].body).toEqual({ mailingListId: "L1" });
  });
  test("a failure is recorded, and a retry resumes where it stopped", async () => {
    const first = fake({ failOn: "/email-messages/" });
    const failed = await run(first.loops, "send").done;
    expect(failed.done).toBe(false);
    expect(failed.error).toContain("401: nope");
    expect(failed.campaignId).toBe("c1");

    const second = fake();
    const again = await run(second.loops, "send", failed).done;
    expect(again.done).toBe(true);
    // No second campaign.
    expect(second.calls.map((c) => c.path)).toEqual([
      "/api/v1/email-messages/m1",
      "/api/v1/campaigns/c1",
    ]);
  });
  test("each step is saved as it completes", async () => {
    const { loops } = fake();
    const { done, saved } = run(loops, "send");
    await done;
    expect(saved.map((r) => [!!r.campaignId, !!r.contentSet, r.done])).toEqual([
      [true, false, false],
      [true, true, false],
      [true, true, true],
    ]);
  });
});
