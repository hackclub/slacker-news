/**
 * Where uploads (article images, profile pictures) are kept, chosen when the
 * server starts: an S3-compatible bucket, Cloudflare R2 in production, when
 * S3_ENDPOINT is set, and the local volume otherwise. A preview deploy or
 * `astro dev` therefore needs no bucket, and a site that has not been given
 * one keeps serving what is already on its volume.
 *
 * EmDash loads this as its storage adapter (astro.config.mjs). The bucket's
 * settings are the S3_* environment variables: S3_ENDPOINT, S3_BUCKET,
 * S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and optionally S3_REGION.
 */
import { createStorage as bucket } from "emdash/storage/s3";
import { createStorage as volume } from "emdash/storage/local";

export function createStorage(config: Record<string, unknown>) {
  return process.env.S3_ENDPOINT ? bucket({}) : volume(config);
}
