import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { expect, it } from "vitest";
import { createEditor } from "@soeditor/core";
import { attachDomSurface } from "@soeditor/surface-dom";
import { getSearchOutput, SearchExtension } from "../extension.js";

it("refreshes fallback clipping on container resize without a document or window update", async () => {
  const highlightDescriptor = Object.getOwnPropertyDescriptor(
    window,
    "Highlight",
  );
  Object.defineProperty(window, "Highlight", {
    configurable: true,
    value: undefined,
  });
  const editor = createEditor({ extensions: [SearchExtension] });
  const clipper = document.createElement("div");
  clipper.style.cssText = "width:200px;height:50px;overflow:hidden;margin:20px";
  const root = document.createElement("div");
  root.style.cssText = "width:300px;white-space:nowrap;font:20px monospace";
  clipper.append(root);
  document.body.append(clipper);
  editor.update(
    () =>
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append($createTextNode("find and find")),
        ),
    { discrete: true },
  );
  const surface = attachDomSurface(editor, { mode: "dom", root });
  const markers = () => [
    ...document.querySelectorAll<HTMLElement>("[data-soeditor-search-match]"),
  ];
  try {
    await surface.ready;
    const search = getSearchOutput(editor);
    search.setQuery("find");
    await expect.poll(() => markers().length).toBe(2);
    const original = search.getSnapshot();
    const state = editor.getEditorState();
    clipper.style.width = "15px";
    await expect.poll(() => markers().length).toBe(1);
    await expect.poll(() => markers()[0]?.style.width).toBe("15px");
    expect(search.getSnapshot()).toBe(original);
    expect(editor.getEditorState()).toBe(state);
    editor.setEditable(false);
    expect(search.replaceAll("changed").replacedCount).toBe(0);
    expect(root.textContent).toBe("find and find");
    surface.dispose();
    await surface.closed;
    expect(markers()).toHaveLength(0);
  } finally {
    surface.dispose();
    editor.dispose();
    clipper.remove();
    if (highlightDescriptor !== undefined)
      Object.defineProperty(window, "Highlight", highlightDescriptor);
    else Reflect.deleteProperty(window, "Highlight");
  }
});
