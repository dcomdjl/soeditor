import { describe, expect, it, vi } from "vitest";
import {
  snapshotCanvasInlineFocusSource,
  type CanvasInlineFocus,
} from "./inline-interaction.js";

describe("Canvas inline focus source", () => {
  it("preserves owner scope with an optional part focus cue", () => {
    let value: CanvasInlineFocus = {
      nodeKey: "field",
      color: "#2563eb",
      scope: "owner",
    };
    const source = snapshotCanvasInlineFocusSource({
      getSnapshot: () => value,
      subscribe: () => () => {},
    });
    expect(source.getSnapshot()?.scope).toBe("owner");
    value = { ...value, partId: "checkbox", kind: "vector" };
    expect(source.getSnapshot()).toMatchObject({
      scope: "owner",
      partId: "checkbox",
      kind: "vector",
    });
    value = { nodeKey: "field", color: "#2563eb" };
    expect(source.getSnapshot()?.scope).toBeUndefined();
  });
  it("snapshots focus without exposing mutable product data", () => {
    const value = {
      nodeKey: "owner",
      partId: "option",
      kind: "vector" as const,
      color: "#2563eb",
      outline: { width: 1, offset: 1, radius: 3 },
    };
    const source = snapshotCanvasInlineFocusSource({
      getSnapshot: () => value,
      subscribe: () => () => {},
    });
    const snapshot = source.getSnapshot();
    value.nodeKey = "new-owner";
    value.outline.width = 4;
    expect(snapshot?.nodeKey).toBe("owner");
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(snapshot?.outline?.width).toBe(1);
    expect(Object.isFrozen(snapshot?.outline)).toBe(true);
    expect(source.getSnapshot()?.nodeKey).toBe("new-owner");
  });
  it("releases subscriptions once and rejects malformed focus receipts", () => {
    const cleanup = vi.fn();
    let value: CanvasInlineFocus | null = null;
    const source = snapshotCanvasInlineFocusSource({
      getSnapshot: () => value,
      subscribe: () => cleanup,
    });
    const unsubscribe = source.subscribe(() => {});
    unsubscribe();
    unsubscribe();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(source.getSnapshot()).toBeNull();
    value = { nodeKey: "", color: "#000" };
    expect(() => source.getSnapshot()).toThrow(
      "Invalid Canvas inline focus snapshot",
    );
    value = {
      nodeKey: "owner",
      color: "#000",
      outline: { width: -1, offset: 1, radius: 3 },
    };
    expect(() => source.getSnapshot()).toThrow(
      "Invalid Canvas inline focus outline",
    );
    expect(() => snapshotCanvasInlineFocusSource({} as never)).toThrow(
      "getSnapshot and subscribe",
    );
  });
});
