import { describe, expect, test } from "bun:test";
import { parseSlackBlocks, slackMessageMrkdwn, truncateSlackWords } from "./slack-rich-text";

describe("slackMessageMrkdwn", () => {
  test("prefers the mrkdwn, which keeps links", () => {
    expect(
      slackMessageMrkdwn({ text: "apply here", formattedText: "apply <https://example.com|here>" }),
    ).toBe("apply <https://example.com|here>");
  });

  test("falls back to plain text when there is no mrkdwn", () => {
    expect(slackMessageMrkdwn({ text: "plain", formattedText: null })).toBe("plain");
    expect(slackMessageMrkdwn({ text: "plain", formattedText: "" })).toBe("plain");
    expect(slackMessageMrkdwn({ text: "> kept" })).toBe("> kept");
  });

  test("drops quote markers from mrkdwn only", () => {
    expect(slackMessageMrkdwn({ text: "x", formattedText: "intro\n> quoted\n&gt; also" })).toBe(
      "intro\nquoted\nalso",
    );
  });
});

describe("truncateSlackWords", () => {
  test("keeps a link with a spaced label in one piece", () => {
    const input = "one <https://example.com|two three> four five six";
    expect(truncateSlackWords(input, 2)).toBe("one <https://example.com|two three>...");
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
    expect(parseSlackBlocks("--")[0]).toEqual({ type: "paragraph", text: "--" });
    expect(parseSlackBlocks("- one\n- two")[0]?.type).toBe("list");
    expect(parseSlackBlocks("| a | b |\n|---|---|\n| 1 | 2 |")[0]?.type).toBe("table");
  });
});
