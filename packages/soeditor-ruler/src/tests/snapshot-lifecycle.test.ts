import { createEditor } from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as pages from "@soeditor/pages";
import { registerRulerSnapshotListener } from "../headless/snapshot.js";

afterEach(() => vi.restoreAllMocks());

describe("Ruler snapshot registration", () => {
  it("rolls back the editor subscription when the Pages subscription fails", () => {
    const editor = createEditor();
    const unregisterEditor = vi.fn();
    vi.spyOn(editor, "registerUpdateListener").mockReturnValueOnce(
      unregisterEditor,
    );
    vi.spyOn(
      pages,
      "registerPagesLayoutSummaryListener",
    ).mockImplementationOnce(() => {
      throw new Error("Pages unavailable");
    });
    expect(() => registerRulerSnapshotListener(editor, vi.fn())).toThrow(
      "Pages unavailable",
    );
    expect(unregisterEditor).toHaveBeenCalledOnce();
    registerRulerSnapshotListener(editor, vi.fn())();
  });

  it("attempts both disposers after initial delivery fails and preserves both errors", () => {
    const editor = createEditor();
    const unregisterEditor = vi.fn();
    const unregisterPages = vi.fn(() => {
      throw new Error("cleanup");
    });
    vi.spyOn(editor, "registerUpdateListener").mockReturnValueOnce(
      unregisterEditor,
    );
    vi.spyOn(pages, "registerPagesLayoutSummaryListener").mockReturnValueOnce(
      unregisterPages,
    );
    expect(() =>
      registerRulerSnapshotListener(editor, () => {
        throw new Error("listener");
      }),
    ).toThrow(AggregateError);
    expect(unregisterEditor).toHaveBeenCalledOnce();
    expect(unregisterPages).toHaveBeenCalledOnce();
  });
});
