/**
 * Moves pictures held inside an article into the media library.
 *
 * A picture pasted together with text, from Google Docs for one, arrives as an
 * `<img>` whose address is the picture itself, a `data:` URL. The editor keeps
 * it that way, so the article carries megabytes of base64 and the picture is
 * never in the media library or the bucket.
 *
 * So every such picture in the body is uploaded to EmDash's media API, which
 * stores it like any other upload, and its node is pointed at the new media.
 * This runs on each change and when an article is opened, so an article that
 * already holds such pictures is fixed by opening it. Only someone who can
 * edit the article does it. A picture that fails to upload is left as it was
 * and tried again the next time the article is opened.
 */
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Node } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";

const MEDIA = "/_emdash/api/media";
const KEY = new PluginKey("newsroom-pasted-images");

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
};

const DATA_URL = /^data:([^;,]+)((?:;[^;,]*)*),(.*)$/s;

/** The picture a `data:` URL holds, or null if it is not one we store. */
export function dataUrlToFile(src: string, name = "pasted-image"): File | null {
  const match = DATA_URL.exec(src);
  if (!match) return null;
  const type = match[1].toLowerCase();
  const extension = EXTENSIONS[type];
  if (!extension) return null;
  const base64 = match[2].split(";").includes("base64");
  let bytes: Uint8Array;
  try {
    if (base64) {
      const binary = atob(match[3].replace(/\s/g, ""));
      bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(match[3]));
    }
  } catch {
    return null;
  }
  if (bytes.length === 0) return null;
  return new File([bytes], `${name}.${extension}`, { type });
}

type MediaItem = {
  id: string;
  url?: string;
  storageKey?: string;
  provider?: string;
  width?: number;
  height?: number;
  filename?: string;
  blurhash?: string;
  dominantColor?: string;
};

async function dimensions(
  file: File,
): Promise<{ width: number; height: number } | undefined> {
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return undefined;
  }
}

async function upload(file: File): Promise<MediaItem> {
  const form = new FormData();
  form.append("file", file);
  const size = await dimensions(file);
  if (size) {
    form.append("width", String(size.width));
    form.append("height", String(size.height));
  }
  const response = await fetch(MEDIA, {
    method: "POST",
    credentials: "same-origin",
    headers: { "X-EmDash-Request": "1" },
    body: form,
  });
  const json = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      json?.error?.message ?? `The upload failed (${response.status}).`,
    );
  const item = json?.data?.item ?? json?.data ?? json?.item;
  if (!item?.id) throw new Error("The server did not say where it put it.");
  return item as MediaItem;
}

/** The image node's attributes for a media item, as the editor sets them. */
function imageAttrs(item: MediaItem): Record<string, unknown> {
  const url =
    item.url ||
    (item.storageKey
      ? `/_emdash/api/media/file/${item.storageKey
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`
      : undefined);
  return {
    src: url,
    mediaId: item.id,
    provider: !item.provider
      ? "local"
      : item.provider === "external-url"
        ? "external"
        : item.provider,
    width: item.width,
    height: item.height,
    blurhash: item.blurhash,
    dominantColor: item.dominantColor,
  };
}

function isInlinePicture(node: Node): boolean {
  return (
    node.type.name === "image" &&
    typeof node.attrs.src === "string" &&
    node.attrs.src.startsWith("data:")
  );
}

export function pastedImagesPlugin(): Plugin {
  // Pictures being uploaded, or that failed this time, by their data URL.
  const started = new Set<string>();

  function replace(view: EditorView, src: string, item: MediaItem) {
    if ((view as EditorView & { isDestroyed?: boolean }).isDestroyed) return;
    const attrs = imageAttrs(item);
    if (!attrs.src) return;
    const { tr } = view.state;
    view.state.doc.descendants((node, pos) => {
      if (node.type.name !== "image" || node.attrs.src !== src) return;
      tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        ...attrs,
        alt: node.attrs.alt || "",
      });
    });
    if (!tr.docChanged) return;
    // Undo should not bring the inline picture back.
    tr.setMeta("addToHistory", false);
    view.dispatch(tr);
  }

  function scan(view: EditorView) {
    if (!view.editable) return;
    const found: string[] = [];
    view.state.doc.descendants((node) => {
      if (!isInlinePicture(node)) return;
      const src = node.attrs.src as string;
      if (!started.has(src)) found.push(src);
    });
    for (const src of new Set(found)) {
      started.add(src);
      const file = dataUrlToFile(src);
      if (!file) continue;
      upload(file)
        .then((item) => replace(view, src, item))
        .catch((error) => {
          console.warn("[newsroom] A pasted picture was not uploaded:", error);
        });
    }
  }

  return new Plugin({
    key: KEY,
    view(view) {
      scan(view);
      return {
        update(view, previous) {
          if (!view.state.doc.eq(previous.doc)) scan(view);
        },
      };
    },
  });
}
