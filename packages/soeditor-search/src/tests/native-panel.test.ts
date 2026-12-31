// @vitest-environment happy-dom
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  SKIP_DOM_SELECTION_TAG,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestEditor } from "@soeditor/testing";
import { getSearchOutput, SearchExtension } from "../extension.js";
import { mountSearchPanel } from "../ui/dom/index.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
function fixture() {
  const editor = createTestEditor(SearchExtension);
  cleanups.push(() => editor.dispose());
  editor.update(
    () =>
      $getRoot()
        .clear()
        .append($createParagraphNode().append($createTextNode("cat cat"))),
    { discrete: true },
  );
  const search = getSearchOutput(editor);
  const container = document.createElement("div");
  document.body.append(container);
  const mount = () => {
    const cleanup = mountSearchPanel({ editor, search, container });
    cleanups.push(cleanup);
    return cleanup;
  };
  return { editor, search, container, mount };
}
function button(container: HTMLElement, text: string): HTMLButtonElement {
  return [...container.querySelectorAll("button")].find(
    (item) => item.textContent === text,
  )!;
}
function input(container: HTMLElement, label: string): HTMLInputElement {
  return container.querySelector(`input[aria-label="${label}"]`)!;
}

describe("optional search DOM panel", () => {
  it("shares query/options and replacement with the public output and reacts to readonly and errors", () => {
    const { editor, search, container, mount } = fixture();
    mount();
    const query = input(container, "查找内容");
    expect(document.activeElement).toBe(query);
    expect(button(container, "下一个匹配").disabled).toBe(true);
    search.setQuery("cat");
    expect(query.value).toBe("cat");
    const replacement = input(container, "替换为");
    replacement.value = "dog";
    button(container, "替换下一个").click();
    expect(editor.read(() => $getRoot().getTextContent())).toBe("dog cat");
    editor.setEditable(false);
    expect(replacement.disabled).toBe(true);
    expect(button(container, "全部替换").disabled).toBe(true);
    expect(button(container, "下一个匹配").disabled).toBe(false);
    search.setQuery("(", { useRegex: true });
    expect(query.getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "正则表达式无效",
    );
  });

  it("releases subscriptions on rollback, supports remount, and keeps old cleanup from removing a new view", () => {
    const f = fixture();
    const release = vi.fn();
    const search = { ...f.search, subscribe: vi.fn(() => release) };
    const registration = vi
      .spyOn(f.editor, "registerEditableListener")
      .mockImplementationOnce(() => {
        throw new Error("registration failed");
      });
    expect(() => mountSearchPanel({ ...f, search })).toThrow(
      "registration failed",
    );
    expect(release).toHaveBeenCalledOnce();
    registration.mockRestore();
    const old = f.mount();
    expect(f.mount).toThrow(/already mounted/u);
    old();
    f.mount();
    old();
    expect(f.container.querySelectorAll("section")).toHaveLength(1);
  });

  it("closes with Escape, restores connected previous focus, and cleanup leaves shared query intact", () => {
    const f = fixture();
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    f.search.setQuery("cat");
    f.mount();
    input(f.container, "查找内容").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(f.container.children).toHaveLength(0);
    expect(document.activeElement).toBe(opener);
    expect(f.search.getSnapshot().query).toBe("cat");
  });

  it("marks only explicitly requested host mutations to preserve native focus in the same transaction", () => {
    const f = fixture();
    f.search.setQuery("cat");
    const tags: ReadonlySet<string>[] = [];
    cleanups.push(
      f.editor.registerUpdateListener((event) => {
        tags.push(event.tags);
      }),
    );
    f.search.next();
    expect(tags.some((set) => set.has(SKIP_DOM_SELECTION_TAG))).toBe(false);
    tags.length = 0;
    f.search.previous({ preserveDOMFocus: true });
    expect(tags.some((set) => set.has(SKIP_DOM_SELECTION_TAG))).toBe(true);
    tags.length = 0;
    f.search.replaceAll("dog", { preserveDOMFocus: true });
    expect(tags.some((set) => set.has(SKIP_DOM_SELECTION_TAG))).toBe(true);
    expect(f.editor.read(() => $getRoot().getTextContent())).toBe("dog dog");
  });
});
