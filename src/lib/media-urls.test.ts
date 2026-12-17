import { describe, expect, test } from "bun:test";
import { absoluteMediaUrls } from "./media-urls";

describe("absoluteMediaUrls", () => {
  test("rewrites html attributes and markdown images", () => {
    const html = '<img src="/_emdash/api/media/file/a.png" alt="">';
    const md = "![chart](/_emdash/api/media/file/b.png)";
    expect(absoluteMediaUrls(html, "https://cms.example/")).toBe(
      '<img src="https://cms.example/_emdash/api/media/file/a.png" alt="">',
    );
    expect(absoluteMediaUrls(md, "https://cms.example")).toBe(
      "![chart](https://cms.example/_emdash/api/media/file/b.png)",
    );
  });

  test("leaves text alone without an origin or for other paths", () => {
    const html = '<img src="/_emdash/api/media/file/a.png"><a href="/opinion/x/">x</a>';
    expect(absoluteMediaUrls(html, undefined)).toBe(html);
    expect(absoluteMediaUrls('<a href="/opinion/x/">', "https://cms.example")).toBe(
      '<a href="/opinion/x/">',
    );
  });
});
