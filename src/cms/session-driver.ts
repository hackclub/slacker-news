/**
 * An Astro session driver that keeps sessions in Postgres.
 *
 * The Node adapter keeps sessions in files inside the container. That works
 * for one server, but with more than one a session made on one server does not
 * exist on the other, and signing in loops forever. Postgres is shared by every
 * server, so sessions kept there work on all of them and survive a restart.
 *
 * Connection settings come from the PG* environment variables, which the
 * container entrypoint sets from DATABASE_URL.
 */
import pg from "pg";

type Options = { table?: string };

export default function postgresSessions(options: Options = {}) {
  const table = options.table ?? "astro_sessions";
  if (!/^[a-z_][a-z0-9_]*$/.test(table)) {
    throw new Error(`Invalid session table name: ${table}`);
  }

  let pool: pg.Pool | undefined;
  let ready: Promise<void> | undefined;

  function db(): Promise<pg.Pool> {
    pool ??= new pg.Pool({ max: 3 });
    ready ??= pool
      .query(
        `create table if not exists ${table} (
           key text primary key,
           value text not null,
           updated_at timestamptz not null default now()
         )`,
      )
      .then(() => undefined);
    return ready.then(() => pool as pg.Pool);
  }

  return {
    name: "postgres-sessions",
    options,
    async hasItem(key: string) {
      const { rowCount } = await (
        await db()
      ).query(`select 1 from ${table} where key = $1`, [key]);
      return (rowCount ?? 0) > 0;
    },
    async getItem(key: string) {
      const { rows } = await (
        await db()
      ).query(`select value from ${table} where key = $1`, [key]);
      return rows[0]?.value ?? null;
    },
    async setItem(key: string, value: string) {
      await (
        await db()
      ).query(
        `insert into ${table} (key, value) values ($1, $2)
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [key, value],
      );
    },
    async removeItem(key: string) {
      await (await db()).query(`delete from ${table} where key = $1`, [key]);
    },
    async getKeys(base?: string) {
      const { rows } = await (
        await db()
      ).query(`select key from ${table} where key like $1`, [
        `${(base ?? "").replace(/[\\%_]/g, "\\$&")}%`,
      ]);
      return rows.map((row: { key: string }) => row.key);
    },
    async clear() {
      await (await db()).query(`delete from ${table}`);
    },
  };
}
