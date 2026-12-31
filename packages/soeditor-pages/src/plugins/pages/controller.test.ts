// @vitest-environment happy-dom

import { $createTextNode, $getRoot, configExtension } from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";
import { $createPageSectionNode } from "../../document/page-section-node.js";
import { PagesExtension } from "../../extension.js";
import { createPagesController } from "./controller.js";

describe("createPagesController (framework-agnostic)", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  it("maintains stable snapshots, enforces lifecycle, and returns structured results", () => {
    let allowHeader = false;
    const editor = createEditor({
      extensions: [
        configExtension(PagesExtension, {
          editingPolicy: {
            canEditHeader: () => allowHeader,
          },
        }),
      ],
    });
    cleanups.push(() => editor.dispose());

    editor.update(
      () => {
        const section = $createPageSectionNode({
          format: { size: "16K", orientation: "portrait" },
        });
        section.getFirstChildOrThrow().selectStart();
        $getRoot().clear().append(section);
      },
      { discrete: true },
    );

    const controller = createPagesController(editor, { defaultUnit: "mm" });
    cleanups.push(() => controller.dispose());

    const unmount = controller.mount();
    expect(() => controller.mount()).toThrow(/already mounted/);

    const initial = controller.getSnapshot();
    expect(initial).not.toBeNull();
    expect(initial?.isPaged).toBe(true);
    expect(initial?.defaultUnit).toBe("mm");
    expect(initial?.activeSection?.sizePreset).toBe("16K");
    expect(initial?.capabilities.canEditHeader).toBe(false);
    expect(initial?.capabilities.canEditFooter).toBe(true);

    // Snapshot reference stays stable when nothing changed.
    expect(controller.getSnapshot()).toBe(initial);

    const listener = vi.fn();
    const unsub1 = controller.subscribe(listener);
    const unsub2 = controller.subscribe(listener);

    // Policy-locked header returns structured POLICY_DENIED.
    expect(controller.enterRegion("header")).toMatchObject({
      ok: false,
      code: "POLICY_DENIED",
    });

    // Invalid margin returns structured INVALID_VALUE.
    expect(controller.setMargin("left", -5, "mm")).toMatchObject({
      ok: false,
      code: "INVALID_VALUE",
    });

    // Valid paper size preset change updates snapshot and notifies each lease.
    expect(controller.setPageSizePreset("A4")).toEqual({ ok: true });
    expect(controller.getSnapshot()?.activeSection?.sizePreset).toBe("A4");
    expect(listener).toHaveBeenCalledTimes(2);

    unsub1();
    expect(controller.setOrientation("landscape")).toEqual({ ok: true });
    expect(listener).toHaveBeenCalledTimes(3);
    unsub2();

    // Readonly mode returns READONLY.
    editor.setEditable(false);
    expect(controller.setPageColor("#ffffff")).toMatchObject({
      ok: false,
      code: "READONLY",
    });
    editor.setEditable(true);

    // Unlocking header dynamically lets controller enter header editing.
    allowHeader = true;
    editor.update(
      () => {
        const section = $getRoot().getFirstChildOrThrow();
        if ("getFirstChildOrThrow" in section) {
          const p = (
            section as {
              getFirstChildOrThrow: () => {
                append: (n: ReturnType<typeof $createTextNode>) => void;
              };
            }
          ).getFirstChildOrThrow();
          p.append($createTextNode("refresh"));
        }
      },
      { discrete: true },
    );
    expect(controller.enterRegion("header")).toEqual({ ok: true });
    expect(controller.getSnapshot()?.activeRegion.kind).toBe("header");
    expect(controller.exitRegion()).toEqual({ ok: true });
    expect(controller.getSnapshot()?.activeRegion.kind).toBe("body");

    // Unmount is idempotent and permits remounting; dispose is terminal.
    unmount();
    unmount();
    const unmount2 = controller.mount();
    unmount2();

    controller.dispose();
    controller.dispose();
    expect(controller.getSnapshot()).toBeNull();
    expect(controller.setOrientation("portrait")).toMatchObject({
      ok: false,
      code: "DISPOSED",
    });
  });
});
