/**
 * Turns what the rich-text editor stores (Portable Text) into a markdown
 * syntax tree, for `renderPortableText` in `src/lib/mdx-runtime.ts` to draw.
 *
 * Nothing here is parsed or compiled: what a writer typed only ever becomes
 * text nodes, and components only ever get string attributes, so no article
 * written in the editor can run code on the server.
 *
 * Only what the editor can make is handled. A block of an unknown kind is left
 * out rather than guessed at.
 */
import type {
  BlockContent,
  FootnoteDefinition,
  List,
  ListItem,
  Paragraph,
  PhrasingContent,
  Root,
  RootContent,
} from "mdast";
import type {
  MdxJsxAttribute,
  MdxJsxFlowElement,
  MdxJsxTextElement,
} from "mdast-util-mdx-jsx";
import { COMPONENT_BLOCKS } from "./blocks.mjs";
import { slackTarget } from "./slack-links";
import { INLINE_COMPONENT, safeHref, type PortableBlock } from "./to-mdx";

type Span = { _type: "span"; text: string; marks?: string[] };
type MarkDef = { _key: string; _type: string; href?: string };

const BY_TYPE = new Map(COMPONENT_BLOCKS.map((block) => [block.type, block]));
const FOOTNOTE_DEFINITION = /^\[\^([\w-]+)\]:[ \t]*/;

function attributes(values: Record<string, string>): MdxJsxAttribute[] {
  return Object.entries(values).map(([name, value]) => ({
    type: "mdxJsxAttribute",
    name,
    value,
  }));
}

function inlineTag(
  name: string,
  values: Record<string, string>,
  children: PhrasingContent[] = [],
): MdxJsxTextElement {
  return {
    type: "mdxJsxTextElement",
    name,
    attributes: attributes(values),
    children,
  };
}

/**
 * Text, with line breaks kept, its emoji and formulas as components and its
 * footnote marks as references. A mark with no footnote stays text, as in
 * markdown.
 */
function textNodes(text: string, footnotes: Set<string>): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  const plain = (value: string) =>
    value.split(/(?:\r\n?|\n)(?:[ \t]*(?:\r\n?|\n))*/).forEach((line, i) => {
      if (i > 0) out.push({ type: "break" });
      if (line) out.push({ type: "text", value: line });
    });
  let last = 0;
  for (const match of text.matchAll(INLINE_COMPONENT)) {
    plain(text.slice(last, match.index));
    if (match[1] !== undefined) {
      out.push(inlineTag("M", { d: match[1].trim() }));
    } else if (match[2] !== undefined) {
      const id = match[2].toLowerCase();
      out.push(
        footnotes.has(id)
          ? { type: "footnoteReference", identifier: id, label: match[2] }
          : { type: "text", value: match[0] },
      );
    } else {
      out.push(inlineTag("Emoji", { name: match[3] }));
    }
    last = match.index + match[0].length;
  }
  plain(text.slice(last));
  return out;
}

