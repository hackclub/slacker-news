/**
 * Tidies text pasted from Google Docs into the rich-text editor.
 *
 * Google Docs copies a blank line between paragraphs as a `<br>` between them,
 * which the editor keeps as an empty paragraph holding a line break: extra
 * space that takes several backspaces to remove. And it copies a line break
 * inside a paragraph (Shift+Enter) as a `<br>` in it, so lines that look
 * separate are one paragraph, and making one of them a heading makes all of
 * them one.
 *
 * So, in a paste from Google Docs only: blank lines are dropped (paragraph
 * spacing already separates paragraphs), and each line of a paragraph or
 * heading becomes a paragraph or heading of its own. Line breaks in list items
 * and table cells are kept. Pastes from anywhere else are left alone.
 */
import { Plugin, PluginKey } from "@tiptap/pm/state";

const BLOCKS = "p, h1, h2, h3, h4, h5, h6";
/** Where a line break is part of the content, not a paragraph break. */
const KEEP_BREAKS_IN = "li, td, th, pre";

export function fromGoogleDocs(html: string): boolean {
  return /id="docs-internal-guid-/.test(html);
}

/** True when a block shows nothing: no text, no picture. */
function blank(element: Element): boolean {
  return (
    !element.textContent?.replace(/\s|\u200B/g, "") &&
    !element.querySelector("img")
  );
}

/** Splits a paragraph or heading at each line break into blocks of its own. */
function splitAtBreaks(block: Element) {
  const doc = block.ownerDocument;
  let br: Element | null;
  while ((br = block.querySelector("br"))) {
    // Everything before the break moves to a copy of the block, put before it.
    const range = doc.createRange();
    range.setStart(block, 0);
    range.setEndBefore(br);
    const before = block.cloneNode(false) as Element;
    before.appendChild(range.extractContents());
    block.before(before);
    // The break is now at the start of the block, perhaps inside a span.
    br.remove();
  }
}

/** Google Docs' clipboard HTML, tidied; any other HTML is returned as it is. */
export function tidyPastedHtml(html: string, parser = new DOMParser()): string {
  if (!fromGoogleDocs(html)) return html;
  const doc = parser.parseFromString(html, "text/html");
  for (const br of doc.body.querySelectorAll("br")) {
    // A break outside any paragraph is a blank line between paragraphs.
    if (!br.closest(`${BLOCKS}, ${KEEP_BREAKS_IN}`)) br.remove();
  }
  for (const block of doc.body.querySelectorAll(BLOCKS)) {
    if (block.closest(KEEP_BREAKS_IN)) continue;
    splitAtBreaks(block);
  }
  for (const block of doc.body.querySelectorAll(BLOCKS)) {
    if (!block.closest(KEEP_BREAKS_IN) && blank(block)) block.remove();
  }
  return doc.body.innerHTML;
}

export function pastePlugin(): Plugin {
  return new Plugin({
    key: new PluginKey("newsroom-paste"),
    props: { transformPastedHTML: (html) => tidyPastedHtml(html) },
  });
}
