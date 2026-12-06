import { getSupabase } from "@/lib/supabase";

export async function POST(req: Request) {
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json") return Response.json({error: "JSON required"}, {status: 415});
  const origin = req.headers.get("origin");
  if (origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin) && origin !== new URL(req.url).origin) return Response.json({error:"Unexpected origin"}, {status:403});
  const db = getSupabase();
  if (!db) return Response.json({error: "Database unavailable"}, {status: 503});
  const b = await req.json().catch(() => null);
  const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
  if (!b || !uuid.test(b.applicationId)) return Response.json({error: "Invalid application"}, {status: 400});
  const base = {p_application: b.applicationId};
  const claim = b.action === "claim" && uuid.test(b.resumeId) && /^[a-f\d]{64}$/i.test(b.hash) && typeof b.url === "string";
  const finish = b.action === "finish" && uuid.test(b.claim);
  if (!claim && !finish) return Response.json({error: "Invalid filing request"}, {status: 400});
  const {data, error} = claim
    ? await db.rpc("claim_extension_filing", {...base, p_resume: b.resumeId, p_hash: b.hash, p_url: b.url})
    : await db.rpc("finish_extension_filing", {...base, p_claim: b.claim});
  if (error) return Response.json({error: "Filing unavailable. Check the application before taking further action."}, {status: 409});
  return Response.json(claim ? {claim: data} : {submitted: true});
}
