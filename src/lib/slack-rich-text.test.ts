import { describe, expect, test } from "bun:test";
import {
  parseSlackBlocks,
  SLACK_TOKEN_PATTERN,
  slackMessageMrkdwn,
  truncateSlackWords,
} from "./slack-rich-text";

describe("slackMessageMrkdwn", () => {
  test("prefers the mrkdwn, which keeps links", () => {
    expect(
      slackMessageMrkdwn({
        text: "apply here",
        formattedText: "apply <https://example.com|here>",
      }),
    ).toBe("apply <https://example.com|here>");
  });

  test("falls back to plain text when there is no mrkdwn", () => {
    expect(slackMessageMrkdwn({ text: "plain", formattedText: null })).toBe(
      "plain",
    );
    expect(slackMessageMrkdwn({ text: "plain", formattedText: "" })).toBe(
      "plain",
    );
    expect(slackMessageMrkdwn({ text: "> kept" })).toBe("> kept");
  });

  test("drops quote markers from mrkdwn only", () => {
    expect(
      slackMessageMrkdwn({
        text: "x",
        formattedText: "intro\n> quoted\n&gt; also",
      }),
    ).toBe("intro\nquoted\nalso");
  });
});

describe("truncateSlackWords", () => {
  test("keeps a link with a spaced label in one piece", () => {
    const input = "one <https://example.com|two three> four five six";
    expect(truncateSlackWords(input, 2)).toBe(
      "one <https://example.com|two three>...",
    );
  });
});

describe("parseSlackBlocks dividers", () => {
  test("reads a line of dashes, asterisks or underscores as a divider", () => {
    for (const line of ["---", "-----", "***", "___", "———"]) {
      expect(parseSlackBlocks(`before\n${line}\nafter`)).toEqual([
        { type: "paragraph", text: "before" },
        { type: "divider" },
        { type: "paragraph", text: "after" },
      ]);
    }
  });

  test("keeps a divider between text and a quote", () => {
    expect(parseSlackBlocks("hello\n---\n> wait")).toEqual([
      { type: "paragraph", text: "hello" },
      { type: "divider" },
      { type: "quote", lines: ["wait"] },
    ]);
  });

  test("leaves lists, tables and short dashes alone", () => {
    expect(parseSlackBlocks("--")[0]).toEqual({
      type: "paragraph",
      text: "--",
    });
    expect(parseSlackBlocks("- one\n- two")[0]?.type).toBe("list");
    expect(parseSlackBlocks("| a | b |\n|---|---|\n| 1 | 2 |")[0]?.type).toBe(
      "table",
    );
  });
});

describe("SLACK_TOKEN_PATTERN", () => {
  const tokens = (text: string) =>
    [...text.matchAll(SLACK_TOKEN_PATTERN)].map((m) => m[0]);

  test("styled spans keep links and emoji whole", () => {
    expect(tokens("_see <https://en.wikipedia.org/wiki/A_B|A_B> now_")).toEqual(
      ["_see <https://en.wikipedia.org/wiki/A_B|A_B> now_"],
    );
    expect(tokens("_done :white_check_mark: ok_")).toEqual([
      "_done :white_check_mark: ok_",
    ]);
    expect(tokens("*bold <https://x.test/a*b> on*")).toEqual([
      "*bold <https://x.test/a*b> on*",
    ]);
    expect(tokens("_a < b: c_ and ~x < y~")).toEqual(["_a < b: c_", "~x < y~"]);
  });

  test("an unclosed marker before many units is matched in bounded time", () => {
    for (const text of [
      "_" + ":a:".repeat(5000),
      "_" + "<a>".repeat(5000),
      "*" + "<a>".repeat(5000),
      "**" + "<a>".repeat(5000),
      "~" + "<a>".repeat(5000),
    ]) {
      const started = performance.now();
      tokens(text);
      expect(performance.now() - started).toBeLessThan(1000);
    }
  });
});

describe("whole italic lines", () => {
  test("an italic line keeps its links", () => {
    const blocks = parseSlackBlocks("_see <https://x.test/a_b|a_b> now_");
    expect(JSON.stringify(blocks)).not.toContain('"text":"_see');
  });

  test("an unclosed _ before many links is parsed in bounded time", () => {
    const started = performance.now();
    parseSlackBlocks("_" + "<a>".repeat(5000) + "_x");
    parseSlackBlocks("_" + "<https://x.test/|x>".repeat(2000) + " a");
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
