import { describe, expect, it, vi } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $isElementNode,
  $isTextNode,
} from "lexical";

import { createCanvasTestEditor as createEditor } from "../../testing.js";
import { getCanvasSurfaceRegistry } from "../../extension/canvas-surface-extension.js";
import {
  createDeterministicCanvasAttachOptions,
  createDeterministicCanvasGraphicsProvider,
} from "../../testing.js";
import {
  getCanvasFlowLayout,
  getCanvasFlowVisualExtents,
  canvasFlowPaintBounds,
} from "@soeditor/render-kernel";
import type {
  CanvasGraphicsProvider,
  ParagraphArtifact,
} from "@soeditor/render-kernel";
import { createCanvasDocumentFlowEngine } from "./flow-layout-engine.js";

class IterationCountingSet<T> extends Set<T> {
  iterations = 0;

  [Symbol.iterator](): ReturnType<Set<T>["values"]> {
    this.iterations += 1;
    return super[Symbol.iterator]();
  }
}

function createTestFlowEngine(
  editor: ReturnType<typeof createEditor>,
  measureText?: (text: string) => number,
) {
  const graphicsProvider = createDeterministicCanvasGraphicsProvider({
    ...(measureText === undefined
      ? {}
      : { measureText: (text) => measureText(text) }),
  });
  const attach = createDeterministicCanvasAttachOptions({ graphicsProvider });
  return {
    graphicsProvider,
    input: {
      editorState: editor.getEditorState(),
      contentWidth: 240,
      padding: 0,
      lineHeight: 24,
      blockGap: 0,
    },
    engine: createCanvasDocumentFlowEngine({
      registry: getCanvasSurfaceRegistry(editor)!,
      unsupportedNodePolicy: "error",
      graphicsProvider,
      textStyle: attach.textStyle,
    }),
  };
}

function createTestDraft(
  engine: ReturnType<typeof createCanvasDocumentFlowEngine>,
  graphicsProvider: CanvasGraphicsProvider,
  id: string,
  disposeValue: (value: ParagraphArtifact) => void,
) {
  return engine.deriveDraft(
    (context) =>
      context.create(id, id, () =>
        graphicsProvider.createParagraph({
          id,
          text: id,
          width: 120,
          baseStyle: { fontFamilies: ["Test"], fontSize: 16 },
        }),
      ),
    disposeValue,
  );
}

