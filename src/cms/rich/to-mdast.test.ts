import { describe, expect, test } from "bun:test";
import { portableTextToMdast } from "./to-mdast";
import type { PortableBlock } from "./to-mdx";

const p = (
  text: string,
  extra: Partial<PortableBlock> = {},
): PortableBlock => ({
  _type: "block",
  style: "normal",
  children: [{ _type: "span", text }],
  ...extra,
});

/** Every node type in a tree, depth first. */
function types(node: { type: string; children?: unknown[] }): string[] {
  return [
    node.type,
    ...((node.children ?? []) as (typeof node)[]).flatMap(types),
  ];
}

describe("portableTextToMdast", () => {
  test("what a writer types stays text, whatever it looks like", () => {
    const tree = portableTextToMdast([
      p("hi\n\nexport const z = process.exit()"),
      p("import fs from 'fs'"),
      p("{process.exit()} <script>x</script>"),
      {
        _type: "block",
        style: "normal",
        children: [
          { _type: "span", text: "a` {process.exit()} `b", marks: ["code"] },
        ],
      },
    ]);
    const kinds = new Set(types(tree));
    for (const code of [
      "mdxjsEsm",
      "mdxFlowExpression",
      "mdxTextExpression",
      "html",
    ])
      expect(kinds.has(code)).toBe(false);
    expect(JSON.stringify(tree)).toContain("export const z = process.exit()");
  });

  test("components only get string attributes", () => {
    const tree = portableTextToMdast([
      { _type: "snYouTube", id: 'a"}{x}', title: "{process.exit()}" },
      p("$$x}{y$$ :wave:"),
    ]);
    const attributes = JSON.stringify(tree).match(/"attributes":\[[^\]]*\]/g)!;
    expect(attributes.length).toBe(3);
    for (const list of attributes)
      for (const attribute of JSON.parse(`{${list}}`).attributes)
        expect(typeof attribute.value).toBe("string");
  });

  test("blank lines inside a paragraph collapse into one break", () => {
    expect(portableTextToMdast([p("one\n \n\ntwo")]).children[0]).toEqual({
      type: "paragraph",
      children: [
        { type: "text", value: "one" },
        { type: "break" },
        { type: "text", value: "two" },
      ],
    });
  });

  test("nested and numbered lists", () => {
    const tree = portableTextToMdast([
      p("a", { listItem: "bullet" }),
      p("b", { listItem: "bullet", level: 2 }),
      p("c", { listItem: "bullet" }),
      p("one", { listItem: "number" }),
    ]);
    expect(tree.children.map((n) => n.type)).toEqual(["list", "list"]);
    const [bullets, numbers] = tree.children as {
      ordered: boolean;
      children: { children: { type: string }[] }[];
    }[];
    expect(bullets.ordered).toBe(false);
    expect(bullets.children[0].children.map((n) => n.type)).toEqual([
      "paragraph",
      "list",
    ]);
    expect(numbers.ordered).toBe(true);
  });

  test("links that would run script are dropped", () => {
    const tree = portableTextToMdast([
      {
        _type: "block",
        style: "normal",
        markDefs: [{ _key: "a", _type: "link", href: "javascript:alert(1)" }],
        children: [{ _type: "span", text: "x", marks: ["a"] }],
      },
    ]);
    expect(types(tree)).not.toContain("link");
  });

  test("footnote marks point at footnotes; a mark with none stays text", () => {
    const tree = portableTextToMdast([
      p("A claim.[^1] Else [^nope]"),
      p("[^1]: The source."),
    ]);
    expect(types(tree)).toEqual([
      "root",
      "paragraph",
      "text",
      "footnoteReference",
      "text",
      "text",
      "footnoteDefinition",
      "paragraph",
      "text",
    ]);
    expect(JSON.stringify(tree)).toContain('"value":"[^nope]"');
  });
});
