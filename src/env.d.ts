/// <reference path="../.astro/types.d.ts" />

declare namespace App {
  interface Locals {
    user: (import("better-auth").User & { slackId?: string | null }) | null;
    session: import("better-auth").Session | null;
    // Set by the comments section: show the name a message came with, and let
    // the browser swap in the looked-up one, instead of waiting for it.
    deferSlackNames?: boolean;
  }
}
