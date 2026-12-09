/**
 * What a submitter may upload: pictures for their articles and their profile,
 * and nothing else. Editors have no such limits. EmDash's own list also takes
 * video, audio and PDFs, which are not a submitter's to put on the site.
 * SVG is left out on purpose: it can carry script.
 */

/** Large enough for a photo, small enough that nobody fills the bucket. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
]);
const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|avif)$/i;

/**
 * Why a file may not be uploaded, or nothing when it may. EmDash works out the
 * type from the file's name as well as the type the browser reports, so both
 * have to be pictures.
 */
export function imageProblem(file: {
  name: string;
  type: string;
  size: number;
}): string | undefined {
  const type = file.type.split(";")[0].trim().toLowerCase();
  if (!IMAGE_TYPES.has(type) || !IMAGE_EXTENSIONS.test(file.name))
    return "Submitters can upload PNG, JPEG, GIF, WebP and AVIF pictures.";
  if (!Number.isFinite(file.size) || file.size <= 0)
    return "That file is empty.";
  if (file.size > MAX_IMAGE_BYTES)
    return `Pictures can be up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`;
}
