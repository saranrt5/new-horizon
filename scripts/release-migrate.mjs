// Vercel builds the app first. Only production applies this release's reversible-compatible schema.
import postgres from "postgres";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

if (process.env.VERCEL_ENV === "production") {
  const connection = process.env.POSTGRES_URL;
  if (!connection) throw Error("Production database connection is missing");
  const sql = postgres(connection, { max: 1, prepare: false, connect_timeout: 15, onnotice() {} });
  const version = "20261220000000";
  const migration = await readFile(new URL("../supabase/migrations/" + version + "_filing_readiness.sql", import.meta.url), "utf8");
  const digest = createHash("sha256").update(migration).digest("hex");
  try {
    await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(61220000)`;
      await tx`create schema if not exists new_horizon_release`;
      await tx`create table if not exists new_horizon_release.migrations (version text primary key, digest text not null)`;
      const [existing] = await tx`select digest from new_horizon_release.migrations where version=${version}`;
      if (existing && existing.digest !== digest) throw Error("Migration checksum differs");
      if (!existing) {
        await tx.unsafe(migration).simple();
        await tx`insert into new_horizon_release.migrations values (${version},${digest})`;
      }
    });
    console.log("Verified filing readiness migration " + version);
  } catch (error) {
    // Connection strings and provider details must stay out of build logs.
    throw Error("Release migration failed (" + (error.code || "migration check") + ")");
  } finally { await sql.end(); }
}
