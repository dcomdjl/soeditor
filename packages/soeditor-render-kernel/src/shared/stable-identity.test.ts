import { describe, expect, it } from "vitest";

import { encodeStableIdentity } from "./stable-identity.js";

describe("stable structured identity", () => {
  it("keeps delimiter-bearing tuples distinct", () => {
    expect(encodeStableIdentity(["a:b", "c"])).not.toBe(
      encodeStableIdentity(["a", "b:c"]),
    );
    expect(encodeStableIdentity(["a,b", "c@d"])).not.toBe(
      encodeStableIdentity(["a", "b,c@d"]),
    );
  });

  it("canonicalizes plain record insertion order without conflating types", () => {
    expect(encodeStableIdentity({ second: 2, first: 1 })).toBe(
      encodeStableIdentity({ first: 1, second: 2 }),
    );
    expect(encodeStableIdentity(["1", 1, true, null])).not.toBe(
      encodeStableIdentity([1, "1", true, null]),
    );
    expect(encodeStableIdentity(-0)).toBe(encodeStableIdentity(0));
  });

  it("rejects non-finite numbers, cycles and runaway depth", () => {
    expect(() => encodeStableIdentity(Number.NaN)).toThrow(/finite/i);
    const cyclic: unknown[] = [];
    cyclic.push(cyclic);
    expect(() => encodeStableIdentity(cyclic as never)).toThrow(/cycles/i);
    let deep: unknown = "leaf";
    for (let depth = 0; depth < 66; depth += 1) {
      deep = [deep];
    }
    expect(() => encodeStableIdentity(deep as never)).toThrow(/depth/i);
  });
});
