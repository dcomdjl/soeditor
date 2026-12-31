import { describe, expect, it } from "vitest";

import { createDomInlineCaretCompositionDispatchGuard } from "./inline-caret-composition.js";

describe("DOM inline caret composition dispatch guard", () => {
  it("consumes exactly one duplicate dispatch after a successful prime", () => {
    const guard = createDomInlineCaretCompositionDispatchGuard();
    const event = new CompositionEvent("compositionstart");
    let insidePrime = false;

    expect(
      guard.prime(event, () => {
        insidePrime = true;
        expect(guard.consumeDuplicate(event)).toBe(false);
        return true;
      }),
    ).toBe(true);
    expect(insidePrime).toBe(true);
    expect(guard.consumeDuplicate(event)).toBe(true);
    expect(guard.consumeDuplicate(event)).toBe(false);
  });

  it("does not retain a failed prime", () => {
    const guard = createDomInlineCaretCompositionDispatchGuard();
    const event = new CompositionEvent("compositionstart");

    expect(guard.prime(event, () => false)).toBe(false);
    expect(guard.consumeDuplicate(event)).toBe(false);
  });
});
