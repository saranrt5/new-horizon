import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { extractSourceText, normaliseRoleLines } from "./extract";
import { parseMaster, parseRoles } from "./sources";

describe("normaliseRoleLines", () => {
  it("gives role headers the date gap the master parser needs, and leaves other lines alone", () => {
    const t = normaliseRoleLines("Senior PM | Acme Payments Sep 2021 - Present\nSan Jose, CA\nLed fraud work | 2021 - 2022 results");
    expect(t.split("\n")[0]).toBe("Senior PM | Acme Payments  Sep 2021 - Present");
    expect(t.split("\n")[2]).toBe("Led fraud work | 2021 - 2022 results");
    expect(parseRoles(parseMaster({ slot: 2, text: t, precedence: 1 }))).toHaveLength(1);
  });
  it("reads text files and refuses Word files", async () => {
    expect(await extractSourceText("m.md", new TextEncoder().encode("a\r\nb"))).toBe("a\nb");
    await expect(extractSourceText("m.docx", new Uint8Array())).rejects.toThrow(/save as PDF/);
  });
});
