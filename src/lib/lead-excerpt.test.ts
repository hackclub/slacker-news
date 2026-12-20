import { describe, expect, test } from "bun:test";
import { renderOpeningHtml } from "./lead-excerpt";

describe("lead excerpt sanitizing", () => {
  test("drops event handlers and scripts that follow prose", async () => {
    const html = await renderOpeningHtml(
      'Hello <img src="https://x.test/a.png" onerror="alert(1)"> and <b onclick="alert(2)">bold</b> <script>alert(3)</script><svg onload="alert(4)"></svg>',
      1,
    );
    expect(html).not.toMatch(/onerror|onclick|onload|<script|<svg|alert\(3\)/i);
    expect(html).toContain("<b>bold</b>");
  });

  test("drops script URLs and inline styles", async () => {
    const html = await renderOpeningHtml(
      'Read [this](javascript:alert(1)) <span style="position:fixed" class="slack_user x">@a</span> <img src="javascript:alert(1)"> <iframe src="https://evil.test/"></iframe>',
      1,
    );
    expect(html).not.toMatch(/javascript:|style=|<iframe/i);
    expect(html).toContain('<span class="slack_user">@a</span>');
  });

  test("keeps the formatting an opening uses", async () => {
    const html = await renderOpeningHtml(
      "Some **bold**, _italic_ and `code` with a [link](https://example.com).\n\n- one\n- two",
      2,
    );
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain('<span class="excerpt-link">link</span>');
    expect(html).toContain("<li>one</li>");
  });
});
