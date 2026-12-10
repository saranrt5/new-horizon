import { classifyPosting } from "../discovery/filters";
import { sameSecret } from "../auth";
import { GEOGRAPHIES, ROLE_FAMILIES, type Geography, type RoleFamily } from "../domain";
import type { Item } from "../review/store";
import type { Report } from "../tracking/supabase";
import { TRACKING_STATUSES, type MuseStore, type TrackingStatus } from "./store";

/**
 * MCP server for Muse (JSON-RPC over Streamable HTTP, stateless, tools only).
 * Muse can read, add roles, approve a queued role's resume, get fill data,
 * record that it pressed Submit, and update tracking. Approve and submit act
 * only on pending work and are recorded as Muse's. Skipping a role stays the
 * user's. The app itself never submits: Muse submits in its own browser and
 * leaves anything it cannot finish (CAPTCHA, code) for the user's sitting.
 */

const ROLE_STATUSES = ["new", "filtered", "queued", "skipped", "carried_over", "dropped", "closed"] as const;
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export interface McpDeps {
  muse: MuseStore;
  /** Approved, not yet submitted applications with fill data (same as GET /api/apply). */
  readyToApply: () => Promise<Item[]>;
  /** Weekly funnel and submissions with no receipt after 48 hours. */
  report: () => Promise<Report>;
  /** Called after a tool succeeds (the route sends Telegram alerts for submits and tracking updates). */
  onTool?: (name: string, args: Record<string, unknown>) => Promise<void>;
  /** Uploads a HiringCafe extract as Muse (src/lib/intake/run.ts). Missing when there is no database. */
  importExtract?: (text: string, fileName: string | null) => Promise<unknown>;
}

