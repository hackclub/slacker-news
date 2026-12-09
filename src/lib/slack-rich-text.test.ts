import { describe, expect, test } from "bun:test";
import { slackMessageMrkdwn, truncateSlackWords } from "./slack-rich-text";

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
