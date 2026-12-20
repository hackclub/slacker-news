/**
 * Compiles MDX that is stored in the CMS, at request time.
 *
 * Posts written as files are compiled by @astrojs/mdx during the build. Posts
 * stored in EmDash only exist in the database, so they go through the same
 * remark/rehype plugins here instead. Keep the plugin list in step with the
 * `markdown` options in astro.config.mjs.
 *
 * MDX is code: whoever can edit a post in the CMS can run JavaScript on the
 * server. Only give CMS accounts to people who could already commit to the
 * repository.
 */
import { createHash } from "node:crypto";
import { evaluate, nodeTypes } from "@mdx-js/mdx";
import {
  rehypeHeadingIds,
  rehypeShiki,
  markdownConfigDefaults,
} from "@astrojs/markdown-remark";
// Named imports, read inside functions only: a namespace import is built
// eagerly and trips over the import cycle inside Astro's runtime.
import { Fragment, jsx, jsxs } from "astro/jsx-runtime";
// @ts-expect-error Exported at runtime, and what @astrojs/mdx itself imports, but missing from Astro's types.
import { __astro_tag_component__ } from "astro/runtime/server/index.js";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import type { Root as HastRoot } from "hast";
import { gfmAutolinkLiteralFromMarkdown } from "mdast-util-gfm-autolink-literal";
import rehypeKatex from "rehype-katex";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { VFile } from "vfile";
import { portableTextToMdast } from "../cms/rich/to-mdast";
import rehypeRaw from "rehype-raw";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkSmartypants from "remark-smartypants";
import Caption from "../components/Caption.astro";
import Emoji from "../components/Emoji.astro";
import M from "../components/M.astro";
import RawHtml from "../components/RawHtml.astro";
import SlackChannel from "../components/SlackChannel.astro";
import SlackMention from "../components/SlackMention.astro";
import SlackMrkdwnBody from "../components/SlackMrkdwnBody.astro";
import YouTube from "../components/YouTube.astro";

/** Components a CMS post can use without importing them. */
export const mdxComponents = {
  Caption,
  Emoji,
  M,
  RawHtml,
  SlackChannel,
  SlackMention,
  YouTube,
};

type MdxContent = (props?: Record<string, unknown>) => unknown;

const MAX_CACHED = 500;
const compiled = new Map<string, Promise<MdxContent>>();

/**
 * Component imports are meaningless once a post has left the repository, and
 * `evaluate` cannot resolve them. The migration strips them; this covers posts
 * pasted into the CMS with their imports still attached.
 */
export function stripComponentImports(source: string): string {
  return source.replace(
    /^import\s+\w+\s+from\s+["'][^"']*\/components\/\w+\.astro["'];?[ \t]*\r?\n/gm,
    "",
  );
}

async function compile(source: string): Promise<MdxContent> {
  const { default: MDXContent } = await evaluate(
    stripComponentImports(source),
    {
      Fragment,
      jsx,
      jsxs,
      format: "mdx",
      elementAttributeNameCase: "html",
      remarkPlugins: [
        remarkGfm,
        remarkSmartypants,
        [remarkMath, { singleDollarTextMath: false }],
      ],
      rehypePlugins: [
        [rehypeRaw, { passThrough: nodeTypes }],
        [rehypeShiki, markdownConfigDefaults.shikiConfig],
        rehypeKatex,
        rehypeHeadingIds,
      ],
    },
  );

  const Content: MdxContent = (props = {}) =>
    MDXContent({
      ...props,
      // Astro's Fragment is a symbol, which MDX's component type has no room for.
      components: {
        Fragment,
        ...mdxComponents,
        ...(props.components as Record<string, unknown> | undefined),
      } as Record<string, any>,
    });
  return tagAsMdx(Content);
}

/**
 * Adds the markers @astrojs/mdx puts on a compiled file, so Astro renders the
 * function with its JSX renderer like any other MDX component.
 */
