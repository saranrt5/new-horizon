import type { MuseStore, NewRole, TrackingStatus } from "./store";

interface App {
  id: string;
  roleId: string;
  status: string;
  notes: string[];
  events: { actor: string; from: string; to: string; note: string | null }[];
}

interface Resume {
  id: string;
  roleId: string;
  version: number;
  status: "draft" | "approved";
  pdfSha256: string;
  approvedBy?: string;
}

/** In-memory Muse store for tests. Mirrors the muse_* functions in 20261205000000_muse.sql and 20261207000000_muse_submit.sql. */
export class MemoryMuseStore implements MuseStore {
  roles: (NewRole & { id: string; status: string; addedBy: string })[] = [];
  resumes: Resume[] = [];
  apps: (App & { submittedBy?: string; handedOff?: boolean; code?: string; blocker?: string })[] = [];

  async listRoles(status: string | undefined, limit: number) {
    return this.roles
      .filter((r) => !status || r.status === status)
      .slice(0, limit)
      .map((r) => {
        // One application per role, so PostgREST embeds an object (or null), not a list.
        const a = this.apps.find((x) => x.roleId === r.id);
        return { ...r, applications: a ? { id: a.id, status: a.status } : null };
      });
  }
  async getRole(roleId: string) {
    const role = this.roles.find((r) => r.id === roleId);
    return role ? { role, scores: [], resume: null, application: this.apps.find((a) => a.roleId === roleId) ?? null } : null;
  }
  async addRole(r: NewRole) {
    const found = this.roles.find((x) => x.jdUrl === r.jdUrl);
    if (found) return { roleId: found.id, existing: true };
    const id = `role_${this.roles.length + 1}`;
    this.roles.push({ ...r, id, status: "new", addedBy: "muse" });
    return { roleId: id, existing: false };
  }
  async approveResume(roleId: string, resumeId: string, pdfSha256: string) {
    const role = this.roles.find((r) => r.id === roleId);
    if (!role || !["queued", "carried_over"].includes(role.status)) throw new Error(`role ${roleId} is not in the review queue`);
    const prev = this.apps.find((a) => a.roleId === roleId);
    if (prev && prev.status !== "preparing") throw new Error(`role ${roleId} already has an application in status ${prev.status}`);
    const newest = Math.max(...this.resumes.filter((r) => r.roleId === roleId).map((r) => r.version));
    const res = this.resumes.find((r) => r.id === resumeId && r.roleId === roleId && r.status === "draft" && r.version === newest);
    if (!res || res.pdfSha256 !== pdfSha256) throw new Error(`resume ${resumeId} is not the newest draft of role ${roleId}`);
    res.status = "approved";
    res.approvedBy = "muse";
    const app = prev ?? { id: `app_${roleId}`, roleId, status: "preparing", notes: [], events: [] };
    if (!prev) this.apps.push(app);
    app.events.push({ actor: "muse", from: app.status, to: "ready_for_user", note: "resume approved by Muse" });
    app.status = "ready_for_user";
    return app.id;
  }
  async markSubmittedByMuse(applicationId: string, note: string | null) {
    const a = this.apps.find((x) => x.id === applicationId && x.status === "ready_for_user" && x.handedOff);
    if (!a) throw new Error(`application ${applicationId} is not handed off to Muse and waiting to be submitted`);
    a.status = "submitted";
    a.code = undefined;
    a.submittedBy = "muse";
    a.events.push({ actor: "muse", from: "ready_for_user", to: "submitted", note: note ?? "Muse pressed Submit on the employer site" });
  }
  async flagBlocker(applicationId: string, reason: string) {
    const a = this.apps.find((x) => x.id === applicationId && x.status === "ready_for_user" && x.handedOff);
    if (!a) throw new Error(`application ${applicationId} is not handed off to Muse and waiting to be submitted`);
    a.handedOff = false;
    a.blocker = reason;
    a.events.push({ actor: "muse", from: "ready_for_user", to: "ready_for_user", note: `Muse handed it back: ${reason}` });
  }
  async postEmailCode(applicationId: string, code: string) {
    const a = this.apps.find((x) => x.id === applicationId && x.status === "ready_for_user");
    if (!a) throw new Error(`application ${applicationId} is not waiting to be submitted`);
    a.code = code;
  }
  async updateTracking(applicationId: string, status: TrackingStatus | null, note: string | null) {
    const a = this.apps.find((x) => x.id === applicationId);
    if (!a) throw new Error(`application ${applicationId} not found`);
    if (!["submitted", "confirmed", "interview", "offer", "rejected"].includes(a.status)) {
      throw new Error(`application ${applicationId} is ${a.status}: Muse can track it only after the user submits`);
    }
    const prev = a.status;
    a.status = status ?? prev;
    if (note) a.notes.push(`[muse] ${note}`);
    if (status) a.events.push({ actor: "muse", from: prev, to: a.status, note });
    return a.status;
  }
}
