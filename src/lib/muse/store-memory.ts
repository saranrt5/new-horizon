import type { MuseStore, NewRole, TrackingStatus } from "./store";

interface App {
  id: string;
  roleId: string;
  status: string;
  notes: string[];
  events: { actor: string; from: string; to: string; note: string | null }[];
}

/** In-memory Muse store for tests. Mirrors muse_update_tracking in 20261205000000_muse.sql. */
export class MemoryMuseStore implements MuseStore {
  roles: (NewRole & { id: string; status: string; addedBy: string })[] = [];
  apps: App[] = [];

  async listRoles(status: string | undefined, limit: number) {
    return this.roles
      .filter((r) => !status || r.status === status)
      .slice(0, limit)
      .map((r) => ({ ...r, applications: this.apps.filter((a) => a.roleId === r.id).map(({ id, status }) => ({ id, status })) }));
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
