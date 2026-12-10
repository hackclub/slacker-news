/**
 * The two places the CMS's own SQL differs between SQLite and Postgres. The
 * CMS uses Postgres when DATABASE_URL is set (astro.config.mjs), and a SQLite
 * file otherwise. Everything else the plugins ask the database is plain SQL.
 */
import { sql, type RawBuilder } from "kysely";

export const usingPostgres = (): boolean => Boolean(process.env.DATABASE_URL);

/**
 * A field of a JSON text column. `_plugin_storage.data` is text on both, so
 * Postgres reads it through a jsonb cast. The path is one key, checked here
 * because it goes into the query text.
 */
export function jsonField(column: string, key: string): RawBuilder<string> {
  if (!/^[A-Za-z_][\w]*$/.test(column) || !/^[A-Za-z_][\w]*$/.test(key))
    throw new Error("A JSON column and key must be plain words.");
  return sql.raw(
    usingPostgres()
      ? `(${column})::jsonb->>'${key}'`
      : `json_extract(${column}, '$.${key}')`,
  );
}

/** The current time as the text EmDash stores in its timestamp columns. */
export const nowText = (): string => new Date().toISOString();
