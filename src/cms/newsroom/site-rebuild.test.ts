import { expect, test } from "bun:test";
import { siteRebuilder } from "./site-rebuild";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("does nothing without a hook URL", () => {
  delete process.env.SITE_DEPLOY_HOOK_URL;
  expect(siteRebuilder({ url: "" })()).toBe(false);
});

test("turns several requests into one POST", async () => {
  const calls: { url: string; method?: string }[] = [];
  const go = siteRebuilder({
    url: "https://hook.test/x",
    delayMs: 5,
    fetch: (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method });
      return new Response("ok");
    }) as unknown as typeof fetch,
  });
  go();
  go();
  go();
  await wait(30);
  expect(calls).toEqual([{ url: "https://hook.test/x", method: "POST" }]);
  go();
  await wait(30);
  expect(calls.length).toBe(2);
});

test("logs a failure and does not throw", async () => {
  const warnings: string[] = [];
  const go = siteRebuilder({
    url: "https://hook.test/x",
    delayMs: 1,
    warn: (m) => warnings.push(m),
    fetch: (async () => {
      throw new Error("down");
    }) as unknown as typeof fetch,
  });
  go();
  await wait(30);
  expect(warnings.length).toBe(1);
});
