import { describe, expect, test } from "bun:test";
import {
  escape,
  link,
  mention,
  parseVote,
  pollBlocks,
  pollOptions,
  post,
  quote,
  say,
  validSignature,
} from "./slack";

const article = { title: "Stardance <wraps> & up", url: "https://x.test/a|b" };

describe("text", () => {
  test("markup in a title is escaped", () => {
    expect(escape("a <b> & c")).toBe("a &lt;b&gt; &amp; c");
    expect(link(article.url, article.title)).toBe(
      "<https://x.test/a%7Cb|Stardance &lt;wraps&gt; &amp; up>",
    );
  });

  test("a mention needs a Slack ID, and a name cannot fake one", () => {
    expect(mention("Ada", "U012ABCDEF")).toBe("<@U012ABCDEF>");
    expect(mention("Ada")).toBe("Ada");
    expect(mention("<!channel>", "not an id")).toBe("&lt;!channel&gt;");
  });

  test("a quoted note is one line, cut short", () => {
    expect(quote("")).toBe("");
    expect(quote("one\ntwo")).toBe("\n>one two");
    expect(quote("x".repeat(50), 10)).toBe(`\n>${"x".repeat(9)}…`);
  });

  test("events name the article and the person", () => {
    const text = say.changesRequested(
      article,
      { name: "Ed", slackId: "U0EDITOR00" },
      "Tighten the lede",
    );
    expect(text).toContain("<@U0EDITOR00> asked for changes on <https://");
    expect(text).toEndWith("\n>Tighten the lede");
  });
});

describe("post", () => {
  const answer = (body: unknown) => async () => Response.json(body);

  test("sends to a thread and reports where it landed", async () => {
    let sent: Record<string, unknown> = {};
    const fetcher = async (_url: string, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer t");
      return Response.json({ ok: true, channel: "C1", ts: "2.0" });
    };
    const landed = await post(fetcher, "t", {
      channel: "C1",
      text: "hi",
      threadTs: "1.0",
    });
    expect(landed).toEqual({ channel: "C1", ts: "2.0" });
    expect(sent.thread_ts).toBe("1.0");
    expect(sent.unfurl_links).toBe(false);
  });

  test("a refusal or a failure is reported, never thrown", async () => {
    const reasons: string[] = [];
    const fail = (reason: string) => reasons.push(reason);
    const message = { channel: "C1", text: "hi" };
    expect(
      await post(
        answer({ ok: false, error: "not_in_channel" }),
        "t",
        message,
        fail,
      ),
    ).toBeUndefined();
    expect(
      await post(
        async () => {
          throw new Error("offline");
        },
        "t",
        message,
        fail,
      ),
    ).toBeUndefined();
    expect(reasons).toEqual(["not_in_channel", "Error: offline"]);
  });
});

describe("polls", () => {
  const poll = {
    id: "p1",
    title: "Tabs & spaces",
    options: ["Tabs <3", "Spaces"],
    votes: [3, 1],
    url: "https://news.example/polls/tabs/",
    endsAt: new Date("2026-12-05T12:00:00Z"),
    closed: false,
  };
  test("options are the non-empty lines, at most ten", () => {
    expect(pollOptions("a\n\n  b \r\nc")).toEqual(["a", "b", "c"]);
    expect(
      pollOptions(Array.from({ length: 12 }, (_, i) => `o${i}`).join("\n")),
    ).toHaveLength(10);
  });
  test("each option has a vote button and its count", () => {
    const blocks = pollBlocks(poll) as any[];
    expect(blocks[1].text.text).toContain("Tabs &lt;3");
    expect(blocks[1].text.text).toContain("3 votes (75%)");
    expect(blocks[2].text.text).toContain("1 vote (25%)");
    expect(blocks[1].accessory.value).toBe("p1:0");
    expect(blocks[2].accessory.value).toBe("p1:1");
    expect(blocks[0].text.text).toContain("Tabs &amp; spaces");
  });
  test("a closed poll has no buttons", () => {
    const blocks = pollBlocks({ ...poll, closed: true }) as any[];
    expect(blocks.some((block) => block.accessory)).toBe(false);
    expect(JSON.stringify(blocks)).toContain("Closed. 4 votes.");
  });
  test("a vote button's value is read back", () => {
    expect(parseVote("01ABC:3")).toEqual({ pollId: "01ABC", option: 3 });
    expect(parseVote("nonsense")).toBeUndefined();
    expect(parseVote("x:-1")).toBeUndefined();
  });
});

describe("signatures", () => {
  const secret = "8f742231b10e8888abcd99yyyzzz85a5";
  const body = "payload=%7B%7D";
  const now = 1_700_000_000_000;
  const stamp = String(now / 1000);
  async function sign(secret: string, stamp: string, body: string) {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`v0:${stamp}:${body}`),
    );
    return `v0=${[...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  }
  test("accepts Slack's signature", async () => {
    const signature = await sign(secret, stamp, body);
    expect(await validSignature(secret, stamp, signature, body, now)).toBe(
      true,
    );
  });
  test("refuses a wrong body, a wrong secret and an old request", async () => {
    const signature = await sign(secret, stamp, body);
    expect(await validSignature(secret, stamp, signature, "x", now)).toBe(
      false,
    );
    expect(await validSignature("other", stamp, signature, body, now)).toBe(
      false,
    );
    expect(
      await validSignature(secret, stamp, signature, body, now + 400_000),
    ).toBe(false);
    expect(await validSignature(secret, null, signature, body, now)).toBe(
      false,
    );
  });
});
