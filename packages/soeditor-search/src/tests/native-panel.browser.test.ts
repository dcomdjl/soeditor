import robotoFontUrl from "@fontsource/roboto/files/roboto-latin-400-normal.woff?url";
import canvasKitWasmUrl from "canvaskit-wasm/bin/canvaskit.wasm?url";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createEditor } from "@soeditor/core";
import { attachDomSurface } from "@soeditor/surface-dom";
import { attachCanvasSurface } from "@soeditor/surface-canvas";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import {
  CANVAS_PARITY_FONT_FAMILY,
  createCanvasKitParityGraphicsProviderForTest,
} from "@soeditor/testing";
import { getSearchOutput, SearchExtension } from "../extension.js";
import { mountSearchPanel } from "../ui/dom/index.js";
import "../ui/styles.css";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  document.body.replaceChildren();
});

describe.each(["dom", "canvas"] as const)(
  "search default panel with %s Surface",
  (mode) => {
    it("preserves native input focus during navigation/replacement, handles readonly and restores focus on Escape", async () => {
      const editor = createEditor({
        extensions: [
          SearchExtension,
          ...(mode === "canvas" ? [CanvasSurfaceExtension] : []),
        ],
      });
      cleanups.push(() => editor.dispose());
      editor.update(
        () =>
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("cat cat"))),
        { discrete: true },
      );
      const root = document.createElement("div");
      root.style.cssText =
        "position:relative;overflow:hidden;width:320px;height:100px";
      const container = document.createElement("div");
      container.style.width = "240px";
      const opener = document.createElement("button");
      opener.textContent = "打开查找";
      document.body.append(root, opener, container);
      let surface;
      if (mode === "dom") {
        surface = attachDomSurface(editor, { mode, root });
      } else {
        const response = await fetch(robotoFontUrl);
        const graphicsProvider =
          await createCanvasKitParityGraphicsProviderForTest({
            fontBytes: await response.arrayBuffer(),
            canvasKitWasmUrl,
          });
        cleanups.push(() => graphicsProvider.dispose());
        surface = attachCanvasSurface(editor, {
          mode,
          container: root,
          options: {
            width: 320,
            height: 100,
            graphicsProvider,
            textStyle: {
              fontFamilies: [CANVAS_PARITY_FONT_FAMILY],
              fontSize: 16,
              heightMultiplier: 1.5,
              color: { red: 0, green: 0, blue: 0, alpha: 1 },
            },
          },
        });
      }
      cleanups.push(() => surface.dispose());
      await surface.ready;
      await page.getByRole("button", { name: "打开查找" }).click();
      opener.focus();
      const search = getSearchOutput(editor);
      const cleanup = mountSearchPanel({ search, editor, container });
      cleanups.push(cleanup);
      const query = page.getByRole("textbox", { name: "查找内容" });
      await query.fill("cat");
      await userEvent.keyboard("{Enter}");
      expect(document.activeElement).toBe(query.element());
      expect(search.getSnapshot().activeIndex).toBe(1);
      await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
      expect(search.getSnapshot().activeIndex).toBe(0);
      await userEvent.keyboard("{Tab}");
      // Native WebKit tab preference may skip buttons; it must still advance within the panel.
      expect(document.activeElement).not.toBe(query.element());
      expect(container.contains(document.activeElement)).toBe(true);
      const replacement = page.getByRole("textbox", { name: "替换为" });
      await replacement.fill("dog");
      await userEvent.keyboard("{Enter}");
      expect(document.activeElement).toBe(replacement.element());
      expect(editor.read(() => $getRoot().getTextContent())).toBe("dog cat");
      editor.setEditable(false);
      expect(
        page.getByRole("button", { name: "全部替换" }).element(),
      ).toHaveProperty("disabled", true);
      await query.click();
      await userEvent.keyboard("{Escape}");
      expect(container.children).toHaveLength(0);
      expect(document.activeElement).toBe(opener);
      expect(search.getSnapshot().query).toBe("cat");
      cleanup();
    });
  },
);
