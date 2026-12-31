import { afterEach, describe, expect, it, vi } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_LOW,
  FOCUS_COMMAND,
  type LexicalEditor,
} from "lexical";

import {
  attachTestSurface,
  createCanvasContextRecorder,
  createCanvasTestEditor,
  createDeterministicCanvasGraphicsProvider,
} from "../../testing.js";

interface SourcePoint {
  readonly key: string;
  readonly offset: number;
  readonly type: "text" | "element";
}

interface NativeFocusSnapshot {
  readonly anchor: SourcePoint | null;
  readonly focus: SourcePoint | null;
  readonly geometryAuthority: string | undefined;
  readonly rect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("Canvas native input focus", () => {
  it("focuses native input at the latest discrete selection before the next animation frame", async () => {
    const fixture = await createFixture();
    expect(readNativeRect(fixture.textarea)).toEqual({
      x: 22,
      y: 12,
      width: 1,
      height: 20,
    });
    const focusSnapshots = recordNativeFocus(fixture.editor);

    fixture.select(fixture.secondKey, 3);
    fixture.surface.focus();

    expectNativeFocus(focusSnapshots, fixture.secondKey, 3, { x: 42, y: 36 });
  });

  it("focuses at the pointer-authored selection and retains the drag anchor", async () => {
    const fixture = await createFixture();
    const focusSnapshots = recordNativeFocus(fixture.editor);

    fixture.pointer("pointerdown", 42, 46);

    fixture.pointer("pointermove", 72, 46);
    fixture.editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.anchor).toMatchObject({
          key: fixture.secondKey,
          offset: 3,
        });
        expect(selection.focus).toMatchObject({
          key: fixture.secondKey,
          offset: 6,
        });
      }
    });
    fixture.pointer("pointerup", 72, 46);
    expectNativeFocus(focusSnapshots, fixture.secondKey, 3, { x: 42, y: 36 });
  });

  it("gives the first native focus an accepted insertion point without changing document JSON", async () => {
    const fixture = await createFixture(false);
    expect(fixture.editor.getEditorState().read($getSelection)).toBeNull();
    expect(fixture.textarea.dataset.soeditorTextInputGeometry).toBeUndefined();
    const beforeDocument = fixture.editor.getEditorState().toJSON();
    const focusSnapshots = recordNativeFocus(fixture.editor);

    fixture.surface.focus();

    expectNativeFocus(focusSnapshots, fixture.secondKey, 8, { x: 92, y: 36 });
    expect(fixture.editor.getEditorState().toJSON()).toEqual(beforeDocument);
  });

  it("uses the current point after a focus command subscriber changes selection", async () => {
    const fixture = await createFixture();
    const focusSnapshots = recordNativeFocus(fixture.editor);
    cleanups.push(
      fixture.editor.registerCommand(
        FOCUS_COMMAND,
        () => {
          fixture.select(fixture.secondKey, 5);
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );

    fixture.surface.focus();

    expectNativeFocus(focusSnapshots, fixture.secondKey, 5, { x: 62, y: 36 });
  });

  it("does not let a nested focus publish before the outer focus command finishes", async () => {
    const fixture = await createFixture();
    const focusSnapshots = recordNativeFocus(fixture.editor);
    cleanups.push(
      fixture.editor.registerCommand(
        FOCUS_COMMAND,
        () => {
          const text = $getNodeByKey(fixture.secondKey);
          if (!$isTextNode(text)) {
            throw new Error("Expected an attached text source");
          }
          text.select(3, 3);
          fixture.surface.focus();
          text.select(5, 5);
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );

    fixture.surface.focus();

    expectNativeFocus(focusSnapshots, fixture.secondKey, 5, { x: 62, y: 36 });
  });

  it("does not focus the detached native backend when a focus command disposes the surface", async () => {
    const fixture = await createFixture();
    const focusSnapshots = recordNativeFocus(fixture.editor);
    cleanups.push(
      fixture.editor.registerCommand(
        FOCUS_COMMAND,
        () => {
          fixture.surface.dispose();
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );

    expect(() => fixture.surface.focus()).not.toThrow();

    expect(focusSnapshots).toEqual([]);
    expect(fixture.textarea.isConnected).toBe(false);
    await expect(fixture.surface.closed).resolves.toBeUndefined();
  });

  it("does not let an old focus request enter a replacement surface", async () => {
    const fixture = await createFixture();
    const focusSnapshots = recordNativeFocus(fixture.editor);
    const replacements: Array<ReturnType<typeof attachTestSurface>> = [];
    cleanups.push(
      fixture.editor.registerCommand(
        FOCUS_COMMAND,
        () => {
          if (replacements.length === 0) {
            replacements.push(fixture.replaceSurface());
          }
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );

    expect(() => fixture.surface.focus()).not.toThrow();

    expect(focusSnapshots).toEqual([]);
    expect(fixture.textarea.isConnected).toBe(false);
    const replacement = replacements[0]!;
    await replacement.ready;
    fixture.select(fixture.secondKey, 5);
    replacement.focus();
    expectNativeFocus(focusSnapshots, fixture.secondKey, 5, { x: 62, y: 36 });
  });

  it("prepares native geometry when public focus is called before ready", async () => {
    const fixture = createUnreadyFixture(false);
    const focusSnapshots = recordNativeFocus(fixture.editor);

    fixture.surface.focus();

    expectNativeFocus(focusSnapshots, fixture.secondKey, 8, { x: 92, y: 36 });
    await expect(fixture.surface.ready).resolves.toBeUndefined();
  });

  it("finishes focus command selection before the first native focus when called before ready", async () => {
    const fixture = createUnreadyFixture();
    const focusSnapshots = recordNativeFocus(fixture.editor);
    cleanups.push(
      fixture.editor.registerCommand(
        FOCUS_COMMAND,
        () => {
          fixture.select(fixture.secondKey, 5);
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );

    fixture.surface.focus();

    expectNativeFocus(focusSnapshots, fixture.secondKey, 5, { x: 62, y: 36 });
    await expect(fixture.surface.ready).resolves.toBeUndefined();
  });
});

async function createFixture(withSelection = true) {
  const fixture = createUnreadyFixture(withSelection);
  await fixture.surface.ready;
  return fixture;
}

function createUnreadyFixture(withSelection = true) {
  const recorder = createCanvasContextRecorder();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((
    id: string,
  ) =>
    id === "2d"
      ? recorder.context
      : null) as typeof HTMLCanvasElement.prototype.getContext);
  const editor = createCanvasTestEditor();
  cleanups.push(() => editor.dispose());
  let secondKey = "";
  editor.update(
    () => {
      const first = $createTextNode("abcdefgh");
      const second = $createTextNode("ijklmnop");
      secondKey = second.getKey();
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(first),
          $createParagraphNode().append(second),
        );
      if (withSelection) {
        first.select(1, 1);
      }
    },
    { discrete: true },
  );
  const container = document.createElement("div");
  Object.defineProperties(container, {
    clientWidth: { value: 160 },
    clientHeight: { value: 120 },
  });
  document.body.append(container);
  const graphicsProvider = createDeterministicCanvasGraphicsProvider({
    unitWidth: 10,
  });
  cleanups.push(() => graphicsProvider.dispose());
  const options = {
    width: 160,
    height: 120,
    padding: 12,
    textStyle: { heightMultiplier: 1.25 },
    blockGap: 4,
    graphicsProvider,
  };
  const surface = attachTestSurface(editor, {
    mode: "canvas",
    container,
    options,
  });
  cleanups.push(() => surface.dispose());
  const textarea = container.querySelector("textarea")!;
  return {
    editor,
    surface,
    textarea,
    secondKey,
    replaceSurface() {
      surface.dispose();
      const replacement = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options,
      });
      cleanups.push(() => replacement.dispose());
      return replacement;
    },
    select(key: string, offset: number): void {
      editor.update(
        () => {
          const node = $getNodeByKey(key);
          if (!$isTextNode(node)) {
            throw new Error("Expected an attached text source");
          }
          node.select(offset, offset);
        },
        { discrete: true },
      );
    },
    pointer(
      type: "pointerdown" | "pointermove" | "pointerup",
      clientX: number,
      clientY: number,
    ): void {
      container.querySelector("canvas")!.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 43,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX,
          clientY,
        }),
      );
    },
  };
}

/** Observe the real backend focus call before native focus side effects run. */
function recordNativeFocus(editor: LexicalEditor): NativeFocusSnapshot[] {
  const snapshots: NativeFocusSnapshot[] = [];
  const nativeFocus = HTMLTextAreaElement.prototype.focus;
  vi.spyOn(HTMLTextAreaElement.prototype, "focus").mockImplementation(function (
    this: HTMLTextAreaElement,
    options?: FocusOptions,
  ): void {
    const points = editor.getEditorState().read(() => {
      const selection = $getSelection();
      return $isRangeSelection(selection)
        ? {
            anchor: snapshotPoint(selection.anchor),
            focus: snapshotPoint(selection.focus),
          }
        : { anchor: null, focus: null };
    });
    snapshots.push({
      ...points,
      geometryAuthority: this.dataset.soeditorTextInputGeometry,
      rect: readNativeRect(this),
    });
    nativeFocus.call(this, options);
  });
  return snapshots;
}

function snapshotPoint(point: SourcePoint): SourcePoint {
  return { key: point.key, offset: point.offset, type: point.type };
}

function readNativeRect(textarea: HTMLTextAreaElement) {
  return {
    x: Number.parseFloat(textarea.style.left),
    y: Number.parseFloat(textarea.style.top),
    width: Number.parseFloat(textarea.style.width),
    height: Number.parseFloat(textarea.style.height),
  };
}

function expectNativeFocus(
  snapshots: readonly NativeFocusSnapshot[],
  key: string,
  offset: number,
  point: { readonly x: number; readonly y: number },
): void {
  expect(snapshots.length).toBeGreaterThan(0);
  for (const snapshot of snapshots) {
    expect(snapshot).toEqual({
      anchor: { key, offset, type: "text" },
      focus: { key, offset, type: "text" },
      geometryAuthority: "accepted",
      rect: { ...point, width: 1, height: 20 },
    });
  }
}
