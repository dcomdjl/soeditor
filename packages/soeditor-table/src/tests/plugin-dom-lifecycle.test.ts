// @vitest-environment happy-dom

import { $createTableNodeWithDimensions, $isTableNode } from "@lexical/table";
import { $getRoot } from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestEditor } from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";
import {
  TableControlsPluginExtension,
  TABLE_CONTROLS_ACTION_COMMAND,
} from "../plugins/controls/index.js";
import { TableResizePluginExtension } from "../plugins/resize/index.js";
import { mountTableControlsDom, mountTableResizeDom } from "../ui/dom/index.js";
import { registerTableResources } from "../interaction/dom/lifecycle.js";

const cleanups: Array<() => void> = [];
afterEach(async () => {
  await (
    window as unknown as { happyDOM: { waitUntilComplete(): Promise<void> } }
  ).happyDOM.waitUntilComplete();
  while (cleanups.length) cleanups.pop()!();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("optional table DOM view ownership", () => {
  it("keeps commands without default UI and mounts one replaceable explicit view", async () => {
    const editor = createTestEditor(TableControlsPluginExtension);
    cleanups.push(() => editor.dispose());
    let tableKey = "";
    editor.update(
      () => {
        const table = $createTableNodeWithDimensions(2, 2);
        tableKey = table.getKey();
        $getRoot().clear().append(table);
      },
      { discrete: true },
    );
    const root = document.createElement("div");
    const container = document.createElement("div");
    document.body.append(root, container);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(document.querySelector("[data-soeditor-table-controls]")).toBeNull();
    let handled = false;
    editor.update(
      () => {
        handled = editor.dispatchCommand(TABLE_CONTROLS_ACTION_COMMAND, {
          kind: "append",
          axis: "row",
          gridKey: tableKey,
        });
      },
      { discrete: true },
    );
    expect(handled).toBe(true);
    editor.read(() => {
      const table = $getRoot().getFirstChild();
      expect($isTableNode(table) && table.getChildrenSize()).toBe(3);
    });
    for (const invalidContainer of [
      root,
      document.createElement("div"),
      document.implementation.createHTMLDocument().body,
    ]) {
      expect(() =>
        mountTableControlsDom(editor, { container: invalidContainer }),
      ).toThrow("connected container outside the editor root");
      expect(
        document.querySelector("[data-soeditor-table-controls]"),
      ).toBeNull();
    }
    const first = mountTableControlsDom(editor, { container });
    expect(
      container.querySelector("[data-soeditor-table-controls]"),
    ).not.toBeNull();
    expect(() => mountTableControlsDom(editor, { container })).toThrow(
      "already mounted",
    );
    first();
    const second = mountTableControlsDom(editor, { container });
    cleanups.push(second);
    first();
    expect(
      container.querySelector("[data-soeditor-table-controls]"),
    ).not.toBeNull();
    editor.setEditable(false);
    expect(
      editor.dispatchCommand(TABLE_CONTROLS_ACTION_COMMAND, {
        kind: "append",
        axis: "row",
        gridKey: tableKey,
      }),
    ).toBe(false);
  });

  it.each(["controls", "resize"] as const)(
    "rolls back %s registration and allows a new mount",
    (mode) => {
      const editor = createTestEditor(
        TableControlsPluginExtension,
        TableResizePluginExtension,
      );
      cleanups.push(() => editor.dispose());
      const container = document.createElement("div");
      document.body.append(container);
      const mount = () =>
        mode === "controls"
          ? mountTableControlsDom(editor, { container })
          : mountTableResizeDom(editor, { container });
      const unregister = vi.fn();
      const rootSpy = vi
        .spyOn(editor, "registerRootListener")
        .mockReturnValueOnce(unregister);
      vi.spyOn(editor, "registerUpdateListener").mockImplementationOnce(() => {
        throw new Error("registration failed");
      });
      expect(mount).toThrow("registration failed");
      expect(unregister).toHaveBeenCalledOnce();
      rootSpy.mockRestore();
      cleanups.push(mount());
    },
  );

  it("continues rollback when a disposer throws and never disposes twice", () => {
    const disposed: string[] = [];
    expect(() =>
      registerTableResources(
        () => () => {
          disposed.push("first");
        },
        () => () => {
          disposed.push("second");
          throw new Error("cleanup");
        },
        () => {
          throw new Error("mount");
        },
      ),
    ).toThrow(AggregateError);
    expect(disposed).toEqual(["second", "first"]);
    const cleanup = vi.fn();
    const dispose = registerTableResources(() => cleanup);
    dispose();
    dispose();
    expect(cleanup).toHaveBeenCalledOnce();
  });
});
