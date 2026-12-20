import { describe, expect, test } from "bun:test";
import { bearerMatches as authorized } from "./bearer";

describe("protected posts token", () => {
  test("accepts the configured bearer token", () => {
    expect(authorized("Bearer s3cret", "s3cret")).toBe(true);
  });

  test("refuses a wrong, missing or differently shaped token", () => {
    expect(authorized("Bearer nope", "s3cret")).toBe(false);
    expect(authorized(null, "s3cret")).toBe(false);
    expect(authorized("s3cret", "s3cret")).toBe(false);
    expect(authorized("Bearer s3cret", undefined)).toBe(false);
    expect(authorized("Bearer ", "")).toBe(false);
  });
});
