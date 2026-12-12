import { describe, expect, it } from "vitest";
import { bulkApprove, bulkMessage, MAX_PICKS, needsApproval, parsePicks } from "./approval";
import { addedLines, diffLine } from "./diff";
import { MemoryReviewStore, sampleDiffs, sampleItems } from "./store-memory";

const line = (text: string, source: string) => diffLine({ section: "experience", position: 0, text, source, master: "Master 1" });
const SAMPLE_ID = /^[\w-]{1,64}$/;

describe("added lines and the approval threshold", () => {
  it("counts only lines with no close counterpart in the cited master line", () => {
    const rows = [
      line("Led the payments fraud platform", "Led the payments fraud platform"),
      line("Cut chargeback losses 18% with risk rules", "Cut chargeback losses 18% by shipping real-time risk rules"),
      line("Negotiated co-marketing terms with retail partners", "Wrote the spec for tiered points"),
    ];
    expect(rows.map((r) => r.status)).toEqual(["exact", "tightened", "reframed"]);
    expect(addedLines(rows)).toBe(1);
  });

  it("at or under the threshold is ready; over it needs approval", () => {
    expect(needsApproval(8, 8)).toBe(false);
    expect(needsApproval(9, 8)).toBe(true);
    expect(needsApproval(1, 0)).toBe(true);
    const d = sampleDiffs();
    expect(addedLines(d.res_1)).toBe(1);
    expect(addedLines(d.res_2)).toBe(9);
  });
});

describe("parsePicks", () => {
  const a = "11111111-1111-4111-8111-111111111111";
  const b = "22222222-2222-4222-8222-222222222222";
  it("takes role:resume uuid pairs and drops duplicates", () => {
    expect(parsePicks([`${a}:${b}`, `${a}:${b}`])).toEqual([{ roleId: a, resumeId: b }]);
  });
  it("refuses empty, malformed, non-uuid and oversized lists", () => {
    expect(() => parsePicks([])).toThrow(/at least one/);
    expect(() => parsePicks([a])).toThrow(/not valid/);
    expect(() => parsePicks([`${a}:${b}:x`])).toThrow(/not valid/);
    expect(() => parsePicks(["role_1:res_1"])).toThrow(/not valid/);
    expect(() => parsePicks(Array.from({ length: MAX_PICKS + 1 }, () => `${a}:${b}`))).toThrow(/at most/);
  });
});

describe("bulk approve", () => {
  it("approves resumes under the threshold and skips the ones over it", async () => {
    const s = new MemoryReviewStore(sampleItems(), sampleDiffs());
    const picks = parsePicks(["role_1:res_1", "role_2:res_2"], SAMPLE_ID);
    const r = await bulkApprove(s, picks, 8);
    expect(r.approved.map((i) => i.roleId)).toEqual(["role_1"]);
    expect(r.held.map((h) => [h.item.roleId, h.added])).toEqual([["role_2", 9]]);
    expect(bulkMessage(r)).toMatch(/Approved 1\. .*1 needs your approval first/);
    expect((await s.readyToApply()).map((i) => i.roleId)).toEqual(["role_1"]);
    expect((await s.queue()).map((i) => i.roleId)).toContain("role_2");
  });

  it("uses the server's threshold, and refuses stale or still-tailoring picks", async () => {
    const s = new MemoryReviewStore(sampleItems(), sampleDiffs());
    const r = await bulkApprove(s, parsePicks(["role_1:res_1", "role_2:res_old", "role_3:res_3"], SAMPLE_ID), 0);
    expect(r.approved).toEqual([]);
    expect(r.held.map((h) => h.item.roleId)).toEqual(["role_1"]);
    expect(r.stale).toEqual(["role_2", "role_3"]);
    expect(bulkMessage(r)).toMatch(/^Nothing approved\. 1 needs your approval first.*2 changed since/);
  });
});
