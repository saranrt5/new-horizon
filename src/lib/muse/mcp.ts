import { sameSecret } from "../auth";
import { GEOGRAPHIES, ROLE_FAMILIES, type Geography, type RoleFamily } from "../domain";
import type { Item } from "../review/store";
import type { Report } from "../tracking/supabase";
import { TRACKING_STATUSES, type MuseStore, type TrackingStatus } from "./store";

/**
 * MCP server for Muse (JSON-RPC over Streamable HTTP, stateless, tools only).
 * Muse can read, add roles, get fill data and update tracking after Submit.
 * There is deliberately no tool that approves a resume, skips a role or marks
 * an application submitted: those are the user's, on the review screen.
 */

const ROLE_STATUSES = ["new", "filtered", "queued", "skipped", "carried_over", "dropped", "closed"] as const;
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export interface McpDeps {
  muse: MuseStore;
  /** Approved, not yet submitted applications with fill data (same as GET /api/apply). */
  readyToApply: () => Promise<Item[]>;
  /** Weekly funnel and submissions with no receipt after 48 hours. */
  report: () => Promise<Report>;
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
    description: "Add a role you found. It is scored and queued by the daily run like any other. The same job URL returns the role already stored.",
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
      },
      required: ["company", "title", "jd_url", "jd_text"],
    },
  },
  {
    name: "list_ready_to_apply",
    description: "Applications the user approved and has not submitted yet, with everything needed to fill the form: apply link, resume files, form answers, open questions, Why-company text. Fill only; the user presses Submit.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "update_tracking",
    description: "After the user has submitted: set status to confirmed, interview, offer or rejected, and/or add a note. Cannot approve, submit or change an application the user has not submitted.",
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
    case "add_role":
      return deps.muse.addRole({
        company: text(args, "company", { required: true, max: 200 })!,
        title: text(args, "title", { required: true, max: 200 })!,
        jdUrl: url(args, "jd_url", true)!,
        applyUrl: url(args, "apply_url"),
        locationText: text(args, "location_text", { max: 200 }),
        geography: text(args, "geography", { oneOf: GEOGRAPHIES }) as Geography | undefined,
        roleFamily: text(args, "role_family", { oneOf: ROLE_FAMILIES }) as RoleFamily | undefined,
        jdText: text(args, "jd_text", { required: true, max: 50_000 })!,
      });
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
        instructions: "New Horizon job pipeline. You can read roles and resume packages, add roles, fill forms and track applications after the user submits. Only the user approves resumes and presses Submit.",
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      try {
        const out = await callTool(name, (msg.params?.arguments as Args) ?? {}, deps);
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
 * The HTTP side: checks Muse's token (Authorization: Bearer <MUSE_TOKEN>, or
 * ?key=<MUSE_TOKEN> for MCP clients that cannot send headers), then answers
 * one JSON-RPC message or a batch. Muse never gets the app password.
 */
export async function serveMcp(req: Request, token: string | undefined, deps: () => McpDeps | null): Promise<Response> {
  const auth = req.headers.get("authorization");
  const given = auth?.startsWith("Bearer ") ? auth.slice(7) : (new URL(req.url).searchParams.get("key") ?? "");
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