const str = { type: "string" } as const;
export const TOOLS = [
  {
    name: "list_roles",
    description: "List roles in New Horizon, newest first, with each role's application status. Filter by role status.",
    inputSchema: {
      type: "object",
      properties: { status: { type: "string", enum: ROLE_STATUSES }, limit: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
    },
  },
  {
    name: "get_role",
    description: "One role with its job post, fit scores, newest tailored resume package (PDF/Word links valid 1 hour, gaps, Why-company draft), application status and history.",
    inputSchema: { type: "object", properties: { role_id: str }, required: ["role_id"] },
  },
  {
    name: "add_role",
    description: "Add a role you found. It is scored and queued by the daily run like any other. The same job URL returns the role already stored. Set source \"hiringcafe\" for a role found on HiringCafe: it is scored and queued first. Use the employer's job link as jd_url, never a hiringcafe.com link.",
    inputSchema: {
      type: "object",
      properties: {
        company: str,
        title: str,
        jd_url: { type: "string", description: "Job post URL (http or https)" },
        apply_url: str,
        location_text: str,
        geography: { type: "string", enum: GEOGRAPHIES },
        role_family: { type: "string", enum: ROLE_FAMILIES },
        jd_text: { type: "string", description: "Full job description text (needed for scoring and tailoring)" },
        source: { type: "string", enum: ["muse", "hiringcafe"], description: "Where the role was found (default muse)" },
      },
      required: ["company", "title", "jd_url", "jd_text"],
    },
  },
  {
    name: "import_hiringcafe",
    description: "Upload a HiringCafe extract the user exported or you copied from a HiringCafe page they opened: CSV (with a url column) or markdown job cards, up to 500 rows. Each row is added by the same rules as the user's uploads, recorded in the Inbox as uploaded by Muse, and scoring starts at once. Returns one result per row: added, already_had, filtered or needs_info, with the reason. Never fetch hiringcafe.com yourself to build it.",
    inputSchema: {
      type: "object",
      properties: { extract: { type: "string", description: "The CSV or markdown text" }, file_name: str },
      required: ["extract"],
    },
  },
  {
    name: "approve_resume",
    description: "Approve the tailored resume of a role in the review queue (status queued or carried_over), as Muse. Pass the resume id and pdf_sha256 from get_role: only the newest draft, unchanged since you read it, is approved. The role then shows in list_ready_to_apply.",
    inputSchema: { type: "object", properties: { role_id: str, resume_id: str, pdf_sha256: str }, required: ["role_id", "resume_id", "pdf_sha256"] },
  },
  {
    name: "list_ready_to_apply",
    description: "Approved applications not submitted yet, with everything needed to fill the form: apply link, resume files, form answers, open questions, Why-company text. handedToMuse = the user handed it to you to submit. codeRequested = the form is waiting for an emailed code: read it from the user's mail and call post_email_code.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "mark_submitted",
    description: "Record that you pressed Submit on the employer's site and saw it accepted. Only for applications the user handed off to you (handedToMuse in list_ready_to_apply). Call it only after a real submit. If a CAPTCHA, an email or SMS code, an open question or anything else stops you, do not call it: the application stays in the user's daily Submit sitting.",
    inputSchema: { type: "object", properties: { application_id: str, note: { type: "string", description: "e.g. what the confirmation page said" } }, required: ["application_id"] },
  },
  {
    name: "list_handed_off_applications",
    description: "Applications the user handed to you to submit and not submitted yet, with apply link, resume files, form answers and open questions. Same data as list_ready_to_apply, only yours.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_application_packet",
    description: "Everything for one approved application waiting to be submitted: apply link, resume PDF/DOCX links, form answers, open questions, Why-company text, any emailed code.",
    inputSchema: { type: "object", properties: { application_id: str }, required: ["application_id"] },
  },
  {
    name: "flag_application_blocker",
    description: "You stopped on an application the user handed to you (CAPTCHA, a login, a question only the user can answer, a broken form). It goes back to the user's Submit sitting with your reason; do not call mark_submitted. The user can hand it to you again once it is cleared.",
    inputSchema: { type: "object", properties: { application_id: str, reason: { type: "string", description: "What stopped you, in one or two sentences" } }, required: ["application_id", "reason"] },
  },
  {
    name: "post_email_code",
    description: "Post a verification code you read from the user's mail for an application waiting to be submitted (see codeRequested in list_ready_to_apply). The user's autofill extension fills it into the form. Backup to the extension's own Gmail read; whichever arrives first is used.",
    inputSchema: { type: "object", properties: { application_id: str, code: { type: "string", pattern: "^[A-Za-z0-9-]{4,12}$" } }, required: ["application_id", "code"] },
  },
  {
    name: "update_tracking",
    description: "After the application was submitted: set status to confirmed, interview, offer or rejected, and/or add a note. Cannot change an application that has not been submitted.",
    inputSchema: {
      type: "object",
      properties: {
        application_id: str,
        status: { type: "string", enum: TRACKING_STATUSES },
        note: str,
        confirmation_ref: { type: "string", description: "e.g. the Gmail message id of the ATS receipt" },
      },
      required: ["application_id"],
    },
  },
  {
    name: "weekly_report",
    description: "Weekly funnel for the last 8 weeks (roles found, queued, approved, submitted, confirmed, interviews, offers, rejections) and submissions with no employer receipt email after 48 hours.",
    inputSchema: { type: "object", properties: {} },
  },
];

type Args = Record<string, unknown>;

class InputError extends Error {}

function text(args: Args, key: string, opts: { required?: boolean; max?: number; oneOf?: readonly string[] } = {}): string | undefined {
  const v = args[key];
  if (v === undefined || v === null || v === "") {
    if (opts.required) throw new InputError(`${key} is required`);
    return undefined;
  }
  if (typeof v !== "string") throw new InputError(`${key} must be a string`);
  if (v.length > (opts.max ?? 500)) throw new InputError(`${key} is too long`);
  if (opts.oneOf && !opts.oneOf.includes(v)) throw new InputError(`${key} must be one of ${opts.oneOf.join(", ")}`);
  return v;
}

function url(args: Args, key: string, required = false): string | undefined {
  const v = text(args, key, { required, max: 2000 });
  if (v === undefined) return undefined;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new InputError(`${key} is not a URL`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new InputError(`${key} must be http or https`);
  return v;
}

async function callTool(name: string, args: Args, deps: McpDeps): Promise<unknown> {
  switch (name) {
    case "list_roles": {
      const limit = args.limit === undefined ? 25 : Number(args.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new InputError("limit must be 1-100");
      return { roles: await deps.muse.listRoles(text(args, "status", { oneOf: ROLE_STATUSES }), limit) };
    }
    case "get_role": {
      const role = await deps.muse.getRole(text(args, "role_id", { required: true })!);
      if (!role) throw new InputError("no such role");
      return role;
    }
    case "add_role": {
      const role = {
        company: text(args, "company", { required: true, max: 200 })!,
        title: text(args, "title", { required: true, max: 200 })!,
        jdUrl: url(args, "jd_url", true)!,
        applyUrl: url(args, "apply_url"),
        locationText: text(args, "location_text", { max: 200 }),
        geography: text(args, "geography", { oneOf: GEOGRAPHIES }) as Geography | undefined,
        roleFamily: text(args, "role_family", { oneOf: ROLE_FAMILIES }) as RoleFamily | undefined,
        jdText: text(args, "jd_text", { required: true, max: 50_000 })!,
        source: text(args, "source", { oneOf: ["muse", "hiringcafe"] }) as "muse" | "hiringcafe" | undefined,
      };
      // Same title and place rules as every other source; fills geography and role family when Muse left them out.
      if (!role.geography || !role.roleFamily) {
        const c = classifyPosting({ source: "hiringcafe", externalId: role.jdUrl, company: role.company, title: role.title, locations: role.locationText ? [role.locationText] : [], jdUrl: role.jdUrl, jdText: role.jdText });
        if (c.kind === "skip")
          throw new InputError(c.reason === "title_not_target" ? `"${role.title}" is not one of the 7 target roles` : "location_text is outside the 10 target places (or missing)");
        role.geography ??= c.candidate.geography;
        role.roleFamily ??= c.candidate.roleFamily;
      }
      return deps.muse.addRole(role);
    }
    case "import_hiringcafe": {
      if (!deps.importExtract) throw new Error("Uploads need the database");
      return deps.importExtract(text(args, "extract", { required: true, max: 900_000 })!, text(args, "file_name", { max: 200 }) ?? null);
    }
    case "approve_resume":
      return {
        applicationId: await deps.muse.approveResume(
          text(args, "role_id", { required: true })!,
          text(args, "resume_id", { required: true })!,
          text(args, "pdf_sha256", { required: true, max: 128 })!,
        ),
      };
    case "mark_submitted": {
      const id = text(args, "application_id", { required: true })!;
      await deps.muse.markSubmittedByMuse(id, text(args, "note", { max: 2000 }) ?? null);
      return { applicationId: id, status: "submitted" };
    }
    case "list_handed_off_applications":
      return { applications: (await deps.readyToApply()).filter((i) => i.handedToMuse) };
    case "get_application_packet": {
      const id = text(args, "application_id", { required: true })!;
      const item = (await deps.readyToApply()).find((i) => i.applicationId === id);
      if (!item) throw new InputError(`application ${id} is not approved and waiting to be submitted`);
      return item;
    }
    case "flag_application_blocker": {
      const id = text(args, "application_id", { required: true })!;
      await deps.muse.flagBlocker(id, text(args, "reason", { required: true, max: 1000 })!);
      return { applicationId: id, handedBack: true };
    }
    case "post_email_code": {
      const code = text(args, "code", { required: true, max: 12 })!;
      if (!/^[A-Za-z0-9-]{4,12}$/.test(code)) throw new InputError("code must be 4-12 letters, digits or dashes");
      await deps.muse.postEmailCode(text(args, "application_id", { required: true })!, code);
      return { ok: true };
    }
    case "list_ready_to_apply":
      return { applications: await deps.readyToApply() };
    case "update_tracking": {
      const status = (text(args, "status", { oneOf: TRACKING_STATUSES }) ?? null) as TrackingStatus | null;
      const note = text(args, "note", { max: 2000 }) ?? null;
      if (!status && !note) throw new InputError("give a status or a note");
      const id = text(args, "application_id", { required: true })!;
      return { status: await deps.muse.updateTracking(id, status, note, text(args, "confirmation_ref", { max: 200 }) ?? null) };
    }
    case "weekly_report":
      return deps.report();
    default:
      throw new InputError(`unknown tool ${name}`);
  }
}

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Args;
}

/** Handles one JSON-RPC message. Returns null for notifications (no reply). */
export async function handleMcp(msg: RpcRequest, deps: McpDeps): Promise<object | null> {
  if (msg?.id === undefined || msg.id === null) return null;
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id, error: { code, message } });
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "new-horizon", version: "0.1.0" },
        instructions: "New Horizon job pipeline. You can read roles and resume packages, add roles, approve a queued role's resume, fill forms, post emailed codes the form asks for, submit applications the user handed off to you, and track applications. Never fake a submit: if a CAPTCHA or code stops you, leave the application for the user's Submit sitting.",
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      try {
        const args = (msg.params?.arguments as Args) ?? {};
        const out = await callTool(name, args, deps);
        await deps.onTool?.(name, args);
        return reply({ content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out });
      } catch (e) {
        // Tool errors go back to Muse as results so it can correct itself.
        return reply({ content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true });
      }
    }
    default:
      return fail(-32601, `method not found: ${msg.method}`);
  }
}

/**
 * The HTTP side: checks Muse's token (Authorization: Bearer <MUSE_TOKEN> only: a token in the URL
 * would land in request logs), then answers
 * one JSON-RPC message or a batch. Muse never gets the app password.
 */
export async function serveMcp(req: Request, token: string | undefined, deps: () => McpDeps | null): Promise<Response> {
  const auth = req.headers.get("authorization");
  const given = auth?.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!sameSecret(given, token)) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const d = deps();
  if (!d) return Response.json({ error: "Database is not configured" }, { status: 503 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, { status: 400 });
  }
  const out = Array.isArray(body)
    ? (await Promise.all(body.map((m) => handleMcp(m, d)))).filter((r) => r !== null)
    : await handleMcp(body as RpcRequest, d);
  if (out === null || (Array.isArray(out) && out.length === 0)) return new Response(null, { status: 202 });
  return Response.json(out);
}
