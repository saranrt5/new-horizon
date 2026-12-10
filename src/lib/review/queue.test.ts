import { describe, expect, it } from "vitest";
import { splitQueue } from "./queue";

describe("splitQueue", () => {
  it("never touches approved roles; a running batch wins over a draft, a draft over nothing", () => {
    const s = (...x: string[]) => new Set(x);
    expect(splitQueue(["a", "b", "c", "d", "e"], s("a"), s("b", "a"), s("b", "c"))).toEqual({ waiting: ["d", "e"], ready: ["c"], batches: ["b"] });
  });
});
