import { describe, expect, test } from "bun:test";
import { openingBlocks, renderOpeningHtml } from "./lead-excerpt";

describe("lead excerpt inline components", () => {
  test("reads props written as quoted strings", async () => {
    const html = await renderOpeningHtml(
      'Join <SlackChannel id="ship" /> or ask <SlackMention name="ani" id="U01D9DWGEB0" />.',
      1,
    );
    expect(html).toContain('<span class="slack_channel">#ship</span>');
    expect(html).toContain('<span class="slack_user">@ani</span>');
  });

  test("reads props written as expressions, as the CMS does", async () => {
    const html = await renderOpeningHtml(
      'a card in <SlackChannel id={"C0BJ6LTLAFJ"} label={"news"} /> and <SlackMention name={"ani"} id={"U01D9DWGEB0"} /> :<Emoji name={"party-parrot"} />',
      1,
    );
    expect(html).toContain('<span class="slack_channel">#news</span>');
    expect(html).toContain('<span class="slack_user">@ani</span>');
    expect(html).toContain("/emojis/party-parrot/r");
  });

  test("looks a channel up by id when it has no label", async () => {
    const html = await renderOpeningHtml('see <SlackChannel id={"C0BJ6LTLAFJ"} />', 1);
    expect(html).toContain('data-slack-channel-id="C0BJ6LTLAFJ"');
    expect(html).toContain("#C0BJ6LTLAFJ");
  });

  test("does not read a prop from the middle of another name", () => {
    const [block] = openingBlocks('x <SlackChannel data-id="nope" id="real" />', 1);
    expect(block).toBe('x <span class="slack_channel">#real</span>');
  });
});
