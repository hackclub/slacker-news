#!/usr/bin/env node
/**
 * Starts a Postgres-backed EmDash database: runs EmDash's migrations, then
 * applies the content model, and on an empty database the seed too.
 *
 *   DATABASE_URL=postgres://... node scripts/emdash-postgres.mjs <seed.json> <model.json>
 *
 * The container runs this instead of the SQLite scripts when DATABASE_URL is
 * set. A Postgres database is made by moving a SQLite one across (see the
 * README), so the one-off repairs the SQLite scripts make (emdash-migrate.mjs,
 * emdash-after-seed.mjs) are not repeated here. Plain Node, like them.
 */
import { readFile } from "node:fs/promises";
import { Kysely } from "kysely";
import { applySeed } from "emdash";
import { runMigrations } from "emdash/db";
import { createDialect } from "emdash/db/postgres";

const [seedPath, modelPath] = process.argv.slice(2);
const url = process.env.DATABASE_URL;
if (!url || !seedPath || !modelPath) {
  console.error("Usage: DATABASE_URL=... emdash-postgres.mjs <seed> <model>");
  process.exit(2);
}

const db = new Kysely({ dialect: createDialect({ connectionString: url }) });
try {
  const { applied } = await runMigrations(db);
  if (applied.length) console.log(`Applied ${applied.length} migrations`);

  const collections = await db
    .selectFrom("_emdash_collections")
    .select("id")
    .limit(1)
    .execute();
  const fresh = collections.length === 0;
  const file = fresh ? seedPath : modelPath;
  console.log(
    fresh
      ? `Empty database: applying ${file}`
      : `Updating the content model from ${file}`,
  );
  const seed = JSON.parse(await readFile(file, "utf8"));
  const result = await applySeed(db, seed, {
    includeContent: fresh,
    onConflict: fresh ? "skip" : "update",
    skipMediaDownload: true,
  });
  console.log(
    `Collections ${JSON.stringify(result.collections)}, fields ${JSON.stringify(result.fields)}`,
  );
} finally {
  await db.destroy();
}
