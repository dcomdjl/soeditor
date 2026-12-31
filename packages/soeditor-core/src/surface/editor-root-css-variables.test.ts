import { afterEach, describe, expect, it, vi } from "vitest";

import { createEditor } from "../editor/create-editor.js";
import { registerEditorRootCssVariables } from "./editor-root-css-variables.js";

describe("registerEditorRootCssVariables", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("applies across root attachment and switches while restoring inline state", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const first = connectedRoot();
    const second = connectedRoot();
    first.style.setProperty("--product-accent", "#111827", "important");
    second.style.setProperty("--product-surface", "#f8fafc", "important");

    const unregister = registerEditorRootCssVariables(
      editor,
      Object.freeze({
        "--product-accent": "#2563eb",
        "--product-surface": "#eff6ff",
      }),
    );
    cleanups.push(unregister);
    expect(first.style.getPropertyValue("--product-accent")).toBe("#111827");

    editor.setRootElement(first);
    expect(first.style.getPropertyValue("--product-accent")).toBe("#2563eb");
    expect(first.style.getPropertyPriority("--product-accent")).toBe("");
    expect(first.style.getPropertyValue("--product-surface")).toBe("#eff6ff");

    editor.setRootElement(second);
    expect(first.style.getPropertyValue("--product-accent")).toBe("#111827");
    expect(first.style.getPropertyPriority("--product-accent")).toBe(
      "important",
    );
    expect(first.style.getPropertyValue("--product-surface")).toBe("");
    expect(second.style.getPropertyValue("--product-accent")).toBe("#2563eb");
    expect(second.style.getPropertyValue("--product-surface")).toBe("#eff6ff");

    unregister();
    expect(second.style.getPropertyValue("--product-accent")).toBe("");
    expect(second.style.getPropertyValue("--product-surface")).toBe("#f8fafc");
    expect(second.style.getPropertyPriority("--product-surface")).toBe(
      "important",
    );
  });

  it("restores the active root when Lexical detaches it", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const root = connectedRoot();
    root.style.setProperty("--product-accent", "#111827", "important");
    editor.setRootElement(root);
    const unregister = registerEditorRootCssVariables(editor, {
      "--product-accent": "#2563eb",
    });
    cleanups.push(unregister);

    expect(root.style.getPropertyValue("--product-accent")).toBe("#2563eb");
    editor.setRootElement(null);
    expect(root.style.getPropertyValue("--product-accent")).toBe("#111827");
    expect(root.style.getPropertyPriority("--product-accent")).toBe(
      "important",
    );
  });

  it("restores the active root when the editor is disposed", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const root = connectedRoot();
    root.style.setProperty("--product-accent", "#111827", "important");
    editor.setRootElement(root);
    const unregister = registerEditorRootCssVariables(editor, {
      "--product-accent": "#2563eb",
    });
    cleanups.push(unregister);

    editor.dispose();

    expect(root.style.getPropertyValue("--product-accent")).toBe("#111827");
    expect(root.style.getPropertyPriority("--product-accent")).toBe(
      "important",
    );
  });

  it("applies the same variable independently to each editor", () => {
    const firstEditor = createEditor();
    const secondEditor = createEditor();
    cleanups.push(
      () => firstEditor.dispose(),
      () => secondEditor.dispose(),
    );
    const firstRoot = connectedRoot();
    const secondRoot = connectedRoot();
    firstEditor.setRootElement(firstRoot);
    secondEditor.setRootElement(secondRoot);

    const unregisterFirst = registerEditorRootCssVariables(firstEditor, {
      "--product-accent": "first",
    });
    const unregisterSecond = registerEditorRootCssVariables(secondEditor, {
      "--product-accent": "second",
    });
    cleanups.push(unregisterFirst, unregisterSecond);

    expect(firstRoot.style.getPropertyValue("--product-accent")).toBe("first");
    expect(secondRoot.style.getPropertyValue("--product-accent")).toBe(
      "second",
    );
  });

  it("rolls back a partial apply", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const root = connectedRoot();
    root.style.setProperty("--product-accent", "host", "important");
    root.style.setProperty("--product-surface", "host-surface");
    editor.setRootElement(root);
    const applyError = new Error("apply failed");
    const setProperty = root.style.setProperty.bind(root.style);
    const setPropertySpy = vi
      .spyOn(root.style, "setProperty")
      .mockImplementation((name, value, priority) => {
        if (name === "--product-surface" && value === "active-surface") {
          throw applyError;
        }
        setProperty(name, value, priority);
      });

    let thrown: unknown;
    try {
      registerEditorRootCssVariables(editor, {
        "--product-accent": "active",
        "--product-surface": "active-surface",
      });
    } catch (error) {
      thrown = error;
    } finally {
      setPropertySpy.mockRestore();
    }

    expect(thrown).toBe(applyError);
    expect(root.style.getPropertyValue("--product-accent")).toBe("host");
    expect(root.style.getPropertyPriority("--product-accent")).toBe(
      "important",
    );
    expect(root.style.getPropertyValue("--product-surface")).toBe(
      "host-surface",
    );
    const unregister = registerEditorRootCssVariables(editor, {
      "--product-accent": "recovered",
      "--product-surface": "recovered-surface",
    });
    cleanups.push(unregister);
  });

  it("does not reapply disposed variables after a restore failure", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const first = connectedRoot();
    const second = connectedRoot();
    editor.setRootElement(first);
    const unregister = registerEditorRootCssVariables(editor, {
      "--product-accent": "active",
      "--product-surface": "active-surface",
    });
    cleanups.push(unregister);
    const restoreError = new Error("restore failed");
    const removeProperty = first.style.removeProperty.bind(first.style);
    const removePropertySpy = vi
      .spyOn(first.style, "removeProperty")
      .mockImplementation((name) => {
        if (name === "--product-accent") {
          throw restoreError;
        }
        return removeProperty(name);
      });

    let thrown: unknown;
    try {
      unregister();
    } catch (error) {
      thrown = error;
    } finally {
      removePropertySpy.mockRestore();
    }

    expect(thrown).toBe(restoreError);
    expect(first.style.getPropertyValue("--product-accent")).toBe("active");
    editor.setRootElement(second);
    expect(second.style.getPropertyValue("--product-accent")).toBe("");
    expect(second.style.getPropertyValue("--product-surface")).toBe("");

    const unregisterNext = registerEditorRootCssVariables(editor, {
      "--product-accent": "next",
      "--product-surface": "next-surface",
    });
    cleanups.push(unregisterNext);
  });

  it("rejects invalid names and values before listening", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const register = (variables: unknown): (() => void) =>
      registerEditorRootCssVariables(
        editor,
        variables as Parameters<typeof registerEditorRootCssVariables>[1],
      );

    expect(() => register({ color: "red" })).toThrow(/must match --/i);
    expect(() => register({ "--accent": 1 })).toThrow(/must be a string/i);
    expect(editor.getRootElement()).toBeNull();
  });

  it("preserves host baseline across root switches when multiple registrations overlap", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const first = connectedRoot();
    const second = connectedRoot();
    first.style.setProperty("--product-accent", "#111827", "important");
    second.style.setProperty("--product-accent", "#0f172a", "important");
    editor.setRootElement(first);

    const unregisterFirst = registerEditorRootCssVariables(editor, {
      "--product-accent": "#2563eb",
      "--product-only-first": "1px",
    });
    const unregisterSecond = registerEditorRootCssVariables(editor, {
      "--product-accent": "#dc2626",
    });
    cleanups.push(unregisterFirst, unregisterSecond);

    expect(first.style.getPropertyValue("--product-accent")).toBe("#dc2626");
    expect(first.style.getPropertyValue("--product-only-first")).toBe("1px");

    editor.setRootElement(second);
    expect(first.style.getPropertyValue("--product-accent")).toBe("#111827");
    expect(first.style.getPropertyPriority("--product-accent")).toBe(
      "important",
    );
    expect(first.style.getPropertyValue("--product-only-first")).toBe("");
    expect(second.style.getPropertyValue("--product-accent")).toBe("#dc2626");
    expect(second.style.getPropertyValue("--product-only-first")).toBe("1px");

    editor.setRootElement(null);
    expect(second.style.getPropertyValue("--product-accent")).toBe("#0f172a");
    expect(second.style.getPropertyPriority("--product-accent")).toBe(
      "important",
    );
    expect(second.style.getPropertyValue("--product-only-first")).toBe("");
  });

  it("keeps later override intact on out-of-order cleanup and restores host baseline last", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const root = connectedRoot();
    root.style.setProperty("--product-accent", "#111827", "important");
    editor.setRootElement(root);

    const unregisterFirst = registerEditorRootCssVariables(editor, {
      "--product-accent": "#2563eb",
    });
    const unregisterSecond = registerEditorRootCssVariables(editor, {
      "--product-accent": "#dc2626",
    });
    cleanups.push(unregisterFirst, unregisterSecond);

    // Disposing the shadowed registration first must not clobber the active override.
    unregisterFirst();
    expect(root.style.getPropertyValue("--product-accent")).toBe("#dc2626");

    // Disposing the remaining registration restores the original host baseline.
    unregisterSecond();
    expect(root.style.getPropertyValue("--product-accent")).toBe("#111827");
    expect(root.style.getPropertyPriority("--product-accent")).toBe(
      "important",
    );
  });

  it("falls back to earlier registration when a later override unregisters first", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const root = connectedRoot();
    root.style.setProperty("--product-accent", "#111827", "important");
    editor.setRootElement(root);

    const unregisterFirst = registerEditorRootCssVariables(editor, {
      "--product-accent": "#2563eb",
    });
    const unregisterSecond = registerEditorRootCssVariables(editor, {
      "--product-accent": "#dc2626",
    });
    cleanups.push(unregisterFirst, unregisterSecond);

    unregisterSecond();
    expect(root.style.getPropertyValue("--product-accent")).toBe("#2563eb");

    unregisterFirst();
    expect(root.style.getPropertyValue("--product-accent")).toBe("#111827");
    expect(root.style.getPropertyPriority("--product-accent")).toBe(
      "important",
    );
  });
});

function connectedRoot(): HTMLDivElement {
  const root = document.createElement("div");
  document.body.appendChild(root);
  return root;
}
