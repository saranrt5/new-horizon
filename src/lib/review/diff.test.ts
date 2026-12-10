import { describe, expect, it } from "vitest";
import { diffLine, numbersIn, sourceLines, summarize } from "./diff";

const src = "Cut international chargebacks 32% across 14 markets by launching 3-D Secure 2 with Adyen, saving $4.1M a year";

describe("master diff", () => {
  it("grades how far a line moved and checks every number against its source", () => {
    const exact = diffLine({ section: "experience", position: 1, master: "Master 2", source: src, text: "Cut international chargebacks 32% across 14 markets by launching 3-D Secure 2 with Adyen" });
    expect(exact).toMatchObject({ status: "exact", unbackedNumbers: [] });
    const tight = diffLine({ section: "experience", position: 2, master: "Master 2", source: src, text: "Cut chargebacks 32% in 14 markets with 3-D Secure 2, saving $4.1M yearly" });
    expect(tight.status).toBe("tightened");
    expect(tight.unbackedNumbers).toEqual([]);
    const off = diffLine({ section: "experience", position: 3, master: "Master 2", source: src, text: "Led fraud strategy that reduced disputes 3%" });
    expect(off).toMatchObject({ status: "reframed", unbackedNumbers: ["3%"] });
    expect(summarize([exact, tight, off])).toEqual({ exact: 1, tightened: 1, reframed: 1, unbacked: 1 });
  });

  it("does not let 15% pass on 150%", () => {
    expect(diffLine({ section: "s", position: 1, master: "M", source: "grew volume 150%", text: "grew volume 15%" }).unbackedNumbers).toEqual(["15%"]);
    expect(numbersIn("$1,200 and 45 LPA")).toEqual(["$1,200", "45 LPA"]);
  });

  it("reads cited lines by number and falls back to the excerpt", () => {
    expect(sourceLines("a\nb\nc", "M2:2-3", "x")).toBe("b c");
    expect(sourceLines("a\nb", "summary", "x")).toBe("x");
    expect(sourceLines(null, "2", "x")).toBe("x");
  });
});
