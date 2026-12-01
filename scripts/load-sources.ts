/**
 * Loads the resume template and master resumes into Supabase (resume_sources)
 * from the same sources.json that scripts/tailor-local.ts reads. Text only:
 * the extracted text with its line numbers is what tailoring cites.
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/load-sources.ts --sources sources.json
 *
 * Checks the files parse (template has a name and contact line, masters have
 * roles) before writing anything. Real resumes never go in git.
 */
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { buildBank, type MasterInput } from "../src/lib/tailoring/sources";

async function main() {
  const i = process.argv.indexOf("--sources");
  if (i < 0) throw new Error("usage: load-sources.ts --sources sources.json");
  const path = resolve(process.argv[i + 1]);
  const src = JSON.parse(readFileSync(path, "utf8")) as {
    template: string;
    masters: (Omit<MasterInput, "text"> & { path: string })[];
  };
  const at = (p: string) => resolve(dirname(path), p);
  const templateText = readFileSync(at(src.template), "utf8");
  const masters = src.masters.map((m) => ({ ...m, text: readFileSync(at(m.path), "utf8") }));
  const bank = buildBank(templateText, masters); // throws if anything is unusable
  console.log(`template: ${bank.template.name}; preferred master: ${bank.preferred.id}; roles: ${bank.roles.length}`);

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(url, key, { auth: { persistSession: false } });
  const sha = (t: string) => createHash("sha256").update(t).digest("hex");

  const t = await db.from("resume_sources").update({ content_text: templateText, content_sha256: sha(templateText) }).eq("kind", "template").eq("slot", 1);
  if (t.error) throw new Error(t.error.message);
  for (const m of masters) {
    const r = await db
      .from("resume_sources")
      .update({
        content_text: m.text,
        content_sha256: sha(m.text),
        label: m.label ?? null,
        precedence: m.precedence,
        flag_sole_facts: m.flagSoleFacts ?? false,
        no_numbers: m.noNumbers ?? false,
      })
      .eq("kind", "master")
      .eq("slot", m.slot);
    if (r.error) throw new Error(r.error.message);
    console.log(`master ${m.slot}: ${m.text.split("\n").length} lines loaded`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
