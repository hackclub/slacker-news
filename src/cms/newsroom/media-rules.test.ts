import { describe, expect, test } from "bun:test";
import { imageProblem, MAX_IMAGE_BYTES } from "./media-rules";

const ok = { name: "me.png", type: "image/png", size: 1000 };

describe("what a submitter may upload", () => {
  test("accepts pictures", () => {
    expect(imageProblem(ok)).toBeUndefined();
    expect(
      imageProblem({ name: "A.JPEG", type: "image/jpeg; q=1", size: 5 }),
    ).toBeUndefined();
    expect(
      imageProblem({ name: "a.webp", type: "image/webp", size: 5 }),
    ).toBeUndefined();
  });
  test("refuses everything else", () => {
    for (const file of [
      { name: "a.svg", type: "image/svg+xml", size: 5 },
      { name: "a.pdf", type: "application/pdf", size: 5 },
      { name: "a.mp4", type: "video/mp4", size: 5 },
      { name: "a.html", type: "text/html", size: 5 },
    ])
      expect(imageProblem(file)).toBeDefined();
  });
  test("refuses a picture's type with another kind of name, and the reverse", () => {
    expect(
      imageProblem({ name: "a.html", type: "image/png", size: 5 }),
    ).toBeDefined();
    expect(
      imageProblem({ name: "a.png", type: "text/html", size: 5 }),
    ).toBeDefined();
  });
  test("refuses empty and large files", () => {
    expect(imageProblem({ ...ok, size: 0 })).toBeDefined();
    expect(imageProblem({ ...ok, size: MAX_IMAGE_BYTES + 1 })).toBeDefined();
    expect(imageProblem({ ...ok, size: MAX_IMAGE_BYTES })).toBeUndefined();
  });
});
