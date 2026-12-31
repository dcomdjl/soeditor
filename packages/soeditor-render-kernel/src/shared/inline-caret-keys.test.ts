import { describe, expect, it } from "vitest";

import {
  classifyInlineCaretKey,
  isCaretNavigationKey,
  isInlineCaretMutationKey,
  isTextProducingKey,
  type InlineCaretKeyInput,
  type InlineCaretKeyState,
} from "./inline-caret-keys.js";

function key(
  value: string,
  modifiers: Partial<Omit<InlineCaretKeyInput, "key">> = {},
): InlineCaretKeyInput {
  return {
    key: value,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    ...modifiers,
  };
}

const PRESENTATION: InlineCaretKeyState = { presentation: true };
const BOUNDARY: InlineCaretKeyState = {
  presentation: false,
  boundaryLease: true,
};
const NONE: InlineCaretKeyState = { presentation: false };

describe("inline caret key classification (DOM semantics)", () => {
  it("walks presentation stops only with unmodified horizontal arrows", () => {
    for (const value of ["ArrowLeft", "ArrowRight"]) {
      expect(classifyInlineCaretKey(key(value), PRESENTATION)).toBe(
        "walk-presentation",
      );
      expect(
        classifyInlineCaretKey(key(value, { shiftKey: true }), PRESENTATION),
      ).toBe("consume");
      expect(
        classifyInlineCaretKey(key(value, { altKey: true }), PRESENTATION),
      ).toBe("consume");
      expect(
        classifyInlineCaretKey(key(value, { metaKey: true }), PRESENTATION),
      ).toBe("release-and-pass");
    }
  });

  it("locks navigation, editing and text keys at a presentation stop", () => {
    for (const value of [
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
      "PageUp",
      "PageDown",
      "Enter",
      "Backspace",
      "Delete",
      "a",
      "Dead",
      "Process",
      "Unidentified",
    ]) {
      expect(classifyInlineCaretKey(key(value), PRESENTATION)).toBe("consume");
    }
    expect(
      classifyInlineCaretKey(key("Home", { altKey: true }), PRESENTATION),
    ).toBe("consume");
  });

  it("releases a presentation stop for Tab, Escape and non-clipboard shortcuts", () => {
    expect(classifyInlineCaretKey(key("Tab"), PRESENTATION)).toBe(
      "release-and-pass",
    );
    expect(
      classifyInlineCaretKey(key("Tab", { shiftKey: true }), PRESENTATION),
    ).toBe("release-and-pass");
    expect(classifyInlineCaretKey(key("Escape"), PRESENTATION)).toBe(
      "release-and-pass",
    );
    for (const value of ["z", "Z", "y", "a", "c"]) {
      expect(
        classifyInlineCaretKey(key(value, { ctrlKey: true }), PRESENTATION),
      ).toBe("release-and-pass");
      expect(
        classifyInlineCaretKey(key(value, { metaKey: true }), PRESENTATION),
      ).toBe("release-and-pass");
    }
  });

  it("consumes paste and cut at a presentation stop", () => {
    for (const value of ["v", "V", "x", "X"]) {
      expect(
        classifyInlineCaretKey(key(value, { metaKey: true }), PRESENTATION),
      ).toBe("consume");
    }
  });

  it("treats AltGraph text as text input, not a shortcut", () => {
    expect(
      classifyInlineCaretKey(
        key("@", { ctrlKey: true, altKey: true, altGraph: true }),
        PRESENTATION,
      ),
    ).toBe("consume");
    expect(
      isInlineCaretMutationKey(
        key("@", { ctrlKey: true, altKey: true, altGraph: true }),
      ),
    ).toBe(true);
    expect(isInlineCaretMutationKey(key("z", { ctrlKey: true }))).toBe(false);
  });

  it("passes modifier-only and unrelated keys", () => {
    for (const value of ["Shift", "Control", "Alt", "Meta", "CapsLock"]) {
      expect(classifyInlineCaretKey(key(value), PRESENTATION)).toBe("pass");
      expect(classifyInlineCaretKey(key(value), BOUNDARY)).toBe("pass");
    }
    expect(classifyInlineCaretKey(key("F5"), PRESENTATION)).toBe("pass");
    expect(classifyInlineCaretKey(key("ArrowLeft"), NONE)).toBe("pass");
    expect(classifyInlineCaretKey(key("a"), NONE)).toBe("pass");
  });

  it("restores a resting boundary caret before editing commands and input", () => {
    for (const value of ["Enter", "Backspace", "Delete"]) {
      expect(classifyInlineCaretKey(key(value), BOUNDARY)).toBe(
        "restore-and-dispatch",
      );
    }
    for (const value of ["c", "x", "v"]) {
      expect(
        classifyInlineCaretKey(key(value, { metaKey: true }), BOUNDARY),
      ).toBe("restore");
    }
    expect(classifyInlineCaretKey(key("z", { ctrlKey: true }), BOUNDARY)).toBe(
      "restore-and-release",
    );
    expect(classifyInlineCaretKey(key("Tab"), BOUNDARY)).toBe(
      "restore-and-release",
    );
    expect(classifyInlineCaretKey(key("ArrowUp"), BOUNDARY)).toBe(
      "restore-and-release",
    );
    expect(classifyInlineCaretKey(key("a"), BOUNDARY)).toBe("restore");
    expect(classifyInlineCaretKey(key("F5"), BOUNDARY)).toBe("pass");
  });

  it("blocks mutations of a selected whole owner and of readonly content", () => {
    const selected: InlineCaretKeyState = {
      presentation: false,
      ownerSelected: true,
    };
    expect(classifyInlineCaretKey(key("a"), selected)).toBe("block-mutation");
    expect(classifyInlineCaretKey(key("Enter"), selected)).toBe(
      "block-mutation",
    );
    // Backspace/Delete remove the selected owner through Lexical.
    expect(classifyInlineCaretKey(key("Backspace"), selected)).toBe("pass");
    expect(classifyInlineCaretKey(key("Delete"), selected)).toBe("pass");
    const readonly: InlineCaretKeyState = {
      presentation: false,
      readonlyTouched: true,
    };
    expect(classifyInlineCaretKey(key("Backspace"), readonly)).toBe(
      "block-mutation",
    );
    expect(classifyInlineCaretKey(key("z", { metaKey: true }), readonly)).toBe(
      "pass",
    );
  });

  it("classifies key families", () => {
    expect(isCaretNavigationKey(key("PageDown"))).toBe(true);
    expect(isCaretNavigationKey(key("Tab"))).toBe(false);
    expect(isTextProducingKey(key("é"))).toBe(true);
    expect(isTextProducingKey(key("Enter"))).toBe(false);
  });
});
