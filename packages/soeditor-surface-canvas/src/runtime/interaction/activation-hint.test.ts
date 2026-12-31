import { describe, expect, it } from "vitest";
import { createEditor } from "@soeditor/core";
import { createCanvasActivationHint } from "./activation-hint.js";

describe("Canvas story activation hint", () => {
  it("clears stale hints on scroll, selection updates, readonly and disposal", () => {
    const editor = createEditor();
    const host = document.createElement("div");
    document.body.append(host);
    const hint = createCanvasActivationHint(host, editor);
    const tooltip = () =>
      document.querySelector("[data-soeditor-canvas-activation-hint]");
    try {
      hint.bind();
      hint.bind();
      hint.show("双击编辑页眉", 20, 30);
      expect(tooltip()?.textContent).toBe("双击编辑页眉");
      host.dispatchEvent(new Event("scroll"));
      expect(tooltip()).toBeNull();
      hint.show("双击编辑页脚", 20, 30);
      editor.update(() => {}, { discrete: true });
      expect(tooltip()).toBeNull();
      hint.show("双击编辑页脚", 20, 30);
      editor.setEditable(false);
      expect(tooltip()).toBeNull();
      hint.show("双击编辑页脚", 20, 30);
      expect(tooltip()).toBeNull();
      editor.setEditable(true);
      hint.show("<img src=bad>", 20, 30);
      expect(tooltip()?.querySelector("img")).toBeNull();
      hint.unbind();
      hint.show("双击编辑页眉", 20, 30);
      expect(tooltip()).toBeNull();
    } finally {
      hint.unbind();
      host.remove();
      editor.dispose();
    }
  });
});
