import { describe, expect, test } from "bun:test";
import { SLACK_TOKEN_PATTERN } from "./slack-rich-text";

describe("SLACK_TOKEN_PATTERN", () => {
  const tokens = (text: string) =>
    [...text.matchAll(SLACK_TOKEN_PATTERN)].map((m) => m[0]);

  test("styled spans keep links whole", () => {
    expect(tokens("_see <https://en.wikipedia.org/wiki/A_B|A_B> now_")).toEqual(
      ["_see <https://en.wikipedia.org/wiki/A_B|A_B> now_"],
    );
    expect(tokens("*bold <https://x.test/a*b> on*")).toEqual([
      "*bold <https://x.test/a*b> on*",
    ]);
    expect(tokens("_a < b_ and ~x < y~")).toEqual(["_a < b_", "~x < y~"]);
  });

  test("an unclosed marker before many links is matched in bounded time", () => {
    for (const marker of ["_", "*", "**", "~"]) {
      const started = performance.now();
      tokens(marker + "<a>".repeat(5000));
      expect(performance.now() - started).toBeLessThan(1000);
    }
  });
});
