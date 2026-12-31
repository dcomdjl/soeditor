import { afterEach, describe, expect, it, vi } from "vitest";
import {
  $create,
  $createParagraphNode,
  $createTextNode,
  $getSelection,
  $getRoot,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_CRITICAL,
  COMPOSITION_END_COMMAND,
  TextNode,
  type EditorConfig,
  setDOMUnmanaged,
} from "lexical";

import { createEditor, getSurfaceCompositionSource } from "@soeditor/core";
import { attachDomSurface } from "../index.js";

function connectedRoot(): HTMLDivElement {
  const root = document.createElement("div");
  document.body.appendChild(root);
  return root;
}

describe("DOM surface", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("delegates reconciliation and editable state to Lexical", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("before")));
      },
      { discrete: true },
    );
    const root = connectedRoot();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(root.textContent).toBe("before");
    expect(root.getAttribute("contenteditable")).toBe("true");
    expect(root.getAttribute("aria-readonly")).toBe("false");
    expect(root.getAttribute("aria-multiline")).toBe("true");
    expect(root.getAttribute("data-lexical-editor")).toBe("true");
    expect(root.tabIndex).toBe(0);

    surface.focus();
    expect(document.activeElement).toBe(root);
    surface.blur();
    expect(document.activeElement).not.toBe(root);

    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) {
          text.setTextContent("after");
          text.selectEnd();
        }
      },
      { discrete: true },
    );
    expect(root.textContent).toBe("after");

    editor.setEditable(false);
    expect(root.getAttribute("contenteditable")).toBe("false");
    expect(root.getAttribute("aria-readonly")).toBe("true");
    editor.setEditable(true);
    expect(root.getAttribute("contenteditable")).toBe("true");
    expect(root.getAttribute("aria-readonly")).toBe("false");
  });

  it("publishes native composition through the editor-lifetime source and cleans listeners", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("native");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(2, 2);
      },
      { discrete: true },
    );
    const composition = getSurfaceCompositionSource(editor);
    let notifications = 0;
    const unsubscribe = composition.subscribe(() => {
      notifications += 1;
    });
    cleanups.push(unsubscribe);
    const root = connectedRoot();
    const rootRemoveEventListener = vi.spyOn(root, "removeEventListener");
    const windowRemoveEventListener = vi.spyOn(window, "removeEventListener");
    cleanups.push(() => {
      rootRemoveEventListener.mockRestore();
      windowRemoveEventListener.mockRestore();
    });
    const surface = attachDomSurface(editor, { mode: "dom", root });
    await surface.ready;

    const compositionEvent = (type: string, data: string): CompositionEvent => {
      const event = new CompositionEvent(type, { bubbles: true });
      Object.defineProperty(event, "data", { value: data });
      return event;
    };
    let snapshotSeenByBubbleListener = false;
    root.addEventListener(
      "compositionstart",
      () => {
        snapshotSeenByBubbleListener =
          composition.getSnapshot().status === "composing";
      },
      { once: true },
    );
    root.dispatchEvent(compositionEvent("compositionstart", ""));
    expect(snapshotSeenByBubbleListener).toBe(true);
    root.dispatchEvent(compositionEvent("compositionupdate", "中文"));
    expect(composition.getSnapshot()).toMatchObject({
      status: "composing",
      surface: "dom",
      storage: "native-editor-state",
      preedit: "中文",
      range: {
        anchor: { key: textKey, offset: 2, type: "text" },
        focus: { key: textKey, offset: 2, type: "text" },
      },
    });
    root.dispatchEvent(compositionEvent("compositionend", "中文"));
    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });

    root.dispatchEvent(compositionEvent("compositionstart", ""));
    expect(composition.getSnapshot()).toMatchObject({ status: "composing" });
    const notificationsBeforeDispose = notifications;
    surface.dispose();
    await surface.closed;
    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });
    expect(notifications).toBe(notificationsBeforeDispose + 1);
    for (const type of [
      "compositionstart",
      "compositionupdate",
      "compositionend",
      "blur",
      "focusout",
    ]) {
      expect(rootRemoveEventListener).toHaveBeenCalledWith(
        type,
        expect.any(Function),
        true,
      );
    }
    expect(windowRemoveEventListener).toHaveBeenCalledWith(
      "blur",
      expect.any(Function),
    );

    root.dispatchEvent(compositionEvent("compositionupdate", "stale"));
    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });

    editor.dispose();
    expect(() => composition.subscribe(() => undefined)).toThrow(
      /editor has been disposed/u,
    );
  });

  it("blocks a native composition start when an observer synchronously moves selection", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("canonical");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const root = connectedRoot();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const composition = getSurfaceCompositionSource(editor);
    cleanups.push(
      composition.subscribe(() => {
        if (composition.getSnapshot().status === "composing") {
          editor.update(
            () => {
              const text = $getRoot().getFirstDescendant();
              if (!$isTextNode(text)) {
                throw new Error("expected TextNode fixture");
              }
              text.select(0, 0);
            },
            { discrete: true },
          );
        }
      }),
    );

    surface.focus();
    let bubbleStarts = 0;
    root.addEventListener("compositionstart", () => {
      bubbleStarts += 1;
    });
    root.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
    );

    expect(composition.getSnapshot()).toEqual({ status: "idle", revision: 2 });
    expect(editor.isComposing()).toBe(false);
    expect(bubbleStarts).toBe(0);
    expect(
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        return $isRangeSelection(selection)
          ? {
              anchor: {
                key: selection.anchor.key,
                offset: selection.anchor.offset,
              },
              focus: {
                key: selection.focus.key,
                offset: selection.focus.offset,
              },
            }
          : null;
      }),
    ).toEqual({
      anchor: { key: textKey, offset: 0 },
      focus: { key: textKey, offset: 0 },
    });
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("canonical");
  });

  it("blocks a native composition start when an observer synchronously changes the document", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("canonical");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const root = connectedRoot();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const composition = getSurfaceCompositionSource(editor);
    cleanups.push(
      composition.subscribe(() => {
        if (composition.getSnapshot().status === "composing") {
          editor.update(
            () => {
              const text = $getRoot().getFirstDescendant();
              if (!$isTextNode(text)) {
                throw new Error("expected TextNode fixture");
              }
              text.setTextContent("observer-owned");
            },
            { discrete: true },
          );
        }
      }),
    );

    surface.focus();
    let bubbleStarts = 0;
    root.addEventListener("compositionstart", () => {
      bubbleStarts += 1;
    });
    root.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
    );

    expect(composition.getSnapshot()).toEqual({ status: "idle", revision: 2 });
    expect(editor.isComposing()).toBe(false);
    expect(bubbleStarts).toBe(0);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("observer-owned");
  });

  it("blocks a native composition update when an observer synchronously moves selection", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("canonical");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const root = connectedRoot();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const composition = getSurfaceCompositionSource(editor);
    cleanups.push(
      composition.subscribe(() => {
        const snapshot = composition.getSnapshot();
        if (snapshot.status === "composing" && snapshot.preedit === "stale") {
          editor.update(
            () => {
              const text = $getRoot().getFirstDescendant();
              if (!$isTextNode(text)) {
                throw new Error("expected TextNode fixture");
              }
              text.select(0, 0);
            },
            { discrete: true },
          );
        }
      }),
    );

    surface.focus();
    let bubbleUpdates = 0;
    root.addEventListener("compositionupdate", () => {
      bubbleUpdates += 1;
    });
    root.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
    );
    expect(editor.isComposing()).toBe(true);

    const update = new CompositionEvent("compositionupdate", {
      bubbles: true,
    });
    Object.defineProperty(update, "data", { value: "stale" });
    root.dispatchEvent(update);

    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });
    expect(editor.isComposing()).toBe(false);
    expect(bubbleUpdates).toBe(0);
    expect(
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        return $isRangeSelection(selection)
          ? {
              key: selection.anchor.key,
              offset: selection.anchor.offset,
              type: selection.anchor.type,
            }
          : null;
      }),
    ).toEqual({ key: textKey, offset: 0, type: "text" });
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("canonical");
  });

  it.each(["blur", "dispose", "switch"] as const)(
    "blocks a native composition update during a synchronous %s authority transition",
    async (transition) => {
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      editor.update(
        () => {
          const text = $createTextNode("canonical");
          $getRoot().clear().append($createParagraphNode().append(text));
          text.selectEnd();
        },
        { discrete: true },
      );
      const root = connectedRoot();
      const replacementRoot = connectedRoot();
      let surface = attachDomSurface(editor, { mode: "dom", root });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      const composition = getSurfaceCompositionSource(editor);
      cleanups.push(
        composition.subscribe(() => {
          const snapshot = composition.getSnapshot();
          if (
            snapshot.status !== "composing" ||
            snapshot.preedit !== "transition"
          ) {
            return;
          }
          if (transition === "blur") {
            surface.blur();
            return;
          }
          surface.dispose();
          if (transition === "switch") {
            surface = attachDomSurface(editor, {
              mode: "dom",
              root: replacementRoot,
            });
          }
        }),
      );

      surface.focus();
      let bubbleUpdates = 0;
      root.addEventListener("compositionupdate", () => {
        bubbleUpdates += 1;
      });
      root.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
      );
      expect(editor.isComposing()).toBe(true);
      const update = new CompositionEvent("compositionupdate", {
        bubbles: true,
      });
      Object.defineProperty(update, "data", { value: "transition" });
      root.dispatchEvent(update);
      await surface.ready;

      expect(composition.getSnapshot()).toMatchObject({ status: "idle" });
      expect(editor.isComposing()).toBe(false);
      expect(bubbleUpdates).toBe(0);
      expect(editor.getRootElement()).toBe(
        transition === "blur"
          ? root
          : transition === "switch"
            ? replacementRoot
            : null,
      );
      expect(
        editor.getEditorState().read(() => $getRoot().getTextContent()),
      ).toBe("canonical");
    },
  );

  it("cancels native composition at focus and editability boundaries without committing an end event", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("canonical");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    let compositionEndCommands = 0;
    cleanups.push(
      editor.registerCommand(
        COMPOSITION_END_COMMAND,
        () => {
          compositionEndCommands += 1;
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const composition = getSurfaceCompositionSource(editor);
    const root = connectedRoot();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const compositionEvent = (type: string, data: string): CompositionEvent => {
      const event = new CompositionEvent(type, { bubbles: true });
      Object.defineProperty(event, "data", { value: data });
      return event;
    };
    const startComposition = (): void => {
      root.dispatchEvent(compositionEvent("compositionstart", ""));
      root.dispatchEvent(compositionEvent("compositionupdate", "未提交"));
      expect(editor.isComposing()).toBe(true);
      expect(composition.getSnapshot()).toMatchObject({
        status: "composing",
        preedit: "未提交",
      });
    };
    const expectCancelled = (): void => {
      expect(editor.isComposing()).toBe(false);
      expect(composition.getSnapshot()).toMatchObject({ status: "idle" });
      expect(compositionEndCommands).toBe(0);
      expect(
        editor.getEditorState().read(() => $getRoot().getTextContent()),
      ).toBe("canonical");
    };

    surface.focus();
    startComposition();
    surface.blur();
    expectCancelled();

    // Delayed native tail events cannot commit or resurrect the revoked session.
    root.dispatchEvent(compositionEvent("compositionend", "未提交"));
    expectCancelled();
    root.dispatchEvent(compositionEvent("compositionupdate", "stale"));
    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });

    surface.focus();
    startComposition();
    const descendant = root.firstElementChild!;
    root.dispatchEvent(
      new FocusEvent("focusout", {
        bubbles: true,
        relatedTarget: descendant,
      }),
    );
    expect(composition.getSnapshot()).toMatchObject({ status: "composing" });
    root.dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
    );
    expectCancelled();

    surface.focus();
    startComposition();
    window.dispatchEvent(new Event("blur"));
    expectCancelled();

    surface.focus();
    startComposition();
    editor.setEditable(false);
    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });
    await Promise.resolve();
    expectCancelled();
    editor.setEditable(true);
  });

  it("discards revoked input in the managed text slot without editing the label or the document", async () => {
    class LabeledTextNode extends TextNode {
      $config() {
        return this.config("labeled-text-fixture", { extends: TextNode });
      }

      createDOM(config: EditorConfig): HTMLElement {
        const host = document.createElement("span");
        const label = document.createElement("span");
        label.textContent = "Label:";
        label.contentEditable = "false";
        setDOMUnmanaged(label);
        const content = super.createDOM(config);
        content.dataset.textSlot = "";
        host.append(label, content);
        return host;
      }

      getDOMSlot(element: HTMLElement) {
        return super
          .getDOMSlot(element)
          .withElement(
            element.querySelector<HTMLElement>("[data-text-slot]") ?? element,
          );
      }
    }

    const editor = createEditor({ nodes: [LabeledTextNode] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $create(LabeledTextNode).setTextContent("committed");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const root = connectedRoot();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    surface.focus();
    root.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    surface.blur();

    const before = editor.read("latest", () => $getRoot().getFirstDescendant());
    const onMutation = vi.fn();
    cleanups.push(
      editor.registerMutationListener(LabeledTextNode, onMutation, {
        skipInitialization: true,
      }),
    );
    const content = root.querySelector("[data-text-slot]")!.firstChild!;
    content.nodeValue = "stale input";
    root.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertCompositionText",
        isComposing: true,
      }),
    );
    expect(root.textContent).toBe("Label:committed");
    content.nodeValue = "stale end";
    root.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true }),
    );
    expect(root.textContent).toBe("Label:committed");
    expect(editor.read("latest", () => $getRoot().getFirstDescendant())).toBe(
      before,
    );
    expect(onMutation).not.toHaveBeenCalled();
    // A late event can commit a selection without editing any source node.
    const repaired = editor.getEditorState();
    const selection = editor.read(repaired, $getSelection);
    root.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true }),
    );
    expect(editor.read("latest", $getRoot)).toBe(
      editor.read(repaired, $getRoot),
    );
    expect(selection?.is(editor.read("latest", $getSelection))).toBe(true);
    expect(onMutation).not.toHaveBeenCalled();
  });

  it("restores consumer-owned root attributes and styles on disposal", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const root = connectedRoot();
    root.className = "consumer-root";
    root.setAttribute("role", "document");
    root.setAttribute("aria-multiline", "false");
    root.setAttribute("contenteditable", "plaintext-only");
    root.setAttribute("data-lexical-editor", "consumer-value");
    root.setAttribute("tabindex", "-1");
    root.style.setProperty("user-select", "none");
    root.style.setProperty("white-space", "normal");
    root.style.setProperty("word-break", "normal");
    const surface = attachDomSurface(editor, { mode: "dom", root });
    await surface.ready;

    expect(root.getAttribute("role")).toBe("document");
    expect(root.getAttribute("aria-multiline")).toBe("false");
    expect(root.style.userSelect).toBe("text");
    surface.dispose();
    await surface.closed;

    expect(editor.getRootElement()).toBeNull();
    expect(root.childNodes).toHaveLength(0);
    expect(root.className).toBe("consumer-root");
    expect(root.getAttribute("role")).toBe("document");
    expect(root.getAttribute("aria-multiline")).toBe("false");
    expect(root.getAttribute("contenteditable")).toBe("plaintext-only");
    expect(root.getAttribute("data-lexical-editor")).toBe("consumer-value");
    expect(root.getAttribute("tabindex")).toBe("-1");
    expect(root.style.userSelect).toBe("none");
    expect(root.style.whiteSpace).toBe("normal");
    expect(root.style.wordBreak).toBe("normal");
  });

  it("removes root-scoped inline boundary gesture listeners on disposal", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const root = connectedRoot();
    const addEventListener = vi.spyOn(root, "addEventListener");
    const removeEventListener = vi.spyOn(root, "removeEventListener");
    cleanups.push(() => {
      addEventListener.mockRestore();
      removeEventListener.mockRestore();
    });

    const surface = attachDomSurface(editor, { mode: "dom", root });
    await surface.ready;
    surface.dispose();
    await surface.closed;

    for (const type of ["mousedown", "click", "dragstart", "pointercancel"]) {
      const captureRegistrations = addEventListener.mock.calls.filter(
        ([registeredType, _listener, options]) =>
          registeredType === type && options === true,
      );
      expect(captureRegistrations.length).toBeGreaterThan(0);
      expect(
        captureRegistrations.every(([, listener]) =>
          removeEventListener.mock.calls.some(
            ([removedType, removedListener, options]) =>
              removedType === type &&
              removedListener === listener &&
              options === true,
          ),
        ),
      ).toBe(true);
    }
  });

  it("still detaches and restores the root when a listener cleanup throws", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const registerRootListener = editor.registerRootListener.bind(editor);
    Object.defineProperty(editor, "registerRootListener", {
      configurable: true,
      value: (
        listener: Parameters<typeof editor.registerRootListener>[0],
      ): (() => void) => {
        const unregister = registerRootListener(listener);
        return () => {
          unregister();
          throw new Error("root listener cleanup failed");
        };
      },
    });
    const root = connectedRoot();
    root.className = "consumer-root";
    root.setAttribute("contenteditable", "plaintext-only");
    const surface = attachDomSurface(editor, { mode: "dom", root });
    await surface.ready;

    expect(() => surface.dispose()).toThrow(AggregateError);
    await expect(surface.closed).resolves.toBeUndefined();
    expect(editor.getRootElement()).toBeNull();
    expect(root.childNodes).toHaveLength(0);
    expect(root.className).toBe("consumer-root");
    expect(root.getAttribute("contenteditable")).toBe("plaintext-only");
  });

  it("fails terminally if another integration replaces the Lexical root", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const root = connectedRoot();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    await surface.ready;
    const composition = getSurfaceCompositionSource(editor);
    root.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    expect(composition.getSnapshot()).toMatchObject({ status: "composing" });
    const foreignRoot = connectedRoot();

    editor.setRootElement(foreignRoot);
    await surface.closed;

    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });
    expect(editor.getRootElement()).toBe(foreignRoot);
    expect(root.hasAttribute("contenteditable")).toBe(false);
    expect(() => surface.focus()).toThrow(/failed state/i);
    expect(surface.getDiagnostics()).toMatchObject([
      {
        code: "SURFACE_FAILED",
        message: expect.stringMatching(/lost ownership/i),
        diagnosticCode: "SURFACE_OWNERSHIP_LOST",
        stage: "ownership",
      },
    ]);

    editor.setRootElement(null);
    const replacementRoot = connectedRoot();
    const replacement = attachDomSurface(editor, {
      mode: "dom",
      root: replacementRoot,
    });
    cleanups.push(() => replacement.dispose());
    await expect(replacement.ready).resolves.toBeUndefined();
  });

  it("fails terminally when the owned root is disconnected", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const root = connectedRoot();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    await surface.ready;

    root.remove();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await surface.closed;

    expect(editor.getRootElement()).toBeNull();
    expect(() => surface.blur()).toThrow(/failed state/i);
    expect(surface.getDiagnostics()).toMatchObject([
      {
        code: "SURFACE_FAILED",
        message: expect.stringMatching(/lost ownership/i),
      },
    ]);
  });

  it("tracks ownership after the owned root is reparented", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const initialParent = document.createElement("section");
    const nextParent = document.createElement("section");
    const root = document.createElement("div");
    initialParent.append(root);
    document.body.append(initialParent, nextParent);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    await surface.ready;

    nextParent.append(root);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(surface.getDiagnostics()).toEqual([]);

    root.remove();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await surface.closed;

    expect(editor.getRootElement()).toBeNull();
    expect(surface.getDiagnostics()).toMatchObject([
      {
        code: "SURFACE_FAILED",
        message: expect.stringMatching(/lost ownership/i),
      },
    ]);
  });

  it("rejects destructive or conflicting roots before taking ownership", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const disconnected = document.createElement("div");
    expect(() =>
      attachDomSurface(editor, { mode: "dom", root: disconnected }),
    ).toThrow(/connected/i);

    const nonEmpty = connectedRoot();
    nonEmpty.append("consumer content");
    expect(() =>
      attachDomSurface(editor, { mode: "dom", root: nonEmpty }),
    ).toThrow(/empty/i);
    expect(nonEmpty.textContent).toBe("consumer content");

    const foreignRoot = connectedRoot();
    editor.setRootElement(foreignRoot);
    const candidate = connectedRoot();
    expect(() =>
      attachDomSurface(editor, { mode: "dom", root: candidate }),
    ).toThrow(/already has a root/i);
    expect(candidate.childNodes).toHaveLength(0);
    editor.setRootElement(null);
  });
});