function tagAsMdx(Content: MdxContent): MdxContent {
  Object.assign(Content, {
    [Symbol.for("mdx-component")]: true,
    [Symbol.for("astro.needsHeadRendering")]: true,
  });
  __astro_tag_component__(Content, "astro:jsx");
  return Content;
}

/**
 * An article that came from Slack keeps Slack's formatting, and is drawn by
 * the component that already draws Slack messages on the site.
 */
export async function renderSlackText(
  text: string,
): Promise<{ Content: MdxContent }> {
  const { Content: Shell } = await renderMdx(
    "<SlackMrkdwnBody text={props.text} />",
  );
  const Content: MdxContent = (props = {}) =>
    Shell({ ...props, text, components: { SlackMrkdwnBody } });
  return { Content: tagAsMdx(Content) };
}

export function renderMdx(source: string): Promise<{ Content: MdxContent }> {
  const key = createHash("sha1").update(source).digest("hex");
  let pending = compiled.get(key);
  if (!pending) {
    pending = compile(source);
    if (compiled.size >= MAX_CACHED)
      compiled.delete(compiled.keys().next().value!);
    compiled.set(key, pending);
    // A post that fails to compile should be retried after it is fixed.
    pending.catch(() => compiled.delete(key));
  }
  return pending.then((Content) => ({ Content }));
}

let richPipeline: ReturnType<typeof makeRichPipeline> | undefined;

function makeRichPipeline() {
  return unified()
    .use(remarkSmartypants)
    .use(remarkRehype, {
      passThrough: ["mdxJsxFlowElement", "mdxJsxTextElement"],
    })
    .use(rehypeShiki, markdownConfigDefaults.shikiConfig)
    .use(rehypeHeadingIds);
}

const drawn = new Map<string, Promise<HastRoot>>();

/**
 * An article written in the rich-text editor. It is drawn from a syntax tree
 * built straight from what the editor stores, with the same markdown plugins
 * and components as an MDX file, but never compiled: the writer's text cannot
 * become code. Submitters write here, so keep it that way.
 */
export function renderPortableText(
  blocks: unknown,
): Promise<{ Content: MdxContent }> {
  const key = createHash("sha1").update(JSON.stringify(blocks)).digest("hex");
  let pending = drawn.get(key);
  if (!pending) {
    pending = (async () => {
      const mdast = portableTextToMdast(blocks);
      for (const transform of gfmAutolinkLiteralFromMarkdown().transforms ?? [])
        transform(mdast);
      richPipeline ??= makeRichPipeline();
      return (await richPipeline.run(mdast, new VFile())) as HastRoot;
    })();
    if (drawn.size >= MAX_CACHED) drawn.delete(drawn.keys().next().value!);
    drawn.set(key, pending);
    pending.catch(() => drawn.delete(key));
  }
  return pending.then((hast) => {
    const Content: MdxContent = (props = {}) => {
      const components: Record<string, unknown> = {
        ...mdxComponents,
        ...(props.components as Record<string, unknown> | undefined),
      };
      return toJsxRuntime(hast, {
        Fragment,
        jsx,
        jsxs,
        elementAttributeNameCase: "html",
        // Astro would print React's keys as attributes.
        passKeys: false,
        components,
        // A capitalised tag is looked up by name, and that is all: anything
        // else that would need evaluating is refused.
        createEvaluater: () => ({
          evaluateExpression(expression: { type: string; name?: string }) {
            if (
              expression.type === "Identifier" &&
              Object.hasOwn(components, expression.name!)
            )
              return components[expression.name!];
            throw new Error(`Unknown component in a rich-text article`);
          },
          evaluateProgram() {
            throw new Error("Rich-text articles hold no code");
          },
        }),
      } as unknown as Parameters<typeof toJsxRuntime>[1]);
    };
    return { Content: tagAsMdx(Content) };
  });
}
