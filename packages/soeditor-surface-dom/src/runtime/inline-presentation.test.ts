import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  type LexicalNode,
  type NodeKey,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";
import { attachDomSurface } from "../index.js";
import {
  bindDomPresentationSlot,
  registerDomInlinePresentationSource,
  SOEDITOR_DOM_PRESENTATION_PART_ATTRIBUTE,
} from "./inline-presentation.js";
import {
  getDomInlineCaretOwnerTarget,
  setDomInlineCaretOwnerTarget,
} from "./inline-caret-protocol.js";

describe("Dom inline presentation source", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  function mountEditor() {
    const root = document.createElement("div");
    document.body.append(root);
    const editor = createEditor();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => {
      surface.dispose();
    });
    return { editor, root };
  }

  it("applies and cleanly restores classes, attributes, and unmanaged decorations", () => {
    const { editor } = mountEditor();
    let textKey: NodeKey = "";
    editor.update(
      () => {
        const text = $createTextNode("hello");
        textKey = text.getKey();
        $getRoot().append($createParagraphNode().append(text));
      },
      { discrete: true },
    );

    const dom = editor.getElementByKey(textKey)!;
    dom.classList.add("existing-class");
    dom.setAttribute("data-existing", "keep");

    const listeners = new Set<() => void>();
    let active = true;
    const onClick = vi.fn();
    const unregister = registerDomInlinePresentationSource(editor, {
      id: "test/presentation",
      $keys: () => (active ? [textKey] : []),
      $read: (node: LexicalNode) =>
        active && node.getKey() === textKey
          ? {
              classes: ["injected-insert"],
              attributes: {
                "data-revision-id": "rec-1",
                "data-existing": "override",
              },
              before: [
                {
                  id: "del-1",
                  signature: "old",
                  tagName: "del",
                  className: "test-del",
                  render: (doc) => doc.createTextNode("old"),
                  onClick,
                },
              ],
            }
          : undefined,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
    cleanups.push(unregister);

    expect(dom.classList.contains("existing-class")).toBe(true);
    expect(dom.classList.contains("injected-insert")).toBe(true);
    expect(dom.getAttribute("data-revision-id")).toBe("rec-1");
    expect(dom.getAttribute("data-existing")).toBe("override");

    const del = dom.querySelector<HTMLElement>(
      `[${SOEDITOR_DOM_PRESENTATION_PART_ATTRIBUTE}="before"]`,
    );
    expect(del?.tagName).toBe("DEL");
    expect(del?.textContent).toBe("old");

    del!.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(onClick).toHaveBeenCalledTimes(1);

    // Turning presentation off restores original attributes and removes unmanaged DOM
    active = false;
    for (const listener of listeners) listener();

    expect(dom.classList.contains("existing-class")).toBe(true);
    expect(dom.classList.contains("injected-insert")).toBe(false);
    expect(dom.getAttribute("data-revision-id")).toBeNull();
    expect(dom.getAttribute("data-existing")).toBe("keep");
    expect(
      dom.querySelector(`[${SOEDITOR_DOM_PRESENTATION_PART_ATTRIBUTE}]`),
    ).toBeNull();
  });

  it("never binds nested inline caret owner when text host sits inside an outer inline owner", () => {
    const { editor } = mountEditor();
    let textKey: NodeKey = "";
    editor.update(
      () => {
        const text = $createTextNode("inside");
        textKey = text.getKey();
        $getRoot().append($createParagraphNode().append(text));
      },
      { discrete: true },
    );

    const dom = editor.getElementByKey(textKey)!;
    const inner = document.createElement("span");
    dom.append(inner);
    bindDomPresentationSlot(dom, inner);
    setDomInlineCaretOwnerTarget(dom.parentElement!, {
      policyId: "outer/owner",
      nodeKey: "outer-1",
      instanceId: "outer-1",
    });

    const unregister = registerDomInlinePresentationSource(editor, {
      id: "test/nested",
      $keys: () => [textKey],
      $read: (node) =>
        node.getKey() === textKey
          ? {
              before: [
                {
                  id: "del-1",
                  signature: "prev",
                  tagName: "del",
                  caretPolicy: "owner-before",
                  render: (doc) => doc.createTextNode("prev"),
                },
              ],
            }
          : undefined,
      subscribe: () => () => {},
    });
    cleanups.push(unregister);

    expect(getDomInlineCaretOwnerTarget(dom)).toBeNull();
  });

  it("rejects duplicate source IDs and is idempotent on cleanup", () => {
    const { editor } = mountEditor();
    const unreg = registerDomInlinePresentationSource(editor, {
      id: "dup-id",
      $read: () => undefined,
      subscribe: () => () => {},
    });
    expect(() =>
      registerDomInlinePresentationSource(editor, {
        id: "dup-id",
        $read: () => undefined,
        subscribe: () => () => {},
      }),
    ).toThrow(/Duplicate Dom inline presentation source id/);
    unreg();
    unreg(); // idempotent
  });
});