function spanNodes(
  span: Span,
  defs: Map<string, MarkDef>,
  footnotes: Set<string>,
): PhrasingContent[] {
  const marks = span.marks ?? [];
  // A link to a Slack person or channel is a mention: the site's component
  // takes the place of the linked text, inside the sentence.
  for (const mark of marks) {
    const href = defs.get(mark)?.href;
    const target = typeof href === "string" ? slackTarget(href) : undefined;
    if (!target) continue;
    const name = span.text.trim().replace(/^[@#]/, "");
    return [
      target.kind === "user"
        ? inlineTag("SlackMention", { id: target.id, name })
        : inlineTag("SlackChannel", { id: target.id, label: name }),
    ];
  }
  let nodes: PhrasingContent[] = marks.includes("code")
    ? [{ type: "inlineCode", value: span.text.replace(/\r\n?|\n/g, " ") }]
    : textNodes(span.text, footnotes);
  for (const mark of marks) {
    if (mark === "strong") nodes = [{ type: "strong", children: nodes }];
    else if (mark === "em") nodes = [{ type: "emphasis", children: nodes }];
    else if (mark === "strike-through")
      nodes = [{ type: "delete", children: nodes }];
    else if (mark === "underline") nodes = [inlineTag("u", {}, nodes)];
    else {
      const def = defs.get(mark);
      const url =
        def?._type === "link" && typeof def.href === "string"
          ? safeHref(def.href)
          : undefined;
      if (url) nodes = [{ type: "link", url, children: nodes }];
    }
  }
  return nodes;
}

function inline(
  block: PortableBlock,
  footnotes: Set<string>,
  spans = (block.children ?? []) as Span[],
): PhrasingContent[] {
  const defs = new Map(
    ((block.markDefs ?? []) as MarkDef[]).map((def) => [def._key, def]),
  );
  return spans.flatMap((child) =>
    child?._type === "span" && typeof child.text === "string" && child.text
      ? spanNodes(child, defs, footnotes)
      : [],
  );
}

const hasText = (nodes: PhrasingContent[]) =>
  nodes.some((node) =>
    node.type !== "break" && node.type !== "text"
      ? true
      : node.type === "text" && node.value.trim() !== "",
  );

/** A paragraph that begins `[^name]:` is the text of that footnote. */
function footnoteOf(
  block: PortableBlock,
): { id: string; label: string; spans: Span[] } | undefined {
  if (
    block._type !== "block" ||
    block.listItem ||
    (block.style ?? "normal") !== "normal"
  )
    return undefined;
  const spans = (block.children ?? []) as Span[];
  const first = spans[0];
  if (first?._type !== "span" || typeof first.text !== "string")
    return undefined;
  if (first.marks?.includes("code")) return undefined;
  const match = FOOTNOTE_DEFINITION.exec(first.text);
  if (!match) return undefined;
  return {
    id: match[1].toLowerCase(),
    label: match[1],
    spans: [
      { ...first, text: first.text.slice(match[0].length) },
      ...spans.slice(1),
    ],
  };
}

function componentNode(
  block: PortableBlock,
): MdxJsxFlowElement | Paragraph | undefined {
  const spec = BY_TYPE.get(block._type);
  if (!spec) return undefined;
  const given = (name: string) => {
    const value = block[name];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  const values: Record<string, string> = {};
  for (const field of spec.fields) {
    if (field.action_id === spec.children) continue;
    const value = given(field.action_id);
    if (value !== undefined) values[field.action_id] = value;
  }
  if (spec.children) {
    // A tag with text inside, on a line of its own, is read by MDX as part of
    // a paragraph; drawn the same way here.
    const content = given(spec.children);
    if (content === undefined) return undefined;
    return {
      type: "paragraph",
      children: [
        inlineTag(spec.tag, values, [{ type: "text", value: content }]),
      ],
    };
  }
  return {
    type: "mdxJsxFlowElement",
    name: spec.tag,
    attributes: attributes(values),
    children: [],
  };
}

/** The syntax tree for a list of Portable Text blocks. */
export function portableTextToMdast(blocks: unknown): Root {
  const root: Root = { type: "root", children: [] };
  if (!Array.isArray(blocks)) return root;
  const all = (blocks as PortableBlock[]).filter(
    (raw) => raw && typeof raw === "object",
  );
  const footnotes = new Set(
    all.flatMap((raw) => {
      const note = footnoteOf(raw);
      return note ? [note.id] : [];
    }),
  );

  // Open lists, outermost first, while consecutive list items come in.
  let lists: { list: List; level: number }[] = [];

  for (const raw of all) {
    if (raw._type === "block" && raw.listItem) {
      const level = Math.max(1, Math.min(raw.level ?? 1, 10));
      const ordered = raw.listItem === "number";
      while (lists.length && lists.at(-1)!.level > level) lists.pop();
      let top = lists.at(-1);
      if (top && top.level === level && top.list.ordered !== ordered) {
        lists.pop();
        top = lists.at(-1);
      }
      if (!top || top.level < level) {
        const list: List = {
          type: "list",
          ordered,
          spread: false,
          children: [],
        };
        if (ordered) list.start = 1;
        const parent = top?.list.children.at(-1);
        if (parent) parent.children.push(list);
        else root.children.push(list);
        lists.push({ list, level });
        top = lists.at(-1);
      }
      const item: ListItem = {
        type: "listItem",
        spread: false,
        children: [{ type: "paragraph", children: inline(raw, footnotes) }],
      };
      top!.list.children.push(item);
      continue;
    }
    lists = [];

    let node: RootContent | undefined;
    const note = footnoteOf(raw);
    if (note) {
      const definition: FootnoteDefinition = {
        type: "footnoteDefinition",
        identifier: note.id,
        label: note.label,
        children: [
          { type: "paragraph", children: inline(raw, footnotes, note.spans) },
        ],
      };
      node = definition;
    } else if (raw._type === "block") {
      {
        const children = inline(raw, footnotes);
        const depth = /^h([1-6])$/.exec(raw.style ?? "")?.[1];
        const paragraph: Paragraph = { type: "paragraph", children };
        if (depth) {
          node = {
            type: "heading",
            depth: Number(depth) as 1 | 2 | 3 | 4 | 5 | 6,
            children,
          };
        } else if (!hasText(children)) {
          node = undefined;
        } else if (raw.style === "blockquote") {
          node = { type: "blockquote", children: [paragraph as BlockContent] };
        } else {
          node = paragraph;
        }
      }
    } else if (raw._type === "break") {
      node = { type: "thematicBreak" };
    } else if (raw._type === "code") {
      const lang =
        typeof raw.language === "string"
          ? raw.language.replace(/[^\w+#.-]/g, "").slice(0, 30)
          : "";
      node = {
        type: "code",
        lang: lang || null,
        value: typeof raw.code === "string" ? raw.code : "",
      };
    } else if (raw._type === "image") {
      const url = (raw.asset as { url?: string } | undefined)?.url;
      const src = typeof url === "string" ? safeHref(url) : undefined;
      if (src)
        node = {
          type: "paragraph",
          children: [
            {
              type: "image",
              url: src,
              alt: typeof raw.alt === "string" ? raw.alt : "",
            },
          ],
        };
    } else {
      node = componentNode(raw);
    }
    if (node) root.children.push(node);
  }
  return root;
}
