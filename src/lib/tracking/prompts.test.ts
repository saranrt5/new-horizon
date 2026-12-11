import { describe, expect, it } from "vitest";
import { checkWhyDraft, NOT_ENOUGH } from "./prompts";

describe("why-company draft check", () => {
  const support = "Job post: we serve 40 hospitals. Masters: led a team of 12.";
  it("keeps an answer whose numbers come from the job post or masters", () => {
    expect(checkWhyDraft("  You serve 40 hospitals; I led 12 people.  ", support)).toEqual({ ok: true, text: "You serve 40 hospitals; I led 12 people." });
  });
  it("refuses a made-up number and the NOT ENOUGH reply", () => {
    expect(checkWhyDraft("I grew revenue 300%.", support)).toMatchObject({ ok: false, reason: expect.stringContaining("300") });
    expect(checkWhyDraft(NOT_ENOUGH, support)).toMatchObject({ ok: false });
    expect(checkWhyDraft("", support)).toMatchObject({ ok: false });
  });
});
