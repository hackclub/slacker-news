// Copies the rows of an EmDash SQLite database into a Postgres database that
// already has EmDash's tables (run scripts/emdash-postgres.mjs first).
//
//   DATABASE_URL=postgres://... node scripts/emdash-sqlite-to-postgres.mjs <emdash.db>
//
// The SQLite file is only read. Every table that exists on both sides is
// emptied in Postgres and filled from SQLite, so run it on a database that
// holds nothing worth keeping. Full-text search tables and the migration and
// media-usage bookkeeping are left to Postgres.
import { DatabaseSync } from "node:sqlite";
import pg from "pg";

const [file] = process.argv.slice(2);
if (!file || !process.env.DATABASE_URL) {
  console.error(
    "usage: DATABASE_URL=... node emdash-sqlite-to-postgres.mjs <emdash.db>",
  );
  process.exit(1);
}
const skipped = (name) =>
  name.startsWith("sqlite_") ||
  name === "_emdash_migrations" ||
  name.startsWith("_emdash_media_usage") ||
  /_fts($|_)/.test(name);

const lite = new DatabaseSync(file, { readOnly: true });
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const liteTables = new Set(
  lite
    .prepare("select name from sqlite_master where type = 'table'")
    .all()
    .map((r) => r.name)
    .filter((n) => !skipped(n)),
);
const { rows: pgCols } = await client.query(
  `select table_name, column_name, data_type from information_schema.columns
    where table_schema = current_schema() order by table_name, ordinal_position`,
);
const pgTables = new Map();
for (const c of pgCols) {
  if (!pgTables.has(c.table_name)) pgTables.set(c.table_name, new Map());
  pgTables.get(c.table_name).set(c.column_name, c.data_type);
}
const tables = [...liteTables].filter((t) => pgTables.has(t));
const onlyLite = [...liteTables].filter((t) => !pgTables.has(t));

// Parents before children.
const { rows: fks } = await client.query(
  `select conrelid::regclass::text as child, confrelid::regclass::text as parent
     from pg_constraint where contype = 'f' and connamespace = current_schema()::regnamespace`,
);
const parents = new Map(tables.map((t) => [t, new Set()]));
for (const { child, parent } of fks) {
  const c = child.replace(/"/g, "");
  const p = parent.replace(/"/g, "");
  if (c !== p && parents.has(c) && parents.has(p)) parents.get(c).add(p);
}
const ordered = [];
const seen = new Set();
const visit = (t) => {
  if (seen.has(t)) return;
  seen.add(t);
  for (const p of parents.get(t)) visit(p);
  ordered.push(t);
};
tables.forEach(visit);

const q = (n) => `"${n.replace(/"/g, '""')}"`;
function convert(value, type) {
  if (value === null || value === undefined) return null;
  if (type === "boolean") return Boolean(value);
  if (type === "bytea") return Buffer.from(value);
  if (type === "json" || type === "jsonb") {
    return typeof value === "string" ? value : JSON.stringify(value);
  }
  if (typeof value === "bigint") return value.toString();
  return value;
}

await client.query("begin");
try {
  // EmDash's own triggers (media-usage capture) refuse writes made outside the
  // app, so they are switched off while the rows go in and back on after.
  for (const t of ordered)
    await client.query(`alter table ${q(t)} disable trigger user`);
  await client.query(
    `truncate ${ordered.map(q).join(", ")} restart identity cascade`,
  );
  for (const t of ordered) {
    const cols = [...pgTables.get(t).keys()];
    const liteCols = new Set(
      lite
        .prepare(`pragma table_info(${q(t)})`)
        .all()
        .map((c) => c.name),
    );
    const shared = cols.filter((c) => liteCols.has(c));
    const rows = lite
      .prepare(`select ${shared.map(q).join(", ")} from ${q(t)}`)
      .all();
    const notCopied = [...liteCols].filter((c) => !pgTables.get(t).has(c));
    if (rows.length > 0) {
      const insert = `insert into ${q(t)} (${shared.map(q).join(", ")}) values (${shared
        .map((_, i) => `$${i + 1}`)
        .join(", ")})`;
      for (const row of rows) {
        await client.query(
          insert,
          shared.map((c) => convert(row[c], pgTables.get(t).get(c))),
        );
      }
    }
    console.log(
      `${t}: ${rows.length}${notCopied.length ? ` (not copied: ${notCopied.join(", ")})` : ""}`,
    );
  }
  for (const t of ordered)
    await client.query(`alter table ${q(t)} enable trigger user`);
  await client.query("commit");
  console.log("committed");
} catch (error) {
  await client.query("rollback");
  console.error("rolled back:", error.message);
  process.exitCode = 1;
}
if (onlyLite.length > 0)
  console.log("only in SQLite, not copied:", onlyLite.join(", "));
await client.end();
lite.close();
