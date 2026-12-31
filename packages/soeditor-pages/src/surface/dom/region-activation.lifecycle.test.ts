// @vitest-environment happy-dom
import { createEditor } from "lexical";
import { describe, expect, it, vi } from "vitest";
import { registerPagesDOMRegionActivation } from "./region-activation.js";
import { registerPagesResources } from "../../editing/lifecycle.js";
import { DEFAULT_PAGES_LABELS } from "../../presentation/labels.js";

const ACTIVATION_OPTIONS = Object.freeze({
  labels: DEFAULT_PAGES_LABELS,
  $enterRegion: () => {},
  $exitRegion: () => {},
});

describe("Pages region mount ownership", () => {
  it("rejects duplicate owners and an old cleanup cannot revoke a replacement", () => {
    const editor = createEditor();
    const first = registerPagesDOMRegionActivation(editor, ACTIVATION_OPTIONS);
    expect(() =>
      registerPagesDOMRegionActivation(editor, ACTIVATION_OPTIONS),
    ).toThrow("already registered");
    first();
    const second = registerPagesDOMRegionActivation(editor, ACTIVATION_OPTIONS);
    first();
    expect(() =>
      registerPagesDOMRegionActivation(editor, ACTIVATION_OPTIONS),
    ).toThrow("already registered");
    second();
    registerPagesDOMRegionActivation(editor, ACTIVATION_OPTIONS)();
  });

  it("releases acquired listeners after registration failure and permits retry", () => {
    const editor = createEditor();
    const unregisterRoot = vi.fn();
    const unregisterUpdate = vi.fn();
    const root = vi
      .spyOn(editor, "registerRootListener")
      .mockReturnValueOnce(unregisterRoot);
    const update = vi
      .spyOn(editor, "registerUpdateListener")
      .mockReturnValueOnce(unregisterUpdate);
    const editable = vi
      .spyOn(editor, "registerEditableListener")
      .mockImplementationOnce(() => {
        throw new Error("editable registration");
      });
    expect(() =>
      registerPagesDOMRegionActivation(editor, ACTIVATION_OPTIONS),
    ).toThrow("editable registration");
    expect(unregisterRoot).toHaveBeenCalledOnce();
    expect(unregisterUpdate).toHaveBeenCalledOnce();
    root.mockRestore();
    update.mockRestore();
    editable.mockRestore();
    registerPagesDOMRegionActivation(editor, ACTIVATION_OPTIONS)();
  });

  it("continues release after an individual listener disposer fails", () => {
    const editor = createEditor();
    const unregisterRoot = vi.fn();
    vi.spyOn(editor, "registerRootListener").mockReturnValueOnce(
      unregisterRoot,
    );
    vi.spyOn(editor, "registerUpdateListener").mockReturnValueOnce(() => {
      throw new Error("cleanup");
    });
    const cleanup = registerPagesDOMRegionActivation(
      editor,
      ACTIVATION_OPTIONS,
    );
    expect(cleanup).toThrow(AggregateError);
    expect(unregisterRoot).toHaveBeenCalledOnce();
    expect(cleanup).not.toThrow();
    registerPagesDOMRegionActivation(editor, ACTIVATION_OPTIONS)();
  });

  it("rolls back editor-lifetime registrations in reverse order when a later capability fails", () => {
    const released: string[] = [];
    expect(() =>
      registerPagesResources(
        () => () => {
          released.push("summary");
        },
        () => () => {
          released.push("commands");
          throw new Error("cleanup");
        },
        () => {
          throw new Error("composer");
        },
      ),
    ).toThrow(AggregateError);
    expect(released).toEqual(["commands", "summary"]);
  });
});
