import { describe, expect, it } from "vitest";
import { compact, compilePrompt, DEFAULT_PROMPT, defaultPrompt, excludedSections } from "./prompt-graph";
import { TAILOR_PROMPT_VERSION } from "./prompt";

describe("tailoring prompt outline", () => {
  it("keeps the built-in prompt's words and version, with fewer tokens", () => {
    const p = defaultPrompt();
    expect(p.version).toBe(TAILOR_PROMPT_VERSION);
    expect(p.tokens).toBeLessThan(p.rawTokens);
    expect(p.text).toContain("Every fact (number, employer, title, date, tool, skill, scope, outcome) comes from a master.");
    expect(p.text).not.toContain("**");
    const titles = p.sections.map((s) => s.title);
    expect(titles).toEqual(expect.arrayContaining(["Hard rules", "3B. Borders, layout, and formatting — exact specification", "How to answer the brief in this app"]));
    expect(compilePrompt(DEFAULT_PROMPT).hash).toBe(p.hash); // same body, same bytes: cache-friendly
  });

  it("links sections that cite each other, and leaves out switched-off sections with their children", () => {
    const p = compilePrompt(DEFAULT_PROMPT, ["3. Rewrite for a PM hiring decision"]);
    const s3b = p.sections.find((s) => s.key === "3B")!;
    expect(s3b.included).toBe(false); // child of 3
    expect(p.sections.find((s) => s.title === "Hard rules")!.included).toBe(true);
    expect(compilePrompt(DEFAULT_PROMPT).sections.find((s) => s.key === "3C")!.refsFrom.length).toBeGreaterThan(0);
    expect(p.text).not.toContain("Bullet upgrade formula");
    expect(p.version).toMatch(/^tailor-v5\.1-custom-[0-9a-f]{10}$/);
    expect(p.tokens).toBeLessThan(defaultPrompt().tokens);
  });

  it("compacts without changing words", () => {
    expect(compact("**Bold**  text *with* emphasis   \n\n\n\nnext")).toBe("Bold text with emphasis\n\nnext");
    expect(compact("keep 2*3 and a*b")).toBe("keep 2*3 and a*b");
  });
});

describe("excludedSections", () => {
  it("switches off only shown sections that were unticked; new or renamed headings are sent", () => {
    const titles = ["1. Role", "2. Rules", "3. New heading"];
    const shown = new Set(["1. Role", "2. Rules", "2. Old name"]);
    expect(excludedSections(titles, shown, new Set(["1. Role"]))).toEqual(["2. Rules"]);
    expect(excludedSections(["9. Renamed"], shown, new Set())).toEqual([]);
  });
});