describe("Canvas document flow invalidation", () => {
  it.each(["reset", "dispose", "invalidateCandidates"] as const)(
    "discards a draft value completed after %s invalidated its build",
    (operation) => {
      const editor = createEditor();
      const { engine, graphicsProvider } = createTestFlowEngine(editor);
      const value = { draft: true };
      const disposeValue = vi.fn();
      try {
        expect(() =>
          engine.deriveDraft(() => {
            engine[operation]();
            return value;
          }, disposeValue),
        ).toThrow();
        expect(disposeValue).toHaveBeenCalledExactlyOnceWith(value);
        if (operation === "dispose") {
          expect(() => engine.deriveDraft(() => value, disposeValue)).toThrow(
            /disposed/,
          );
          expect(() => engine.reset()).toThrow(/disposed/);
          expect(() =>
            engine.derive({
              editorState: editor.getEditorState(),
              contentWidth: 240,
              padding: 0,
              lineHeight: 24,
              blockGap: 0,
            }),
          ).toThrow(/disposed/);
        } else {
          engine.accept(
            engine.derive({
              editorState: editor.getEditorState(),
              contentWidth: 240,
              padding: 0,
              lineHeight: 24,
              blockGap: 0,
            }),
          );
          const next = engine.deriveDraft(() => value, disposeValue);
          expect(engine.acquireDraft(next)).toBe(true);
          engine.releaseDraft();
          expect(disposeValue).toHaveBeenCalledTimes(2);
        }
      } finally {
        engine.dispose();
        graphicsProvider.dispose();
        editor.dispose();
      }
    },
  );

  it("releases both pending and presented drafts when one wrapper cleanup fails", () => {
    const editor = createEditor();
    const { engine, graphicsProvider } = createTestFlowEngine(editor);
    const disposePresented = vi.fn();
    const disposePending = vi.fn(() => {
      throw new Error("wrapper cleanup failed");
    });
    try {
      engine.accept(
        engine.derive({
          editorState: editor.getEditorState(),
          contentWidth: 240,
          padding: 0,
          lineHeight: 24,
          blockGap: 0,
        }),
      );
      const presented = engine.deriveDraft(() => "presented", disposePresented);
      expect(engine.acquireDraft(presented)).toBe(true);
      engine.deriveDraft(() => "pending", disposePending);
      expect(() => engine.dispose()).toThrow(
        /Canvas flow resource cleanup failed/,
      );
      expect(disposePresented).toHaveBeenCalledExactlyOnceWith("presented");
      expect(disposePending).toHaveBeenCalledExactlyOnceWith("pending");
      expect(() => engine.dispose()).not.toThrow();
      expect(disposePresented).toHaveBeenCalledTimes(1);
      expect(disposePending).toHaveBeenCalledTimes(1);
    } finally {
      engine.dispose();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it.each(["native", "wrapper"] as const)(
    "retains a replacement draft acquired during %s draft cleanup",
    (cleanup) => {
      const editor = createEditor();
      const { engine, graphicsProvider } = createTestFlowEngine(editor);
      const disposeNext = vi.fn();
      const replaceDraft = () => {
        const next = engine.deriveDraft(() => "next", disposeNext);
        expect(engine.acquireDraft(next)).toBe(true);
      };
      const disposePrevious = vi.fn(() => {
        if (cleanup === "wrapper") replaceDraft();
      });
      try {
        engine.accept(
          engine.derive({
            editorState: editor.getEditorState(),
            contentWidth: 240,
            padding: 0,
            lineHeight: 24,
            blockGap: 0,
          }),
        );
        const paragraph = graphicsProvider.createParagraph({
          id: "draft",
          text: "draft",
          width: 120,
          baseStyle: { fontFamilies: ["Test"], fontSize: 16 },
        });
        const disposeParagraph = paragraph.dispose.bind(paragraph);
        vi.spyOn(paragraph, "dispose").mockImplementation(() => {
          disposeParagraph();
          if (cleanup === "native") replaceDraft();
        });
        const previous = engine.deriveDraft((context) => {
          context.create("draft", "draft@1", () => paragraph);
          return "previous";
        }, disposePrevious);
        expect(engine.acquireDraft(previous)).toBe(true);

        engine.releaseDraft();

        expect(paragraph.disposed).toBe(true);
        expect(disposePrevious).toHaveBeenCalledExactlyOnceWith("previous");
        expect(disposeNext).not.toHaveBeenCalled();
        engine.releaseDraft();
        expect(disposeNext).toHaveBeenCalledExactlyOnceWith("next");
      } finally {
        engine.dispose();
        graphicsProvider.dispose();
        editor.dispose();
      }
    },
  );

  it("releases a draft wrapper even when native paragraph cleanup throws", () => {
    const editor = createEditor();
    const { engine, graphicsProvider } = createTestFlowEngine(editor);
    const disposeValue = vi.fn();
    const failure = new Error("native cleanup failed");
    try {
      engine.accept(
        engine.derive({
          editorState: editor.getEditorState(),
          contentWidth: 240,
          padding: 0,
          lineHeight: 24,
          blockGap: 0,
        }),
      );
      const paragraph = graphicsProvider.createParagraph({
        id: "draft",
        text: "draft",
        width: 120,
        baseStyle: { fontFamilies: ["Test"], fontSize: 16 },
      });
      const disposeParagraph = paragraph.dispose.bind(paragraph);
      vi.spyOn(paragraph, "dispose").mockImplementation(() => {
        disposeParagraph();
        throw failure;
      });
      const candidate = engine.deriveDraft((context) => {
        context.create("draft", "draft@1", () => paragraph);
        return "draft";
      }, disposeValue);
      expect(engine.acquireDraft(candidate)).toBe(true);

      expect(() => engine.releaseDraft()).toThrow(
        "Canvas draft cleanup failed",
      );
      expect(disposeValue).toHaveBeenCalledExactlyOnceWith("draft");
      expect(() => engine.releaseDraft()).not.toThrow();
      expect(disposeValue).toHaveBeenCalledTimes(1);
    } finally {
      engine.dispose();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("preserves a pending draft created during invalidation cleanup", () => {
    const editor = createEditor();
    const { engine, graphicsProvider } = createTestFlowEngine(editor);
    const disposePrevious = vi.fn();
    const disposeNext = vi.fn();
    let next: ReturnType<typeof engine.deriveDraft> | undefined;
    try {
      engine.accept(
        engine.derive({
          editorState: editor.getEditorState(),
          contentWidth: 240,
          padding: 0,
          lineHeight: 24,
          blockGap: 0,
        }),
      );
      const paragraph = graphicsProvider.createParagraph({
        id: "draft",
        text: "draft",
        width: 120,
        baseStyle: { fontFamilies: ["Test"], fontSize: 16 },
      });
      const disposeParagraph = paragraph.dispose.bind(paragraph);
      vi.spyOn(paragraph, "dispose").mockImplementation(() => {
        disposeParagraph();
        next = engine.deriveDraft(() => "next", disposeNext);
      });
      const previous = engine.deriveDraft((context) => {
        context.create("draft", "draft@1", () => paragraph);
        return "previous";
      }, disposePrevious);

      engine.invalidateCandidates();

      expect(disposePrevious).toHaveBeenCalledExactlyOnceWith("previous");
      expect(disposeNext).not.toHaveBeenCalled();
      expect(engine.acquireDraft(previous)).toBe(false);
      expect(next).toBeDefined();
      expect(engine.acquireDraft(next!)).toBe(true);
      engine.releaseDraft();
      expect(disposeNext).toHaveBeenCalledExactlyOnceWith("next");
    } finally {
      engine.dispose();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("releases all pending wrappers when invalidation cleanup fails", () => {
    const editor = createEditor();
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("first")),
            $createParagraphNode().append($createTextNode("second")),
          );
      },
      { discrete: true },
    );
    const { engine, graphicsProvider } = createTestFlowEngine(editor);
    const disposeDraft = vi.fn();
    try {
      const formal = engine.derive({
        editorState: editor.getEditorState(),
        contentWidth: 240,
        padding: 0,
        lineHeight: 24,
        blockGap: 0,
      });
      const paragraph = formal.paragraphCandidate.resources[0]!.artifact;
      const wrapper = getCanvasFlowLayout(formal.source.flows[0]!).blocks[0]!
        .paragraph!;
      const remainingWrapper = getCanvasFlowLayout(formal.source.flows[0]!)
        .blocks[1]!.paragraph!;
      const disposeParagraph = paragraph.dispose.bind(paragraph);
      vi.spyOn(paragraph, "dispose").mockImplementation(() => {
        disposeParagraph();
        throw new Error("native cleanup failed");
      });
      const disposeWrapper = wrapper.dispose.bind(wrapper);
      vi.spyOn(wrapper, "dispose").mockImplementation(() => {
        disposeWrapper();
        throw new Error("wrapper cleanup failed");
      });
      const draft = engine.deriveDraft(() => "draft", disposeDraft);

      expect(() => engine.invalidateCandidates()).toThrow(
        "Canvas candidate cleanup failed",
      );

      expect(paragraph.disposed).toBe(true);
      expect(wrapper.disposed).toBe(true);
      expect(remainingWrapper.disposed).toBe(true);
      expect(disposeDraft).toHaveBeenCalledExactlyOnceWith("draft");
      expect(engine.accept(formal)).toBe(false);
      expect(engine.acquireDraft(draft)).toBe(false);
      expect(() => engine.invalidateCandidates()).not.toThrow();
    } finally {
      engine.dispose();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("preserves a formal candidate derived during invalidation cleanup", () => {
    const editor = createEditor();
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("body")));
      },
      { discrete: true },
    );
    const { engine, graphicsProvider } = createTestFlowEngine(editor);
    const input = {
      editorState: editor.getEditorState(),
      contentWidth: 240,
      padding: 0,
      lineHeight: 24,
      blockGap: 0,
    };
    let next: ReturnType<typeof engine.derive> | undefined;
    try {
      const previous = engine.derive(input);
      const paragraph = previous.paragraphCandidate.resources[0]!.artifact;
      const previousWrapper = getCanvasFlowLayout(previous.source.flows[0]!)
        .blocks[0]!.paragraph!;
      const disposeParagraph = paragraph.dispose.bind(paragraph);
      vi.spyOn(paragraph, "dispose").mockImplementation(() => {
        disposeParagraph();
        next = engine.derive(input);
      });

      engine.invalidateCandidates();

      expect(previousWrapper.disposed).toBe(true);
      expect(engine.accept(previous)).toBe(false);
      expect(next).toBeDefined();
      const nextWrapper = getCanvasFlowLayout(next!.source.flows[0]!).blocks[0]!
        .paragraph!;
      expect(nextWrapper.disposed).toBe(false);
      expect(engine.accept(next!)).toBe(true);
    } finally {
      engine.dispose();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("keeps accepted native resources and wrappers together when old native cleanup invalidates candidates", () => {
    const editor = createEditor();
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("previous")));
      },
      { discrete: true },
    );
    const { engine, graphicsProvider, input } = createTestFlowEngine(editor);
    try {
      const previous = engine.derive(input);
      expect(engine.accept(previous)).toBe(true);
      const previousArtifact =
        previous.paragraphCandidate.resources[0]!.artifact;
      const previousWrapper = getCanvasFlowLayout(previous.source.flows[0]!)
        .blocks[0]!.paragraph!;
      const disposePrevious = previousArtifact.dispose.bind(previousArtifact);
      vi.spyOn(previousArtifact, "dispose").mockImplementation(() => {
        disposePrevious();
        engine.invalidateCandidates();
      });
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("next")));
        },
        { discrete: true },
      );
      const next = engine.derive({
        ...input,
        editorState: editor.getEditorState(),
      });
      const nextArtifact = next.paragraphCandidate.resources[0]!.artifact;
      const nextWrapper = getCanvasFlowLayout(next.source.flows[0]!).blocks[0]!
        .paragraph!;

      expect(engine.accept(next)).toBe(true);

      expect(previousArtifact.disposed).toBe(true);
      expect(previousWrapper.disposed).toBe(true);
      expect(nextArtifact.disposed).toBe(false);
      expect(nextWrapper.disposed).toBe(false);
      const reused = engine.derive({
        ...input,
        editorState: editor.getEditorState(),
        dirtyNodeKeys: new Set(),
      });
      expect(
        getCanvasFlowLayout(reused.source.flows[0]!).blocks[0]!.paragraph,
      ).toBe(nextWrapper);
      expect(engine.accept(reused)).toBe(true);
    } finally {
      engine.dispose();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("keeps a presented draft intact when old native cleanup invalidates candidates", () => {
    const editor = createEditor();
    const { engine, graphicsProvider, input } = createTestFlowEngine(editor);
    const disposePrevious = vi.fn();
    const disposeNext = vi.fn();
    try {
      engine.accept(engine.derive(input));
      const previous = createTestDraft(
        engine,
        graphicsProvider,
        "previous",
        disposePrevious,
      );
      expect(engine.acquireDraft(previous)).toBe(true);
      const disposeArtifact = previous.value.dispose.bind(previous.value);
      vi.spyOn(previous.value, "dispose").mockImplementation(() => {
        disposeArtifact();
        engine.invalidateCandidates();
      });
      const next = createTestDraft(
        engine,
        graphicsProvider,
        "next",
        disposeNext,
      );

      expect(engine.acquireDraft(next)).toBe(true);

      expect(previous.value.disposed).toBe(true);
      expect(disposePrevious).toHaveBeenCalledExactlyOnceWith(previous.value);
      expect(next.value.disposed).toBe(false);
      expect(disposeNext).not.toHaveBeenCalled();
      engine.releaseDraft();
      expect(next.value.disposed).toBe(true);
      expect(disposeNext).toHaveBeenCalledExactlyOnceWith(next.value);
    } finally {
      engine.dispose();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("restores the previous draft when a draft's formal baseline has not been accepted", () => {
    const editor = createEditor();
    const { engine, graphicsProvider, input } = createTestFlowEngine(editor);
    const disposePrevious = vi.fn();
    const disposeRejected = vi.fn();
    try {
      engine.accept(engine.derive(input));
      const previous = createTestDraft(
        engine,
        graphicsProvider,
        "previous",
        disposePrevious,
      );
      expect(engine.acquireDraft(previous)).toBe(true);
      engine.derive(input);
      const rejected = createTestDraft(
        engine,
        graphicsProvider,
        "rejected",
        disposeRejected,
      );

      expect(engine.acquireDraft(rejected)).toBe(false);

      expect(previous.value.disposed).toBe(false);
      expect(disposePrevious).not.toHaveBeenCalled();
      expect(rejected.value.disposed).toBe(true);
      expect(disposeRejected).toHaveBeenCalledExactlyOnceWith(rejected.value);
      engine.releaseDraft();
      expect(previous.value.disposed).toBe(true);
      expect(disposePrevious).toHaveBeenCalledExactlyOnceWith(previous.value);
    } finally {
      engine.dispose();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("releases the installed draft lease and both values when old native cleanup throws", () => {
    const editor = createEditor();
    const { engine, graphicsProvider, input } = createTestFlowEngine(editor);
    const disposePrevious = vi.fn();
    const disposeNext = vi.fn();
    const failure = new Error("old native cleanup failed");
    try {
      engine.accept(engine.derive(input));
      const previous = createTestDraft(
        engine,
        graphicsProvider,
        "previous",
        disposePrevious,
      );
      expect(engine.acquireDraft(previous)).toBe(true);
      const disposeArtifact = previous.value.dispose.bind(previous.value);
      vi.spyOn(previous.value, "dispose").mockImplementation(() => {
        disposeArtifact();
        throw failure;
      });
      const next = createTestDraft(
        engine,
        graphicsProvider,
        "next",
        disposeNext,
      );

      expect(() => engine.acquireDraft(next)).toThrow(AggregateError);

      expect(previous.value.disposed).toBe(true);
      expect(disposePrevious).toHaveBeenCalledExactlyOnceWith(previous.value);
      expect(next.value.disposed).toBe(true);
      expect(disposeNext).toHaveBeenCalledExactlyOnceWith(next.value);
      expect(() => engine.releaseDraft()).not.toThrow();
      expect(disposePrevious).toHaveBeenCalledTimes(1);
      expect(disposeNext).toHaveBeenCalledTimes(1);
    } finally {
      engine.dispose();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("preserves a newer draft acquired during old native cleanup", () => {
    const editor = createEditor();
    const { engine, graphicsProvider, input } = createTestFlowEngine(editor);
    const disposePrevious = vi.fn();
    const disposeSuperseded = vi.fn();
    const disposeReplacement = vi.fn();
    let replacement: ReturnType<typeof createTestDraft> | undefined;
    try {
      engine.accept(engine.derive(input));
      const previous = createTestDraft(
        engine,
        graphicsProvider,
        "previous",
        disposePrevious,
      );
      expect(engine.acquireDraft(previous)).toBe(true);
      const disposeArtifact = previous.value.dispose.bind(previous.value);
      vi.spyOn(previous.value, "dispose").mockImplementation(() => {
        disposeArtifact();
        replacement = createTestDraft(
          engine,
          graphicsProvider,
          "replacement",
          disposeReplacement,
        );
        expect(engine.acquireDraft(replacement)).toBe(true);
      });
      const superseded = createTestDraft(
        engine,
        graphicsProvider,
        "superseded",
        disposeSuperseded,
      );

      expect(engine.acquireDraft(superseded)).toBe(false);

      expect(disposePrevious).toHaveBeenCalledExactlyOnceWith(previous.value);
      expect(superseded.value.disposed).toBe(true);
      expect(disposeSuperseded).toHaveBeenCalledExactlyOnceWith(
        superseded.value,
      );
      expect(replacement?.value.disposed).toBe(false);
      expect(disposeReplacement).not.toHaveBeenCalled();
      engine.releaseDraft();
      expect(replacement?.value.disposed).toBe(true);
      expect(disposeReplacement).toHaveBeenCalledExactlyOnceWith(
        replacement!.value,
      );
    } finally {
      engine.dispose();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("reuses the exact flow layout for a selection-only EditorState", () => {
    let measured = 0;
    const editor = createEditor();
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("alpha")),
            $createParagraphNode().append($createTextNode("bravo")),
            $createParagraphNode().append($createTextNode("charlie")),
          );
      },
      { discrete: true },
    );
    const { engine, graphicsProvider } = createTestFlowEngine(
      editor,
      (text) => {
        measured += 1;
        return text.length * 8;
      },
    );
    const input = {
      contentWidth: 240,
      padding: 16,
      lineHeight: 24,
      blockGap: 8.4,
    } as const;
    try {
      const first = engine.derive({
        ...input,
        editorState: editor.getEditorState(),
        forceFull: true,
      });
      const firstFlow = first.source.flows[0]!;
      const firstLayout = getCanvasFlowLayout(firstFlow);
      expect(firstLayout.coordinateSpace).toBe("flow-local");
      expect(firstFlow.metrics).toEqual({
        inlineSize: firstLayout.width,
        blockSize: firstLayout.height,
        lineHeight: firstLayout.lineHeight,
      });
      expect(Object.isFrozen(firstFlow.metrics)).toBe(true);
      expect("visualExtents" in firstFlow).toBe(false);
      expect(getCanvasFlowVisualExtents(firstFlow).bounds).toEqual(
        canvasFlowPaintBounds(firstLayout),
      );
      expect(firstFlow.source.units).toHaveLength(3);
      expect([...firstFlow.dependencies.objectKeys]).toEqual(
        firstLayout.blocks.map((block) => block.key),
      );
      expect(firstFlow.dependencies.sourceNodeKeys).toContain(
        firstFlow.source.rootKey,
      );
      expect(
        (
          firstFlow.dependencies.sourceNodeKeys as unknown as {
            add?: unknown;
          }
        ).add,
      ).toBeUndefined();
      expect(
        (
          firstFlow.dependencies.unitKeyByObjectKey as unknown as {
            set?: unknown;
          }
        ).set,
      ).toBeUndefined();
      for (const unit of firstFlow.source.units) {
        for (const objectKey of unit.objectKeys) {
          expect(firstFlow.dependencies.unitKeyByObjectKey.get(objectKey)).toBe(
            unit.key,
          );
        }
      }
      engine.accept(first);
      measured = 0;

      editor.update(
        () => {
          $getRoot().getChildAtIndex(1)?.selectStart();
        },
        { discrete: true },
      );
      const next = engine.derive({
        ...input,
        editorState: editor.getEditorState(),
        dirtyNodeKeys: new Set(),
      });

      expect(getCanvasFlowLayout(next.source.flows[0]!)).toBe(firstLayout);
      expect(next.projectedUnitCount).toBe(0);
      expect(measured).toBe(0);
    } finally {
      engine.reset();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("keeps dirty-unit projection and measurement bounded as the document grows", () => {
    let measured = 0;
    let middleTextKey = "";
    const editor = createEditor();
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        for (let index = 0; index < 300; index += 1) {
          const text = $createTextNode(`document paragraph ${index}`);
          if (index === 150) {
            middleTextKey = text.getKey();
          }
          root.append($createParagraphNode().append(text));
        }
      },
      { discrete: true },
    );
    const { engine, graphicsProvider } = createTestFlowEngine(
      editor,
      (text) => {
        measured += 1;
        return text.length * 8;
      },
    );
    const input = {
      contentWidth: 480,
      padding: 16,
      lineHeight: 24,
      blockGap: 8.4,
    } as const;
    try {
      const first = engine.derive({
        ...input,
        editorState: editor.getEditorState(),
        forceFull: true,
      });
      engine.accept(first);
      measured = 0;

      editor.update(
        () => {
          const text = $getNodeByKey(middleTextKey);
          if (!$isTextNode(text)) {
            throw new Error("expected middle text node");
          }
          text.setTextContent("document paragraph 150 updated");
        },
        { discrete: true },
      );
      const dirtyNodeKeys = new IterationCountingSet([middleTextKey]);
      const next = engine.derive({
        ...input,
        editorState: editor.getEditorState(),
        dirtyNodeKeys,
      });
      const firstLayout = getCanvasFlowLayout(first.source.flows[0]!);
      const nextLayout = getCanvasFlowLayout(next.source.flows[0]!);

      expect(next.projectedUnitCount).toBe(1);
      expect(dirtyNodeKeys.iterations).toBe(1);
      expect(measured).toBeLessThan(100);
      expect(nextLayout.blocks).toHaveLength(300);
      expect(nextLayout.blocks[0]).toBe(firstLayout.blocks[0]);
      expect(nextLayout.blocks[299]).toBe(firstLayout.blocks[299]);
    } finally {
      engine.reset();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("invalidates both previous and live units when a dirty node moves", () => {
    let movedTextKey = "";
    let destinationKey = "";
    const editor = createEditor();
    editor.update(
      () => {
        const movedText = $createTextNode("moved").toggleFormat("bold");
        const destination = $createParagraphNode().append(
          $createTextNode("destination"),
        );
        movedTextKey = movedText.getKey();
        destinationKey = destination.getKey();
        $getRoot()
          .clear()
          .append($createParagraphNode().append(movedText), destination);
      },
      { discrete: true },
    );
    const { engine, graphicsProvider } = createTestFlowEngine(editor);
    const input = {
      contentWidth: 240,
      padding: 16,
      lineHeight: 24,
      blockGap: 8.4,
    } as const;
    try {
      const first = engine.derive({
        ...input,
        editorState: editor.getEditorState(),
        forceFull: true,
      });
      engine.accept(first);

      editor.update(
        () => {
          const movedText = $getNodeByKey(movedTextKey);
          const destination = $getNodeByKey(destinationKey);
          if (!$isTextNode(movedText) || !$isElementNode(destination)) {
            throw new Error("expected movable text and destination paragraph");
          }
          destination.append(movedText);
        },
        { discrete: true },
      );
      const next = engine.derive({
        ...input,
        editorState: editor.getEditorState(),
        dirtyNodeKeys: new Set([movedTextKey]),
      });

      expect(next.projectedUnitCount).toBe(2);
    } finally {
      engine.reset();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("separates intrinsic changes from unchanged suffix blocks that only move", () => {
    const editor = createEditor();
    let firstTextKey = "";
    let firstBlockKey = "";
    let secondBlockKey = "";
    editor.update(
      () => {
        const firstText = $createTextNode("short");
        const first = $createParagraphNode().append(firstText);
        const second = $createParagraphNode().append(
          $createTextNode("unchanged suffix"),
        );
        firstTextKey = firstText.getKey();
        firstBlockKey = first.getKey();
        secondBlockKey = second.getKey();
        $getRoot().clear().append(first, second);
      },
      { discrete: true },
    );
    const { engine, graphicsProvider } = createTestFlowEngine(editor);
    try {
      const first = engine.derive({
        editorState: editor.getEditorState(),
        contentWidth: 80,
        padding: 0,
        lineHeight: 20,
        blockGap: 7,
        forceFull: true,
      });
      engine.accept(first);

      editor.update(
        () => {
          const text = $getNodeByKey(firstTextKey);
          if (!$isTextNode(text)) {
            throw new Error("expected first text node");
          }
          text.setTextContent(
            "this first block now wraps across several lines",
          );
        },
        { discrete: true },
      );
      const next = engine.derive({
        editorState: editor.getEditorState(),
        contentWidth: 80,
        padding: 0,
        lineHeight: 20,
        blockGap: 7,
        dirtyNodeKeys: new Set([firstTextKey]),
      });

      expect(next.intrinsicChangedBlockKeys).toContain(firstBlockKey);
      expect(next.intrinsicChangedBlockKeys).not.toContain(secondBlockKey);
      expect(next.changedBlockKeys).toContain(firstBlockKey);
      expect(next.changedBlockKeys).toContain(secondBlockKey);
    } finally {
      engine.reset();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("invalidates retained flow geometry when the host block gap changes", () => {
    const editor = createEditor();
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("first")),
            $createParagraphNode().append($createTextNode("second")),
          );
      },
      { discrete: true },
    );
    const { engine, graphicsProvider } = createTestFlowEngine(editor);
    const input = {
      editorState: editor.getEditorState(),
      contentWidth: 240,
      padding: 0,
      lineHeight: 24,
    } as const;
    try {
      const first = engine.derive({
        ...input,
        blockGap: 7,
        forceFull: true,
      });
      expect(engine.accept(first)).toBe(true);
      const firstLayout = getCanvasFlowLayout(first.source.flows[0]!);

      const next = engine.derive({
        ...input,
        blockGap: 11,
        dirtyNodeKeys: new Set(),
      });
      const nextLayout = getCanvasFlowLayout(next.source.flows[0]!);

      expect(firstLayout.blockGap).toBe(7);
      expect(nextLayout.blockGap).toBe(11);
      expect(nextLayout).not.toBe(firstLayout);
      expect(next.projectedUnitCount).toBe(2);
      expect(nextLayout.blocks[1]!.box.marginBox.y).toBe(
        firstLayout.blocks[1]!.box.marginBox.y + 4,
      );
    } finally {
      engine.reset();
      graphicsProvider.dispose();
      editor.dispose();
    }
  });
});
