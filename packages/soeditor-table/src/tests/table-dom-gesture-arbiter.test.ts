import { describe, expect, it, vi } from "vitest";

import { createTestEditor } from "@soeditor/testing";

import { TableExtension } from "../extension.js";
import { acquireTableDomGestureArbiter } from "../interaction/table-dom-runtime.js";

describe("@soeditor/table DOM gesture arbiter", () => {
  it("allows only one editor-scoped Table pointer gesture at a time", () => {
    const editor = createTestEditor(TableExtension);
    const resizeLease = acquireTableDomGestureArbiter(editor);
    const controlsLease = acquireTableDomGestureArbiter(editor);
    const cancelResize = vi.fn();
    try {
      const resize = resizeLease.arbiter.tryBegin("resize", 7, cancelResize);
      expect(resize).not.toBeNull();
      expect(
        controlsLease.arbiter.tryBegin("controls-reorder", 8, vi.fn()),
      ).toBeNull();
      expect(
        resize === null ? false : resizeLease.arbiter.isCurrent(resize),
      ).toBe(true);

      resizeLease.arbiter.finish(resize!);
      const reorder = controlsLease.arbiter.tryBegin(
        "controls-reorder",
        8,
        vi.fn(),
      );
      expect(reorder).not.toBeNull();
      expect(
        reorder === null ? false : controlsLease.arbiter.isCurrent(reorder),
      ).toBe(true);
      expect(cancelResize).not.toHaveBeenCalled();
    } finally {
      controlsLease.release();
      resizeLease.release();
      editor.dispose();
    }
  });

  it("cancels the active gesture when the last runtime lease is released", () => {
    const editor = createTestEditor(TableExtension);
    const lease = acquireTableDomGestureArbiter(editor);
    const cancel = vi.fn();
    lease.arbiter.tryBegin("resize", 3, cancel);

    lease.release();

    expect(cancel).toHaveBeenCalledTimes(1);
    editor.dispose();
  });
});
