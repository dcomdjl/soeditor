import { describe, expectTypeOf, it } from "vitest";

import type { InlineCaretSelectionAction } from "@soeditor/core/surface";
import type { InlineCaretAction } from "@soeditor/render-kernel";

// Core must not depend on Render Kernel, so the Lexical materialization
// vocabulary is declared separately. Keep it identical to the kernel policy
// vocabulary minus the non-materializing "preserve" action.
describe("inline caret action vocabulary", () => {
  it("keeps Core materialization actions in lockstep with Render Kernel policy actions", () => {
    expectTypeOf<
      Exclude<InlineCaretAction, "preserve">
    >().toEqualTypeOf<InlineCaretSelectionAction>();
  });
});
