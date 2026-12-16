import { describe, expect, test } from "bun:test";
import {
  cleanHtml,
  selectRemote,
  parseRemotePosts,
  remotePosts,
  type RemoteOptions,
} from "./remote-content";

const post = (over: Record<string, unknown> = {}) => ({
  id: "news/hello",
  title: "Hello",
  date: "2026-12-01T00:00:00.000Z",
  body: "Hi there.",
  html: "<p>Hi there.</p>",
  ...over,
});
const feed = (...posts: unknown[]) => ({ version: 1, posts });
const reply = (body: unknown, status = 200) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
  });

describe("parseRemotePosts", () => {
  test("keeps a good post", () => {
    const [entry] = parseRemotePosts(feed(post({ author: ["A", "B"] })));
    expect(entry.id).toBe("news/hello");
    expect(entry.data.date).toEqual(new Date("2026-12-01T00:00:00.000Z"));
    expect(entry.data.author).toEqual(["A", "B"]);
  });

  test("keeps a changelog and still drops an unknown section", () => {
    const entries = parseRemotePosts(
      feed(post({ id: "changelogs/hello" }), post({ id: "polls/hello" })),
    );
    expect(entries.map((entry) => entry.id)).toEqual(["changelogs/hello"]);
  });

  test("keeps a series name, trimmed, and drops an empty one", () => {
    const [named, empty] = parseRemotePosts(
      feed(
        post({ series: "  Shops are crabs " }),
        post({ id: "news/two", series: "  " }),
      ),
    );
    expect(named.data.series).toBe("Shops are crabs");
    expect(empty.data.series).toBeUndefined();
  });

  test("drops bad entries one by one and keeps the rest", () => {
    const got = parseRemotePosts(
      feed(
        post(),
        post({ id: "../etc/passwd" }),
        post({ id: "news/no-title", title: "" }),
        post({ id: "news/bad-date", date: "soon" }),
        post({ id: "other/category" }),
        post({ id: "news/hello" }),
        null,
        "text",
        post({ id: "opinion/fine" }),
      ),
    );
    expect(got.map((p) => p.id)).toEqual(["news/hello", "opinion/fine"]);
  });

  test("refuses another contract version and non-objects", () => {
    expect(parseRemotePosts({ version: 2, posts: [post()] })).toEqual([]);
    expect(parseRemotePosts(null)).toEqual([]);
    expect(parseRemotePosts("x")).toEqual([]);
    expect(parseRemotePosts({ version: 1 })).toEqual([]);
  });

  test("sanitises the html", () => {
    const [entry] = parseRemotePosts(
      feed(post({ html: '<p onclick="x()">a</p><script>alert(1)</script>' })),
    );
    expect(entry.html).toBe("<p>a</p>");
  });
});

describe("cleanHtml", () => {
  test("keeps images and YouTube embeds, drops other iframes and javascript links", () => {
    expect(cleanHtml('<img src="https://x.test/a.png" alt="a">')).toContain(
      "<img",
    );
    expect(
      cleanHtml('<iframe src="https://www.youtube.com/embed/abc"></iframe>'),
    ).toContain("<iframe");
    expect(
      cleanHtml('<iframe src="https://www.youtube.com/watch?v=abc"></iframe>'),
    ).not.toContain("<iframe");
    expect(
      cleanHtml(
        '<iframe src="https://www.youtube.com.evil.test/embed/a"></iframe>',
      ),
    ).not.toContain("<iframe");
    expect(
      cleanHtml('<iframe src="https://evil.test/"></iframe>'),
    ).not.toContain("iframe");
    expect(cleanHtml('<a href="javascript:alert(1)">x</a>')).not.toContain(
      "javascript",
    );
  });
});

