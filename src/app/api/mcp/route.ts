import { reviewStore } from "@/lib/review/server";
import { serveMcp } from "@/lib/muse/mcp";
import { SupabaseMuseStore } from "@/lib/muse/store-supabase";
import { getSupabase } from "@/lib/supabase";
import { trackingReport } from "@/lib/tracking/supabase";

export const dynamic = "force-dynamic";

/** MCP endpoint for Muse. Guarded by MUSE_TOKEN (not the app password); see src/lib/muse/mcp.ts. */
function deps() {
  const db = getSupabase();
  const review = reviewStore();
  return db && review ? { muse: new SupabaseMuseStore(db), readyToApply: () => review.readyToApply(), report: () => trackingReport(db) } : null;
}

export const POST = (req: Request) => serveMcp(req, process.env.MUSE_TOKEN, deps);
export const GET = POST;
