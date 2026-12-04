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
    onTool: async (name: string, args: Record<string, unknown>) => {
      const id = String(args.application_id ?? "");
      if (name === "approve_resume") {
        const roleId = String(args.role_id ?? "");
        await notify(db, [{ event: "progress", key: `muse-approved:${roleId}`, text: `Muse approved the resume for ${await roleName(db, roleId)}.`, path: "/apply" }]);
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
