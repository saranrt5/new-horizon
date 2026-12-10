// Vercel builds the app first. Only production applies release migrations: every file in
// supabase/migrations from FIRST_RELEASE on, in order, each once and checksum-guarded.
// Older migrations were run by hand in the Supabase SQL editor before this script existed.
import postgres from "postgres";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";

const FIRST_RELEASE = "20261220000000";
const dir = new URL("../supabase/migrations/", import.meta.url);

if (process.env.VERCEL_ENV === "production") {
  const connection = process.env.POSTGRES_URL;
  if (!connection) throw Error("Production database connection is missing");
  const files = (await readdir(dir)).filter(f => /^\d{14}_\w+\.sql$/.test(f) && f.slice(0, 14) >= FIRST_RELEASE).sort();
  const sql = postgres(connection, { max: 1, prepare: false, connect_timeout: 15, onnotice() {} });
  try {
    await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(61220000)`;
      await tx`create schema if not exists new_horizon_release`;
      await tx`create table if not exists new_horizon_release.migrations (version text primary key, digest text not null)`;
      for (const file of files) {
        const version = file.slice(0, 14);
        const migration = await readFile(new URL(file, dir), "utf8");
        const digest = createHash("sha256").update(migration).digest("hex");
        const [existing] = await tx`select digest from new_horizon_release.migrations where version=${version}`;
        if (existing && existing.digest !== digest) throw Error("Migration checksum differs");
        if (!existing) {
          await tx.unsafe(migration).simple();
          await tx`insert into new_horizon_release.migrations values (${version},${digest})`;
          console.log("Applied release migration " + version);
        }
      }
    });
    console.log("Verified " + files.length + " release migration(s)");
  } catch (error) {
    // Connection strings and provider details must stay out of build logs.
    throw Error("Release migration failed (" + (error.code || "migration check") + ")");
  } finally { await sql.end(); }
}
