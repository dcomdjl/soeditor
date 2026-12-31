import { expect, it, vi } from "vitest";
import {
  domInlineCaretOccurrencesAtLocalOffset,
  domTextBoundaryNavigation,
} from "./inline-caret-hit.js";
import { stepDomInlineCaretPastAdjacentText } from "./inline-caret-selection.js";

it("leaves navigation to native input when grapheme boundaries cannot be proven", () => {
  const block = document.createElement("p");
  const owner = document.createElement("span");
  owner.style.display = "inline-block";
  const text = document.createElement("span");
  text.textContent = "e\u0301👩‍💻";
  block.append(owner, text);
  document.body.append(block);
  const selection = document.getSelection()!;
  selection.collapse(block, 1);
  const measure = vi.spyOn(Range.prototype, "getBoundingClientRect");
  // Use an isolated module environment so the shared segmenter has no cache.
  vi.stubGlobal("Intl", {});
  try {
    expect(
      stepDomInlineCaretPastAdjacentText(owner, "owner-after", "ArrowRight"),
    ).toBe(false);
    expect(selection.anchorNode).toBe(block);
    expect(selection.anchorOffset).toBe(1);
    expect(domInlineCaretOccurrencesAtLocalOffset(text, 1)).toEqual([]);
    expect(domTextBoundaryNavigation(text, true)).toBeNull();
    expect(measure).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    measure.mockRestore();
    selection.removeAllRanges();
    block.remove();
  }
});
