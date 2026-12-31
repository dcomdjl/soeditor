import { afterEach, describe, expect, it, vi } from "vitest";
import {
  $createNodeSelection,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
} from "lexical";

import {
  createCanvasFlowArtifact,
  getCanvasFlowLayout,
  stackBlocks,
  createCanvasSceneModel,
  preferredVisualPlacementForSceneSourcePoint,
} from "@soeditor/render-kernel";
import type {
  CanvasFlowArtifact,
  CanvasSceneModel,
} from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { resolveAcceptedTextInsertionAnchor } from "./text-input-geometry.js";
import { resolveTransientRangePresentationCaret } from "./presentation-caret.js";
import {
  createCanvasTestEditor,
  createCanvasFlowArtifactForTest,
  layoutEditorStateForTest,
} from "../../testing.js";
import { createStoryFrames } from "./presentation-frame.js";
import {
  deriveCanvasAcceptedInputPresentation,
  finalizeCanvasInputPresentation,
} from "../input/derive-input-presentation.js";
import { attachCanvasImeDebug } from "../interaction/ime-debug.js";

const BLOCK_KEY = "block";
const FLOW_ID = "flow";
const debugGlobal = globalThis as typeof globalThis & {
  __SOEDITOR_CANVAS_IME_DEBUG__?: boolean;
};

afterEach(() => {
  delete debugGlobal.__SOEDITOR_CANVAS_IME_DEBUG__;
  vi.restoreAllMocks();
});

