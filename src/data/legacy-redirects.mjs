export const legacyRedirects = {
  "/3-months-at-hack-club": "/opinion/3-months-at-hack-club",
  "/against-moderation-transparency":
    "/opinion/against-moderation-transparency",
  "/better-goodbye": "/opinion/better-goodbye",
  "/community-privacy-policy": "/news/community-privacy-policy",
  "/confessions-new-owners": "/news/confessions-new-owners",
  "/how-to-get-a-gap-year": "/opinion/how-to-get-a-gap-year",
  "/introducing-mole": "/news/introducing-mole",
  "/nasa-stardance": "/news/nasa-stardance",
  "/new-hq": "/news/new-hq",
  "/prometheus-distributed-care": "/news/prometheus-distributed-care",
  "/prometheus-mole": "/opinion/prometheus-mole",
  "/quality-integrity-manager": "/essays/quality-integrity-manager",
  "/set-your-own-manager": "/news/set-your-own-manager",
  "/slack-readme": "/news/slack-readme",
  "/slack-survey": "/news/slack-survey",
  "/three-futures-slack": "/essays/three-futures-slack",
  "/tragedy-anticommons": "/opinion/tragedy-anticommons",
  "/transparency-debate": "/news/transparency-debate",
  "/welcome-to-slacker-news": "/news/welcome-to-slacker-news",
  "/changelog/ysws-progress-report-1": "/reports/ysws-progress-report-1",
  // The YSWS Quality & Integrity reports were changelogs until they moved to
  // Reports. /feed.xml still names the old addresses (see movedStories).
  "/changelogs/ysws-progress-report-1": "/reports/ysws-progress-report-1",
  "/changelogs/ysws-progress-report-2": "/reports/ysws-progress-report-2",
  "/changelogs/ysws-progress-report-3": "/reports/ysws-progress-report-3",
};

// Stories that moved, by their new address, with the address a feed reader
// first saw them at. A feed item's GUID is its link, so /feed.xml keeps linking
// the old address (which redirects) to avoid showing these as new items.
export const movedStories = {
  "/reports/ysws-progress-report-1/": "/changelogs/ysws-progress-report-1/",
  "/reports/ysws-progress-report-2/": "/changelogs/ysws-progress-report-2/",
  "/reports/ysws-progress-report-3/": "/changelogs/ysws-progress-report-3/",
};
