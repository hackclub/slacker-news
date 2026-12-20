export type Token =
  | { type: "text"; value: string }
  | { type: "mention"; id: string; name: string }
  | { type: "channel"; id: string; name?: string }
  | { type: "channel-candidate"; value: string }
  | { type: "link"; url: string; label: string }
  | { type: "emoji"; name: string }
  | { type: "code"; value: string }
  | { type: "bold" | "italic" | "strike"; children: Token[] };

// Slack escapes these three characters in mrkdwn.
/**
 * The tokens of Slack mrkdwn, in the order they are tried. Triple-backtick
 * blocks come first so their fences never pair up as inline code. Styled spans
 * treat <...> (and, in italics, :emoji:) as one unit, so a link inside them can
 * carry markers (like the _ in a Wikipedia URL) without ending the span.
 *
 * Inside a styled span each character can be read only one way: a < or : that
 * does not start a unit is matched on its own. Overlapping alternatives there
 * made an unclosed marker backtrack exponentially on published text.
 */
export const SLACK_TOKEN_PATTERN =
  /(```[\s\S]*?```|`[^`\n]+`|\*\*(?:<[^>\n]*>|<(?![^>\n]*>)|[^*\n<])+?\*\*|\*(?:<[^>\n]*>|<(?![^>\n]*>)|[^*\n<])+?\*|(?<!\w)_(?:<[^>\n]*>|<(?![^>\n]*>)|:[A-Za-z0-9_+-]+:|:(?![A-Za-z0-9_+-]+:)|[^_\n<:])+?_(?!\w)|(?<!\w)~(?:<[^>\n]*>|<(?![^>\n]*>)|[^~\n<])+?~(?!\w)|<(?:https?:\/\/|mailto:)[^>|\s]+(?:\|[^>]*)?>|<@[^>]+>|<![^>]+>|<#.+?>|#[A-Za-z0-9][A-Za-z0-9_-]*|:[A-Za-z0-9_+-]+:|\b(?<![@\w.<&!#])(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#][^\s<>'"]*)?(?![a-z0-9-]))/gi;

export function decodeSlackEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export type SlackBlock =
  | { type: "paragraph"; text: string }
  | { type: "quote"; lines: string[] }
  | { type: "divider" }
  | { type: "code"; text: string }
  | { type: "heading"; level: 2 | 3 | 4; text: string }
  | {
      type: "table";
      align: SlackTableAlign[];
      header: string[];
      rows: string[][];
    }
  | { type: "list"; ordered: boolean; start: number; items: SlackListItem[] };

export type SlackTableAlign = "left" | "center" | "right" | undefined;

export type SlackListItem = { text: string; children: SlackBlock[] };

// Numbered items take one or two digits, so a line opening with a year
// ("2026. What a year") stays a paragraph.
const listLine = /^( *)(•|◦|▪︎?|-|\d{1,2}\.) (.*)$/;

// Splits a list's lines into items, nesting deeper-indented lines (four
// spaces a level, as Indigest writes them) under the item above.
function parseList(lines: string[]): SlackBlock {
  const [, baseIndent, marker] = lines[0]!.match(listLine)!;
  const items: SlackListItem[] = [];
  let nested: string[] = [];
  const flushNested = () => {
    if (nested.length && items.length) {
      items[items.length - 1]!.children.push(parseList(nested));
    }
    nested = [];
  };
  for (const line of lines) {
    const [, indent, , text] = line.match(listLine)!;
    if (indent!.length > baseIndent!.length) {
      nested.push(line);
      continue;
    }
    flushNested();
    items.push({ text: text!, children: [] });
  }
  flushNested();
  const ordered = /^\d/.test(marker!);
  return {
    type: "list",
    ordered,
    start: ordered ? Number.parseInt(marker!, 10) : 1,
    items,
  };
}

// A line that is one italic span from end to end. Links inside count as one
// unit, so underscores in their URLs do not end the span.
// a < that does not start a whole <...> is matched on its own, so each
// character has one reading and an unclosed _ cannot backtrack exponentially
const wholeItalicLine = /^_((?:<[^>\n]*>|<(?![^>\n]*>)|[^_\n<])+?)_$/;

// Italic lines that open a message are an editor's note or disclosure, like
// the italic intros of markdown posts, so they read as a quote.
function quoteLeadingItalics(blocks: SlackBlock[]): SlackBlock[] {
  const lines: string[] = [];
  let index = 0;
  for (; index < blocks.length; index += 1) {
    const block = blocks[index]!;
    const match =
      block.type === "paragraph" && block.text.trim().match(wholeItalicLine);
    if (!match) break;
    lines.push(match[1]!);
  }
  return lines.length
    ? [{ type: "quote", lines }, ...blocks.slice(index)]
    : blocks;
}

// Reads Slack mrkdwn into blocks. Every line outside a list, quote or code
// block is its own paragraph, as each line shows on its own in Slack.
// Splits a markdown table row into cells. Pipes inside <...> (Slack links
// write <url|label>) belong to the link, not the table.
function tableCells(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let inLink = false;
  for (const char of line.trim().replace(/^\|/, "").replace(/\|$/, "")) {
    if (char === "<") inLink = true;
    else if (char === ">") inLink = false;
    if (char === "|" && !inLink) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

const tableRow = /^\s*\|.*\|\s*$/;
const tableDivider = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function columnAlign(divider: string): SlackTableAlign {
  const left = divider.startsWith(":");
  const right = divider.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return undefined;
}

// Markdown headings: "#" is the largest, below the article's own title.
const headingLine = /^(#{1,3})\s+(.+)$/;
// A line of three or more dashes, asterisks, underscores or rule characters
// on its own: Slack's divider, or markdown's horizontal rule.
const dividerLine = /^\s*(?:-{3,}|\*{3,}|_{3,}|[—―─━]{3,})\s*$/;

export function parseSlackBlocks(input: string): SlackBlock[] {
  const blocks: SlackBlock[] = [];
  const segments = input.split(/```([\s\S]*?)```/);

  segments.forEach((segment, index) => {
    if (index % 2 === 1) {
      blocks.push({ type: "code", text: segment.replace(/^\n|\n$/g, "") });
      return;
    }

    const lines = segment.split("\n");
    for (let i = 0; i < lines.length;) {
      const line = lines[i]!;
      if (/^(>|&gt;) ?/.test(line)) {
        const quoted: string[] = [];
        while (i < lines.length && /^(>|&gt;) ?/.test(lines[i]!)) {
          quoted.push(lines[i]!.replace(/^(>|&gt;) ?/, ""));
          i += 1;
        }
        blocks.push({ type: "quote", lines: quoted });
      } else if (dividerLine.test(line)) {
        blocks.push({ type: "divider" });
        i += 1;
      } else if (tableRow.test(line) && tableDivider.test(lines[i + 1] ?? "")) {
        // A markdown table: a header row, a |---|:--:| divider, then rows.
        const header = tableCells(line);
        const align = tableCells(lines[i + 1]!).map(columnAlign);
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && tableRow.test(lines[i]!)) {
          const cells = tableCells(lines[i]!);
          // Short rows are padded and long ones trimmed to the header.
          rows.push(header.map((_, column) => cells[column] ?? ""));
          i += 1;
        }
        blocks.push({ type: "table", align, header, rows });
      } else if (headingLine.test(line.trim())) {
        const [, hashes, text] = line.trim().match(headingLine)!;
        blocks.push({
          type: "heading",
          level: (hashes!.length + 1) as 2 | 3 | 4,
          text: text!.replace(/\s+#+\s*$/, ""),
        });
        i += 1;
      } else if (listLine.test(line)) {
        // A list ends where a line at its own indent switches between
        // bullets and numbers.
        const [, indent, marker] = line.match(listLine)!;
        const ordered = /^\d/.test(marker!);
        const listed: string[] = [];
        while (i < lines.length && listLine.test(lines[i]!)) {
          const [, nextIndent, nextMarker] = lines[i]!.match(listLine)!;
          if (
            nextIndent!.length <= indent!.length &&
            /^\d/.test(nextMarker!) !== ordered
          ) {
            break;
          }
          listed.push(lines[i]!);
          i += 1;
        }
        blocks.push(parseList(listed));
      } else {
        if (line.trim()) blocks.push({ type: "paragraph", text: line });
        i += 1;
      }
    }
  });

  return quoteLeadingItalics(blocks);
}

// A message's text for display: Slack mrkdwn (links, channels, bold) when
// stored, else the plain text. Quote lines carry a "> " marker in mrkdwn;
// there is no quote rendering on cards, so the marker is dropped.
export function slackMessageMrkdwn(message: {
  text: string;
  formattedText?: string | null;
}): string {
  return message.formattedText
    ? message.formattedText.replace(/^(?:&gt;|>) ?/gm, "")
    : message.text;
}

export function truncateSlackWords(input: string, count: number): string {
  const words =
    input
      .replace(/\s+/g, " ")
      .trim()
      .match(/(?:<[^>]*>|\S)+/g) ?? [];
  const wordWeight = (word: string) => word.split(/-+/).filter(Boolean).length;
  const totalWeight = words.reduce((sum, word) => sum + wordWeight(word), 0);
  if (totalWeight <= count) return input;

  const included: string[] = [];
  let usedWeight = 0;
  for (const word of words) {
    const weight = wordWeight(word);
    if (included.length > 0 && usedWeight + weight > count) break;
    included.push(word);
    usedWeight += weight;
    if (usedWeight >= count) break;
  }

  const truncated = `${included.join(" ")}...`;
  let boldOpen = false;
  let italicOpen = false;

  for (let index = 0; index < truncated.length; index += 1) {
    const character = truncated[index];
    const previous = truncated[index - 1] ?? "";
    const next = truncated[index + 1] ?? "";

    if (character === "*" && truncated[index - 1] !== "\\") {
      boldOpen = !boldOpen;
    } else if (
      character === "_" &&
      (!/\w/.test(previous) || !/\w/.test(next))
    ) {
      italicOpen = !italicOpen;
    }
  }

  return `${truncated}${italicOpen ? "_" : ""}${boldOpen ? "*" : ""}`;
}
