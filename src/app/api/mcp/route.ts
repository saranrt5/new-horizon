import { productionDeps } from "@/lib/discovery/cron";
import { importExtract } from "@/lib/intake/run";
import { reviewStore } from "@/lib/review/server";
import { serveMcp } from "@/lib/muse/mcp";
import { SupabaseMuseStore } from "@/lib/muse/store-supabase";
import { getSupabase } from "@/lib/supabase";
import { applicationName, notify, roleName } from "@/lib/telegram";
import { trackingReport } from "@/lib/tracking/supabase";

export const dynamic = "force-dynamic";

/** MCP endpoint for Muse. Guarded by MUSE_TOKEN (not the app password); see src/lib/muse/mcp.ts. */
function deps() {
  const db = getSupabase();
  const review = reviewStore();
  if (!db || !review) return null;
  return {
    muse: new SupabaseMuseStore(db),
    readyToApply: () => review.readyToApply(),
    report: () => trackingReport(db),
    importExtract: async (extract: string, fileName: string | null) => {
      const deps = productionDeps();
      if (!deps) throw new Error("Database is not configured");
      const r = await importExtract(deps, db, extract, "muse", fileName);
      await notify(db, [{ event: "progress", key: `muse-upload:${r.batchId}`, text: `Muse uploaded a HiringCafe extract: ${r.summary}`, path: `/inbox?b=${r.batchId}` }]);
      return { batchId: r.batchId, summary: r.summary, scoringStarted: !!r.scoring?.batchId, rows: r.rows };
    },
    onTool: async (name: string, args: Record<string, unknown>) => {
      const id = String(args.application_id ?? "");
      if (name === "approve_resume") {
        const roleId = String(args.role_id ?? "");
        await notify(db, [{ event: "progress", key: `muse-approved:${roleId}`, text: `Muse approved the resume for ${await roleName(db, roleId)}.`, path: "/apply" }]);
      } else if (name === "flag_application_blocker") {
        await notify(db, [{ event: "code_needed", key: `muse-blocked:${id}`, text: `Muse handed back ${await applicationName(db, id)}: ${String(args.reason ?? "").slice(0, 200)}`, path: "/apply" }]);
      } else if (name === "mark_submitted") {
        await notify(db, [{ event: "submission", key: `muse-submitted:${id}`, text: `Muse submitted ${await applicationName(db, id)}.`, path: "/apply" }]);
      } else if (name === "update_tracking" && args.status) {
        const status = String(args.status);
        await notify(db, [{ event: "tracking", key: `tracking:${id}:${status}`, text: `${await applicationName(db, id)}: ${status.replace(/_/g, " ")}.`, path: "/report" }]);
      }
    },
  };
}

export const POST = (req: Request) => serveMcp(req, process.env.MUSE_TOKEN, deps);
export const GET = POST;
