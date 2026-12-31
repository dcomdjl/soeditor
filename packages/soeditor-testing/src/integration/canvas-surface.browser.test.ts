import { getExtensionDependencyFromEditor } from "@lexical/extension";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isTextNode,
  configExtension,
  ParagraphNode,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import {
  createEditor,
  SurfaceDisposedError,
  getEditorSurfaceSource,
  getSurfaceCompositionSource,
} from "@soeditor/core";
import { attachDomSurface, type DomSurface } from "@soeditor/surface-dom";
import {
  attachCanvasSurface,
  type CanvasSurface,
} from "@soeditor/surface-canvas";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";

import {
  createDeterministicCanvasAttachOptions,
  createDeterministicCanvasGraphicsProvider,
} from "../index.js";

const cleanups: Array<() => void> = [];
const caretDebugGlobal = globalThis as typeof globalThis & {
  __SOEDITOR_CARET_DEBUG__?: boolean;
};

afterEach(() => {
  const errors: unknown[] = [];
  while (cleanups.length > 0) {
    try {
      cleanups.pop()?.();
    } catch (error) {
      errors.push(error);
    }
  }
  delete caretDebugGlobal.__SOEDITOR_CARET_DEBUG__;
  vi.restoreAllMocks();
  document.body.replaceChildren();
  if (errors.length > 0) {
    throw new AggregateError(errors, "Canvas browser fixture cleanup failed");
  }
});

it.each([1, 1.25, 2, 3.6, 4])(
  "keeps a translucent spread ring outside the box at zoom %s",
  async (zoom) => {
    const editor = createEditor({ extensions: [CanvasSurfaceExtension] });
    cleanups.push(() => editor.dispose());
    let blurRadius = 0;
    let spreadRadius = 3;
    getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output.registerBlockBoxStyleResolver({
      id: "fixture/shadow",
      node: ParagraphNode,
      resolve: () => ({
        margin: 24,
        opacity: 0.5,
        boxShadows: [
          {
            offsetX: 0,
            offsetY: 0,
            blurRadius,
            spreadRadius,
            color: "rgba(59,130,246,0.5)",
          },
        ],
      }),
    });
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("ring")));
      },
      { discrete: true },
    );
    const container = document.createElement("div");
    container.style.cssText = "width:480px;height:320px";
    document.body.append(container);
    const options = createDeterministicCanvasAttachOptions({
      attach: { zoom, padding: 0, background: "#ffffff" },
    });
    cleanups.push(() => options.graphicsProvider.dispose());
    const surface = attachCanvasSurface(editor, {
      mode: "canvas",
      container,
      options,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const pixel = (x: number) => {
      const canvas = container.querySelector("canvas")!;
      return Array.from(
        canvas
          .getContext("2d")!
          .getImageData(Math.floor(x * zoom), Math.floor(34 * zoom), 1, 1).data,
      );
    };
    expect(pixel(22.5)[0]).toBeCloseTo(206, -1);
    expect(pixel(22.5)[2]).toBeGreaterThan(248);
    expect(pixel(25)).toEqual([255, 255, 255, 255]);
    expect(pixel(19)).toEqual([255, 255, 255, 255]);
    blurRadius = 2;
    surface.refresh();
    expect(pixel(22.5)[0]).toBeLessThan(230);
    expect(pixel(22.5)[2]).toBeGreaterThan(248);
    expect(pixel(25)).toEqual([255, 255, 255, 255]);
    spreadRadius = -3;
    blurRadius = 0;
    surface.refresh();
    expect(pixel(22.5)).toEqual([255, 255, 255, 255]);
  },
);
function createMountedCanvasEditor(initialText: string): {
  readonly editor: LexicalEditor;
  readonly container: HTMLDivElement;
  readonly surface: CanvasSurface;
} {
  const editor = createEditor({ extensions: [CanvasSurfaceExtension] });
  cleanups.push(() => editor.dispose());
  editor.update(
    () => {
      const text = $createTextNode(initialText);
      $getRoot().clear().append($createParagraphNode().append(text));
      text.selectStart();
    },
    { discrete: true },
  );
  const container = document.createElement("div");
  container.style.cssText = "width:320px;height:240px;";
  document.body.append(container);
  const graphicsProvider = createDeterministicCanvasGraphicsProvider();
  cleanups.push(() => graphicsProvider.dispose());
  const surface = attachCanvasSurface(editor, {
    mode: "canvas",
    container,
    options: createDeterministicCanvasAttachOptions({ graphicsProvider }),
  });
  cleanups.push(() => surface.dispose());
  return { editor, container, surface };
}

