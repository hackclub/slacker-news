/** @jsxRuntime automatic */
/** @jsxImportSource react */
/**
 * What the newsroom plugin adds to EmDash's admin pages. EmDash reads this
 * module for field widgets and sidebar sections; importing the others runs
 * what they set up on the page.
 *
 *  - rich-review: comments, suggested edits and Slack mentions in the
 *    rich-text editor.
 *  - slack-picker: search as you type in the Slack insert forms.
 *  - submitter-ui: takes editors-only pages and buttons off a submitter's screen.
 *  - newsletter-ui: hides "Email to subscribers" when Loops is not set up.
 *  - profile-page: the Profile page, as React, because it uploads a picture.
 *  - sidebar: the "More options" section and the fields it holds.
 */
import "./rich-review";
import "./slack-picker";
import "./submitter-ui";
import "./newsletter-ui";
import { profilePages } from "./profile-page";
import { SidebarSlots, sidebarWidgets } from "./sidebar";

/** Pages that are React, not blocks: the Profile page takes a file. */
export const pages = profilePages;

/** Field widgets, by name. */
export const fields = { ...sidebarWidgets };

/** Sections of the editor's sidebar. */
export const contentEditorPanels = [
  {
    id: "details",
    title: "More options",
    component: SidebarSlots,
    // Pages only have the body format here.
    collections: ["posts", "changelogs", "pages"],
    order: -10,
  },
];