describe("remotePosts", () => {
  const make = (
    fetchImpl: (url: string) => Promise<Response>,
    extra: Partial<RemoteOptions> = {},
  ) => {
    const calls: string[] = [];
    const warnings: string[] = [];
    let time = 1_000_000;
    const get = remotePosts({
      url: "https://cms.test/",
      fetch: ((url: string) => {
        calls.push(url);
        return fetchImpl(url);
      }) as unknown as typeof fetch,
      now: () => time,
      warn: (m) => warnings.push(m),
      ...extra,
    });
    return {
      get,
      calls,
      warnings,
      tick: (ms: number) => {
        time += ms;
      },
    };
  };

  test("does nothing without a URL", async () => {
    const calls: string[] = [];
    const get = remotePosts({
      url: "",
      fetch: ((u: string) => {
        calls.push(u);
        return reply({});
      }) as unknown as typeof fetch,
    });
    // An empty URL falls through to the environment, which tests leave unset.
    delete process.env.CMS_CONTENT_URL;
    expect(await get()).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("fetches from the contract path and caches", async () => {
    const t = make(async () => reply(feed(post())));
    expect((await t.get()).length).toBe(1);
    await t.get();
    expect(t.calls).toEqual(["https://cms.test/api/public/posts.json"]);
    t.tick(61_000);
    await t.get();
    expect(t.calls.length).toBe(2);
  });

  test("reads members-only posts with the token and marks them", async () => {
    let auth: string | null = null;
    const get = remotePosts({
      url: "https://cms.test",
      path: "/api/protected/posts.json",
      token: () => "s3cret",
      fetch: ((url: string, init: RequestInit) => {
        auth = new Headers(init.headers).get("authorization");
        expect(url).toBe("https://cms.test/api/protected/posts.json");
        return Promise.resolve(reply(feed(post())));
      }) as unknown as typeof fetch,
    });
    const entries = await get();
    expect(auth).toBe("Bearer s3cret");
    expect(entries.map((e) => e.membersOnly)).toEqual([true]);
  });

  test("reads no members-only posts without a token", async () => {
    const calls: string[] = [];
    const get = remotePosts({
      url: "https://cms.test",
      path: "/api/protected/posts.json",
      token: () => undefined,
      fetch: ((u: string) => {
        calls.push(u);
        return reply(feed(post()));
      }) as unknown as typeof fetch,
    });
    expect(await get()).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("uses the old answer while a new one loads", async () => {
    let release: (response: Response) => void = () => {};
    let first = true;
    const t = make(() => {
      if (first) {
        first = false;
        return Promise.resolve(reply(feed(post({ id: "news/one" }))));
      }
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    });
    expect((await t.get()).map((e) => e.id)).toEqual(["news/one"]);
    t.tick(61_000);
    // The CMS has not answered, yet the call returns at once with the old one.
    expect((await t.get()).map((e) => e.id)).toEqual(["news/one"]);
    expect(t.calls.length).toBe(2);
    release(reply(feed(post({ id: "news/two" }))));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await t.get()).map((e) => e.id)).toEqual(["news/two"]);
  });

  test("returns nothing, and does not throw, when the CMS is down", async () => {
    const t = make(async () => {
      throw new Error("connect ECONNREFUSED");
    });
    expect(await t.get()).toEqual([]);
    expect(t.warnings.length).toBe(1);
  });

  test("treats HTTP errors, bad JSON and a wrong contract as down", async () => {
    for (const body of [
      reply("nope", 502),
      reply("<html>"),
      reply({ version: 9, posts: [post()] }),
    ]) {
      const t = make(async () => body);
      expect(await t.get()).toEqual([]);
    }
  });

  test("keeps the last good answer when the CMS goes away", async () => {
    let up = true;
    const t = make(async () => {
      if (up) return reply(feed(post()));
      throw new Error("down");
    });
    expect((await t.get()).length).toBe(1);
    up = false;
    t.tick(61_000);
    expect((await t.get()).length).toBe(1);
  });

  test("leaves a failing CMS alone for the back-off", async () => {
    const t = make(async () => {
      throw new Error("down");
    });
    await t.get();
    await t.get();
    await t.get();
    expect(t.calls.length).toBe(1);
    t.tick(31_000);
    await t.get();
    expect(t.calls.length).toBe(2);
  });

  test("shares one request between callers at the same moment", async () => {
    const t = make(async () => reply(feed(post())));
    await Promise.all([t.get(), t.get(), t.get()]);
    expect(t.calls.length).toBe(1);
  });

  test("gives up on a CMS that never answers", async () => {
    const t = make(
      (_url) =>
        new Promise<Response>((_, reject) =>
          setTimeout(() => reject(new Error("timeout")), 10),
        ),
      { timeoutMs: 5 },
    );
    expect(await t.get()).toEqual([]);
  });
});

describe("selectRemote", () => {
  const entries = parseRemotePosts(
    feed(post({ id: "news/old" }), post({ id: "news/new" })),
  );
  test("shows only posts the repository does not have", () => {
    expect(selectRemote(entries, ["news/old"], false).map((e) => e.id)).toEqual(
      ["news/new"],
    );
  });
  test("lets the CMS replace files when asked", () => {
    expect(selectRemote(entries, ["news/old"], true).length).toBe(2);
  });
});