describe("Canvas surface in real browsers", () => {
  it("ignores injected controls, then releases after teardown before synchronous DOM recovery", async () => {
    const editor = createEditor({ extensions: [CanvasSurfaceExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("preserved")));
      },
      { discrete: true },
    );
    const source = getEditorSurfaceSource(editor);
    const container = document.createElement("div");
    const root = document.createElement("div");
    document.body.append(container, root);
    let fallback: DomSurface | undefined;
    const observed: unknown[] = [];
    const options = createDeterministicCanvasAttachOptions({
      attach: {
        onError() {
          observed.push(
            source.getSnapshot(),
            container.querySelector("textarea"),
          );
          fallback = attachDomSurface(editor, { mode: "dom", root });
        },
      },
    });
    cleanups.push(() => options.graphicsProvider.dispose());
    const surface = attachCanvasSurface(editor, {
      mode: "canvas",
      container,
      options,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const host = container.firstElementChild!;
    const ime = host.querySelector("textarea")!;
    const extra = document.createElement("input");
    const badge = document.createElement("span");
    container.append(badge);
    host.insertBefore(extra, ime);
    extra.style.cssText =
      "position:absolute;inset:10px;width:100px;height:24px;z-index:10";
    await userEvent.click(extra);
    await userEvent.keyboard("ab{Backspace}");
    expect(extra.value).toBe("a");
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("preserved");
    expect(surface.getDiagnostics()).toEqual([]);
    expect(observed).toEqual([]);
    // A clone is not the owned resource, even with identical attributes.
    ime.replaceWith(ime.cloneNode());
    await surface.closed;
    expect(observed).toMatchObject([
      {
        status: "idle",
        termination: {
          kind: "canvas",
          sessionId: 1,
          reason: "failed",
          diagnosticCode: "SURFACE_OWNERSHIP_LOST",
        },
      },
      null,
    ]);
    expect(badge.parentNode).toBe(container);
    expect(fallback).toBeDefined();
    await fallback!.ready;
    expect(root.textContent).toBe("preserved");
    surface.dispose();
    expect(source.getSnapshot()).toMatchObject({
      kind: "dom",
      phase: "ready",
      sessionId: 2,
    });
    fallback!.dispose();
    expect(source.getSnapshot()).toMatchObject({
      status: "idle",
      termination: { kind: "dom", reason: "disposed" },
    });
  });

  it("keeps a marked text run editable through IME and clears the diagnostic after repair", async () => {
    const editor = createEditor({
      extensions: [
        configExtension(CanvasSurfaceExtension, {
          unsupportedNodePolicy: "readonly-diagnostic",
        }),
      ],
    });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const t = $createTextNode("Plain").toggleFormat("lowercase");
        $getRoot().clear().append($createParagraphNode().append(t));
        t.selectEnd();
      },
      { discrete: true },
    );
    const container = document.createElement("div");
    container.style.cssText = "width:320px;height:240px";
    document.body.append(container);
    const errors = vi.fn();
    const options = createDeterministicCanvasAttachOptions({
      attach: { onError: errors },
    });
    cleanups.push(() => options.graphicsProvider.dispose());
    const surface = attachCanvasSurface(editor, {
      mode: "canvas",
      container,
      options,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    surface.focus();
    expect(surface.getDiagnostics()).toMatchObject([{ code: "DEGRADED_TEXT" }]);
    const before = editor.getEditorState();
    const input = container.querySelector("textarea")!;
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    input.value = "ni";
    input.dispatchEvent(
      new CompositionEvent("compositionupdate", { data: "ni" }),
    );
    for (const type of ["beforeinput", "input"])
      input.dispatchEvent(
        new InputEvent(type, {
          bubbles: true,
          cancelable: type === "beforeinput",
          inputType: "insertCompositionText",
          isComposing: true,
          data: "",
        }),
      );
    await nextPaint();
    expect(errors).not.toHaveBeenCalled();
    expect(getSurfaceCompositionSource(editor).getSnapshot()).toMatchObject({
      status: "composing",
      preedit: "ni",
    });
    expect(editor.getEditorState()).toBe(before);
    expect(surface.getDiagnostics()).toMatchObject([{ code: "DEGRADED_TEXT" }]);
    input.dispatchEvent(new CompositionEvent("compositionend", { data: "你" }));
    await nextPaint();
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("Plain你");
    editor.update(
      () => {
        for (const node of $getRoot().getAllTextNodes()) node.setFormat(0);
      },
      { discrete: true },
    );
    await nextPaint();
    expect(surface.getDiagnostics()).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("logs changed Accepted caret client geometry and clears on dispose", async () => {
    caretDebugGlobal.__SOEDITOR_CARET_DEBUG__ = true;
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { editor, surface } = createMountedCanvasEditor("browser");
    await surface.ready;
    surface.focus();
    await nextPaint();

    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if (!$isTextNode(text)) throw new Error("expected browser text node");
        text.selectEnd();
      },
      { discrete: true },
    );
    await nextPaint();
    surface.dispose();

    const payloads = info.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.startsWith("[soeditor:caret] "))
      .map(
        (line) =>
          JSON.parse(line.slice(line.indexOf("{")!)) as Record<string, unknown>,
      );
    const changed = payloads.filter(
      (payload) =>
        payload.surface === "canvas" && payload.event === "position-changed",
    );
    expect(changed.length).toBeGreaterThanOrEqual(2);
    expect(changed[0]).toMatchObject({
      source: "formal-selection",
      visualPoint: { offset: 0 },
      lexicalPoint: { offset: 0, type: "text" },
      geometry: {
        clientCss: {
          x: expect.any(Number),
          y: expect.any(Number),
          height: 24,
        },
      },
    });
    expect(changed.at(-1)).toMatchObject({
      visualPoint: { offset: 7 },
      lexicalPoint: { offset: 7, type: "text" },
    });
    expect(payloads.at(-1)).toMatchObject({
      surface: "canvas",
      event: "position-cleared",
    });
  });

  it("commits trusted pointer-focused keyboard input through Lexical", async () => {
    const { editor, container, surface } = createMountedCanvasEditor("browser");
    await surface.ready;

    expect(surface.getCapabilities()).toMatchObject({
      semanticAccessibility: "unsupported-use-dom-surface",
      editing: "editable",
      ime: "text",
      imePlatformValidation: "unverified",
    });
    const target = container.querySelector<HTMLCanvasElement>(
      "[data-soeditor-canvas-target]",
    );
    const ime = container.querySelector<HTMLTextAreaElement>("textarea");
    expect(target).not.toBeNull();
    expect(ime).not.toBeNull();
    const host = container.firstElementChild as HTMLElement;
    expect(host.hasAttribute("role")).toBe(false);
    expect(ime!.getAttribute("aria-hidden")).toBe("true");
    await nextPaint();
    const hostBounds = host.getBoundingClientRect();
    const inputBounds = ime!.getBoundingClientRect();
    expect(inputBounds.width).toBeGreaterThanOrEqual(1);
    expect(inputBounds.height).toBeCloseTo(24);
    expect(inputBounds.left).toBeGreaterThanOrEqual(hostBounds.left);
    expect(inputBounds.top).toBeGreaterThanOrEqual(hostBounds.top);
    expect(inputBounds.right).toBeLessThanOrEqual(hostBounds.right);
    expect(inputBounds.bottom).toBeLessThanOrEqual(hostBounds.bottom);

    const trustedEvents: Array<{
      readonly type: string;
      readonly isTrusted: boolean;
      readonly defaultPrevented: boolean;
      readonly inputType?: string;
      readonly data?: string | null;
    }> = [];
    for (const type of [
      "pointerdown",
      "focusin",
      "keydown",
      "beforeinput",
      "input",
    ]) {
      container.addEventListener(type, (event) => {
        const inputEvent = event as InputEvent;
        trustedEvents.push({
          type,
          isTrusted: event.isTrusted,
          defaultPrevented: event.defaultPrevented,
          ...(type === "beforeinput" || type === "input"
            ? {
                inputType: inputEvent.inputType,
                data: inputEvent.data,
              }
            : {}),
        });
      });
    }

    await userEvent.click(target!, {
      position: { x: 160, y: 32 },
    });
    expect(document.activeElement).toBe(ime);
    await userEvent.keyboard("A");

    expect(
      trustedEvents.find((event) => event.type === "pointerdown"),
    ).toMatchObject({
      isTrusted: true,
      defaultPrevented: true,
    });
    expect(
      trustedEvents.find(
        (event) => event.type === "focusin" && event.isTrusted,
      ),
    ).toBeDefined();
    expect(
      trustedEvents.find((event) => event.type === "keydown"),
    ).toMatchObject({
      isTrusted: true,
    });
    expect(
      trustedEvents.find((event) => event.type === "beforeinput"),
    ).toMatchObject({
      inputType: "insertText",
      data: "A",
      isTrusted: true,
      defaultPrevented: true,
    });
    expect(trustedEvents.some((event) => event.type === "input")).toBe(false);
    expect(ime!.value).toBe("");
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("browserA");

    surface.dispose();
    await surface.closed;
    expect(container.childNodes).toHaveLength(0);
    expect(() => surface.focus()).toThrow(SurfaceDisposedError);
  });

  it("fails closed when the owned Canvas host is removed", async () => {
    const { container, surface } = createMountedCanvasEditor("owned");
    await surface.ready;

    container.firstElementChild!.remove();
    await surface.closed;

    expect(container.childNodes).toHaveLength(0);
    expect(() => surface.focus()).toThrow(/failed state/i);
    expect(surface.getDiagnostics()).toMatchObject([
      {
        code: "SURFACE_FAILED",
        message: expect.stringMatching(/lost ownership/i),
      },
    ]);
  });
});

async function nextPaint(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