describe("Canvas text-input placement geometry", () => {
  it("keeps the canonical parent ElementPoint while locating its adjacent text source", () => {
    const { editor, presentation, blockKey } = createRangePresentation(10, 10);
    try {
      editor.update(
        () => {
          const selection = $createRangeSelection();
          selection.anchor.set(blockKey, 1, "element");
          selection.focus.set(blockKey, 1, "element");
          $setSelection(selection);
        },
        { discrete: true },
      );
      const editorState = editor.getEditorState();
      const current = {
        ...presentation,
        editorState,
        framesByStoryId: createStoryFrames({
          formal: presentation.formal,
          presented: presentation.presented,
          editorState,
          geometryRevision: presentation.geometryRevision,
          adapterRevision: 0,
          geometry: presentation.geometry,
          nextSequence: () => 2,
        }),
      };
      expect(
        resolveAcceptedTextInsertionAnchor(current, null, null, null),
      ).toMatchObject({
        blockKey,
        offset: 10,
        lexicalPoint: { key: blockKey, type: "element", offset: 1 },
        placementAddress: { targetId: "page-2" },
      });
    } finally {
      editor.dispose();
    }
  });

  it("positions a replacement anchor without capturing composition commit text", () => {
    const { editor, presentation } = createRangePresentation(6, 9);
    const selection = editor.getEditorState().read($getSelection);
    const readText = vi.spyOn(
      Object.getPrototypeOf(selection),
      "getTextContent",
    );
    try {
      expect(
        resolveAcceptedTextInsertionAnchor(presentation, null, null, null),
      ).toMatchObject({
        source: "formal-selection",
        offset: 6,
      });
      expect(readText).not.toHaveBeenCalled();
    } finally {
      readText.mockRestore();
      editor.dispose();
    }
  });

  it.each([false, true])(
    "keeps a reverse range's gesture address independent of its native replacement origin (draft: %s)",
    (composing) => {
      const { editor, presentation, blockKey } = createRangePresentation(8, 3);
      try {
        const gestureAddress = { targetId: "page-2", placementId: "body" };
        const finalized = finalizeCanvasInputPresentation(
          {
            ...presentation,
            selectionAddress: gestureAddress,
            ...(composing
              ? {
                  compositionAuthority: { sessionId: 1, revision: 1 },
                  draft: {
                    blockKey,
                    startOffset: 3,
                    endOffset: 8,
                    preedit: "",
                  },
                }
              : {}),
          },
          {
            host: document.createElement("div"),
            zoom: 1,
            presentationSequence: 1,
            preferredStoryId: null,
            preferredVisualAddress: gestureAddress,
            affinityHint: null,
          },
        );
        expect(finalized.inputPresentation).toMatchObject({
          visibleCaret: false,
          offset: 3,
          placementAddress: { targetId: "page-1" },
        });
        expect(finalized.selectionAddress).toBe(gestureAddress);
      } finally {
        editor.dispose();
      }
    },
  );

  it.each([
    [6, 9],
    [9, 6],
    [5, 8],
    [8, 5],
  ])(
    "anchors formal replacement %i→%i before composition without collapsing it",
    (anchorOffset, focusOffset) => {
      const { editor, presentation, blockKey, textKey } =
        createRangePresentation(anchorOffset, focusOffset);
      try {
        const startOffset = Math.min(anchorOffset, focusOffset);
        const endOffset = Math.max(anchorOffset, focusOffset);
        const editorState = editor.getEditorState();
        const documentBefore = JSON.stringify(editorState.toJSON());
        const host = document.createElement("div");
        const options = {
          host,
          zoom: 1,
          presentationSequence: 1,
          preferredStoryId: null,
          preferredVisualAddress: { targetId: "page-1", placementId: "body" },
          affinityHint: {
            blockKey,
            offset: focusOffset,
            affinity: "upstream" as const,
          },
        };
        const formal = deriveCanvasAcceptedInputPresentation(
          presentation,
          options,
        );
        expect(formal).toMatchObject({
          source: "formal-selection",
          authority: { lane: "formal", compositionRevision: null },
          blockKey,
          offset: startOffset,
          affinity: "downstream",
          lexicalPoint: { key: textKey, type: "text", offset: startOffset },
          placementAddress: { targetId: "page-2" },
          sceneCaretRect: { x: (startOffset - 5) * 10, y: 100, height: 20 },
          visibleCaret: false,
        });
        const draft = deriveCanvasAcceptedInputPresentation(
          {
            ...presentation,
            compositionAuthority: { sessionId: 1, revision: 1 },
            draft: { blockKey, startOffset, endOffset, preedit: "" },
          },
          { ...options, presentationSequence: 2, affinityHint: null },
        );
        expect(draft).toMatchObject({
          source: "composition-draft",
          authority: { lane: "draft", compositionRevision: 1 },
          sceneCaretRect: formal!.sceneCaretRect,
          placementAddress: formal!.placementAddress,
          visibleCaret: false,
        });
        expect(draft!.lexicalPoint).toBeUndefined();
        expect(editor.getEditorState()).toBe(editorState);
        expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(
          documentBefore,
        );
        editorState.read(() => {
          const selection = $getSelection();
          expect($isRangeSelection(selection)).toBe(true);
          if ($isRangeSelection(selection)) {
            expect(selection.isCollapsed()).toBe(false);
            expect(selection.anchor.offset).toBe(anchorOffset);
            expect(selection.focus.offset).toBe(focusOffset);
          }
        });
        expect(presentation.compositionAuthority).toEqual({
          sessionId: 0,
          revision: 0,
        });
      } finally {
        editor.dispose();
      }
    },
  );

  it.each([
    "readonly",
    "unsupported",
    "cross-block",
    "node",
    "unmapped",
  ] as const)(
    "does not create a replacement anchor for %s selection",
    (restriction) => {
      const { editor, presentation } = createRangePresentation(
        6,
        9,
        restriction,
      );
      try {
        expect(
          resolveAcceptedTextInsertionAnchor(presentation, null, null, null),
        ).toBeNull();
      } finally {
        editor.dispose();
      }
    },
  );

  it("keeps a source-free draft and transient caret on their owning continuation despite native overhang", () => {
    const flow = createFlow("abcd", 20);
    const block = getCanvasFlowLayout(flow).blocks[0]!;
    const nativeCaret = block.paragraph!.caretRect.bind(block.paragraph);
    const query = vi
      .spyOn(block.paragraph!, "caretRect")
      .mockImplementation((offset, affinity) => {
        const caret = nativeCaret(offset, affinity);
        return Object.freeze({
          ...caret,
          rect: Object.freeze({ ...caret.rect, y: caret.rect.y - 1 }),
        });
      });
    const scene = createCanvasSceneModel([flow], {
      width: 20,
      height: 120,
      targets: [0, 1].map((index) => ({
        id: `page-${index + 1}`,
        rect: { x: 0, y: index * 100, width: 20, height: 20 },
        placements: [
          {
            id: `body-${index + 1}`,
            fragmentId: `fragment-${index + 1}`,
            flowId: FLOW_ID,
            sourceRect: { x: 0, y: index * 20, width: 20, height: 20 },
            rect: { x: 0, y: 0, width: 20, height: 20 },
          },
        ],
      })),
    });
    const presentation = presentationWithDraft(scene, {
      startOffset: 0,
      preedit: "abc",
    });
    const anchor = resolveAcceptedTextInsertionAnchor(
      presentation,
      null,
      { targetId: "page-1", placementId: "body-1" },
      null,
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(anchor?.authority).toBe(presentation);
    expect(anchor?.lexicalPoint).toBeUndefined();
    expect(anchor).toMatchObject({
      source: "composition-draft",
      offset: 3,
      affinity: "downstream",
      placementAddress: { targetId: "page-2", placementId: "body-2" },
      sceneCaretRect: { y: 99, height: 20 },
    });
    expect(
      resolveTransientRangePresentationCaret(
        presentation,
        { blockKey: BLOCK_KEY, offset: 3 },
        { x: 0, y: 0, width: 20, height: 120 },
      ),
    ).toMatchObject({ y: 99, height: 20 });
  });

  it("moves a draft anchor to the continuation selected by presented geometry", () => {
    const flow = createFlow("abcd", 20);
    const scene = createCanvasSceneModel([flow], {
      width: 20,
      height: 40,
      targets: [0, 1].map((index) => ({
        id: `page-${index + 1}`,
        rect: { x: 0, y: index * 20, width: 20, height: 20 },
        placements: [
          {
            id: `body-${index + 1}`,
            fragmentId: `fragment-${index + 1}`,
            flowId: FLOW_ID,
            sourceRect: { x: 0, y: index * 20, width: 20, height: 20 },
            rect: { x: 0, y: 0, width: 20, height: 20 },
          },
        ],
      })),
    });
    const presentation = presentationWithDraft(scene, {
      startOffset: 0,
      preedit: "abc",
    });

    const anchor = resolveAcceptedTextInsertionAnchor(
      presentation,
      null,
      { targetId: "page-1", placementId: "body-1" },
      null,
    );

    expect(anchor).toMatchObject({
      source: "composition-draft",
      offset: 3,
      placementAddress: {
        targetId: "page-2",
        placementId: "body-2",
      },
      sceneCaretRect: { y: 20 },
    });
  });

  it("keeps a source-free draft in its preferred replica instead of borrowing formal source ownership", () => {
    const flow = createFlow("ab", 20);
    const scene = createCanvasSceneModel([flow], {
      width: 20,
      height: 40,
      targets: [0, 1].map((index) => ({
        id: `page-${index + 1}`,
        rect: { x: 0, y: index * 20, width: 20, height: 20 },
        placements: [
          {
            id: `replica-${index + 1}`,
            fragmentId: `fragment-${index + 1}`,
            flowId: FLOW_ID,
            sourceRect: { x: 0, y: 0, width: 20, height: 20 },
            rect: { x: 0, y: 0, width: 20, height: 20 },
            sourceOwnership: [
              {
                ownerKey: "root",
                sourceRanges: [
                  {
                    key: "text",
                    type: "text" as const,
                    start: index,
                    end: index + 1,
                    sourceStart: index,
                    sourceEnd: index + 1,

                    mapping: "identity" as const,
                  },
                ],
              },
            ],
          },
        ],
      })),
    });
    const presentation = presentationWithDraft(scene, {
      startOffset: 0,
      preedit: "a",
    });

    const draftAnchor = resolveAcceptedTextInsertionAnchor(
      presentation,
      null,
      { targetId: "page-1", placementId: "replica-1" },
      null,
    );
    const formalLogicalOccurrence = preferredVisualPlacementForSceneSourcePoint(
      scene,
      FLOW_ID,
      { x: 10, y: 0 },
      { targetId: "page-1", placementId: "replica-1" },
      { key: "text", type: "text", offset: 1 },
    );

    expect(draftAnchor?.placementAddress).toMatchObject({
      targetId: "page-1",
      placementId: "replica-1",
    });
    expect(formalLogicalOccurrence?.address).toMatchObject({
      targetId: "page-2",
      placementId: "replica-2",
    });
    expect(draftAnchor?.lexicalPoint).toBeUndefined();
  });

  it("logs content-free draft placement decisions", () => {
    debugGlobal.__SOEDITOR_CANVAS_IME_DEBUG__ = true;
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const flow = createFlow("abcd", 20);
    const scene = createCanvasSceneModel([flow], {
      width: 20,
      height: 40,
      targets: [0, 1].map((index) => ({
        id: `page-${index + 1}`,
        rect: { x: 0, y: index * 20, width: 20, height: 20 },
        placements: [
          {
            id: `body-${index + 1}`,
            fragmentId: `fragment-${index + 1}`,
            flowId: FLOW_ID,
            sourceRect: { x: 0, y: index * 20, width: 20, height: 20 },
            rect: { x: 0, y: 0, width: 20, height: 20 },
          },
        ],
      })),
    });
    const presentation = presentationWithDraft(scene, {
      startOffset: 0,
      preedit: "xyz",
    });

    resolveAcceptedTextInsertionAnchor(
      presentation,
      null,
      { targetId: "page-1", placementId: "body-1" },
      null,
      attachCanvasImeDebug(),
    );

    const lines = info.mock.calls.map((call) => String(call[0]));
    expect(lines.join("\n")).not.toContain('"xyz"');
    const resolvedLine = lines.find((line) =>
      line.includes('"event":"input.anchor-resolved"'),
    );
    expect(resolvedLine).toBeDefined();
    expect(
      JSON.parse(resolvedLine!.slice(resolvedLine!.indexOf("{"))),
    ).toMatchObject({
      source: "composition-draft",
      blockKey: BLOCK_KEY,
      offset: 3,
      selectedAddress: {
        targetId: "page-2",
        placementId: "body-2",
      },
    });
  });
});

function createRangePresentation(
  anchorOffset: number,
  focusOffset: number,
  restriction?:
    "readonly" | "unsupported" | "cross-block" | "node" | "unmapped",
) {
  const editor = createCanvasTestEditor();
  let blockKey = "";
  let textKey = "";
  editor.update(
    () => {
      const text = $createTextNode("abcdefghij");
      const paragraph = $createParagraphNode().append(text);
      blockKey = paragraph.getKey();
      textKey = text.getKey();
      $getRoot().clear().append(paragraph);
      text.select(anchorOffset, focusOffset);
      if (restriction === "node") {
        const selection = $createNodeSelection();
        selection.add(blockKey);
        $setSelection(selection);
      } else if (restriction === "cross-block" || restriction === "unmapped") {
        const nextText = $createTextNode("klmnopqrst");
        $getRoot().append($createParagraphNode().append(nextText));
        if (restriction === "unmapped") {
          nextText.select(1, 4);
        } else {
          const selection = $createRangeSelection();
          selection.anchor.set(textKey, 6, "text");
          selection.focus.set(nextText.getKey(), 4, "text");
          $setSelection(selection);
        }
      }
    },
    { discrete: true },
  );
  let layout = layoutEditorStateForTest(editor, {
    width: 50,
    padding: 0,
    lineHeight: 20,
    blockGap: 0,
    measureText: (value) => value.length * 10,
  });
  if (restriction === "unmapped") {
    layout = {
      ...layout,
      ...stackBlocks([layout.blocks[0]!.intrinsic], layout),
    };
  } else if (restriction === "readonly" || restriction === "unsupported") {
    layout = {
      ...layout,
      capabilities: {
        ...layout.capabilities!,
        ...(restriction === "readonly"
          ? { editing: "readonly" as const }
          : { ime: "unsupported" as const }),
      },
    };
  }
  const flow = createCanvasFlowArtifactForTest({
    id: FLOW_ID,
    storyId: "story",
    layout,
  });
  const pageCount = Math.round(layout.height / 20);
  const scene = createCanvasSceneModel([flow], {
    width: 50,
    height: (pageCount - 1) * 100 + 20,
    targets: Array.from({ length: pageCount }, (_, index) => ({
      id: `page-${index + 1}`,
      rect: { x: 0, y: index * 100, width: 50, height: 20 },
      placements: [
        {
          id: "body",
          fragmentId: `fragment-${index + 1}`,
          flowId: FLOW_ID,
          sourceRect: { x: 0, y: index * 20, width: 50, height: 20 },
          rect: { x: 0, y: 0, width: 50, height: 20 },
        },
      ],
    })),
  });
  const editorState = editor.getEditorState();
  const geometry = {
    viewportWidth: 50,
    viewportHeight: 120,
    canvasWidth: 50,
    canvasHeight: scene.plan.height,
    contentWidth: 50,
    zoom: 1,
    dpr: 1,
    padding: 0,
    lineHeight: 20,
  };
  const presentation = {
    editorState,
    compositionAuthority: { sessionId: 0, revision: 0 },
    geometryRevision: 0,
    geometry,
    formal: scene,
    presented: scene,
    framesByStoryId: createStoryFrames({
      formal: scene,
      presented: scene,
      editorState,
      geometryRevision: 0,
      adapterRevision: 0,
      geometry,
      nextSequence: () => 1,
    }),
    draft: null,
  } as unknown as CanvasPresentationFrame;
  return { editor, presentation, blockKey, textKey };
}

function createFlow(text: string, contentWidth: number): CanvasFlowArtifact {
  const options = createDeterministicLayoutOptions({
    contentWidth,
    padding: 0,
    lineHeight: 20,
    blockGap: 0,
    measureText: (value) => value.length * 10,
  });
  const layout = stackBlocks(
    [
      {
        ...createDeterministicUnpositionedBlock({
          key: BLOCK_KEY,
          text,
          options,
        }),
        sourceRanges: [
          {
            key: "text",
            type: "text",
            start: 0,
            end: text.length,
            sourceStart: 0,
            sourceEnd: text.length,
            mapping: "identity",
          },
        ],
      },
    ],
    options,
  );
  return createCanvasFlowArtifact({
    id: FLOW_ID,
    storyId: "story",
    source: Object.freeze({
      rootKey: "root",
      units: Object.freeze([
        Object.freeze({
          key: "unit",
          nodeType: "fixture",
          sourceNodeKeys: Object.freeze(["root", "text"]),
          objectKeys: Object.freeze([BLOCK_KEY]),
        }),
      ]),
    }),
    dependencies: Object.freeze({
      sourceNodeKeys: new Set(["root", "text"]),
      objectKeys: new Set([BLOCK_KEY]),
      unitKeyByObjectKey: new Map([[BLOCK_KEY, "unit"]]),
    }),
    layout,
    visualExtents: Object.freeze({
      bounds: Object.freeze({
        x: 0,
        y: 0,
        width: layout.width,
        height: layout.height,
      }),
    }),
  });
}

function presentationWithDraft(
  scene: CanvasSceneModel,
  draft: {
    readonly startOffset: number;
    readonly preedit: string;
  },
): CanvasPresentationFrame {
  const flow = scene.flowsById.get(FLOW_ID);
  if (flow === undefined || getCanvasFlowLayout(flow).blocks.length === 0) {
    throw new Error("expected a presented flow block");
  }
  return {
    geometryRevision: 0,
    compositionAuthority: Object.freeze({ sessionId: 1, revision: 1 }),
    formal: scene,
    presented: scene,
    draft: Object.freeze({
      blockKey: BLOCK_KEY,
      startOffset: draft.startOffset,
      endOffset: draft.startOffset,
      preedit: draft.preedit,
    }),
  } as unknown as CanvasPresentationFrame;
}
