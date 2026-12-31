import {
  $createHorizontalRuleNode,
  HorizontalRuleExtension,
} from "@lexical/extension";
import { afterEach, describe, expect, it } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  type LexicalEditor,
} from "lexical";

import {
  applyCompositionDraftWithGraphicsForTest,
  createCanvasContextRecorder,
  createCanvasFlowArtifactForTest,
  createDeterministicCanvasGraphicsProvider,
  createTestEditor,
  executeCanvasDisplayListForTest,
  getCanvasAdapterCoverageForTest,
  getCanvasFlowLayoutForTest,
  layoutEditorStateForTest,
  layoutEditorStateWithGraphicsForTest,
  projectEditorStateForTest,
} from "../index.js";

describe("@soeditor/testing", () => {
  const editors: Array<LexicalEditor & { dispose(): void }> = [];

  afterEach(() => {
    while (editors.length > 0) {
      editors.pop()?.dispose();
    }
  });

  it("accepts exact deterministic paragraph measurements", () => {
    const editor = keep(createTestEditor());
    seedParagraph(editor, "abc");
    const layout = layoutEditorStateForTest(editor, {
      measureText: (text) => text.length * 5,
      width: 200,
    });
    const flow = createCanvasFlowArtifactForTest({
      id: "testing-flow",
      layout,
    });

    expect(layout.blocks[0]?.lines[0]?.width).toBe(15);
    expect(getCanvasFlowLayoutForTest(flow)).toBe(layout);
    expect(flow.metrics).toEqual({
      inlineSize: layout.width,
      blockSize: layout.height,
      lineHeight: layout.lineHeight,
    });
    expect(() =>
      layoutEditorStateForTest(editor, {
        measureText: () => Number.NaN,
      }),
    ).toThrow(/non-negative finite/i);
  });

  it("records actual Core paint operations as immutable snapshots", () => {
    const editor = keep(createTestEditor());
    seedParagraph(editor, "paint");
    const layout = layoutEditorStateForTest(editor, {
      measureText: (text) => text.length * 10,
      width: 200,
    });
    const recorder = createCanvasContextRecorder();
    const canvas = document.createElement("canvas");

    executeCanvasDisplayListForTest(recorder.context, canvas, {
      layout,
      cssWidth: 200,
      cssHeight: 100,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
    });

    const snapshot = recorder.records;
    expect(snapshot.some((record) => record.kind === "setTransform")).toBe(
      true,
    );
    expect(snapshot.some((record) => record.kind === "fillRect")).toBe(true);

    recorder.reset();
    expect(recorder.records).toEqual([]);
    expect(snapshot.length).toBeGreaterThan(0);
  });

  it("records the path and paint subset used by vector adopters", () => {
    const recorder = createCanvasContextRecorder();
    const { context } = recorder;
    const gradient = context.createLinearGradient?.(0, 0, 16, 16);
    gradient?.addColorStop(0, "#0f172a");
    gradient?.addColorStop(1, "#2563eb");

    context.save?.();
    context.strokeStyle = gradient ?? "#2563eb";
    context.lineWidth = 2;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath?.();
    context.moveTo?.(2, 8);
    context.lineTo?.(6, 12);
    context.quadraticCurveTo?.(9, 10, 14, 3);
    context.stroke?.();
    context.restore?.();

    expect(recorder.records.map((record) => record.kind)).toEqual([
      "createLinearGradient",
      "addColorStop",
      "addColorStop",
      "save",
      "beginPath",
      "moveTo",
      "lineTo",
      "quadraticCurveTo",
      "stroke",
      "restore",
    ]);
    expect(
      recorder.records.find((record) => record.kind === "stroke"),
    ).toMatchObject({
      strokeStyle: "gradient:1",
      lineWidth: 2,
      lineCap: "round",
      lineJoin: "round",
    });
  });

  it("projects and lays out a test editor without exposing a registry", () => {
    const editor = keep(createTestEditor());
    seedParagraph(editor, "abcd");

    const projection = projectEditorStateForTest(editor);
    const layout = layoutEditorStateForTest(editor, {
      measureText: (text) => text.length * 20,
      width: 40,
    });

    expect(projection.children[0]?.kind).toBe("block");
    expect(layout.blocks[0]?.lines.map((line) => line.text)).toEqual([
      "ab",
      "cd",
    ]);
  });

  it("leases real-provider paragraph artifacts without owning the provider", () => {
    const editor = keep(createTestEditor());
    seedParagraph(editor, "leased");
    const provider = createDeterministicCanvasGraphicsProvider();
    const result = layoutEditorStateWithGraphicsForTest(editor, {
      graphicsProvider: provider,
      width: 120,
      padding: 5,
      blockGap: 7,
      textStyle: {
        fontFamilies: ["Soeditor Test"],
        fontSize: 16,
        heightMultiplier: 1.65,
      },
    });
    const artifact = result.layout.blocks[0]!.paragraphResource!.artifact;

    expect(result.layout).toMatchObject({
      contentWidth: 120,
      padding: 5,
      lineHeight: 26.4,
      blockGap: 7,
    });
    expect(result.disposed).toBe(false);
    expect(artifact.disposed).toBe(false);
    result[Symbol.dispose]();
    result.dispose();
    expect(result.disposed).toBe(true);
    expect(artifact.disposed).toBe(true);
    expect(provider.disposed).toBe(false);
    provider.dispose();
  });

  it("leases real-provider composition artifacts without owning formal layout or provider", () => {
    const editor = keep(createTestEditor());
    seedParagraph(editor, "formal");
    const provider = createDeterministicCanvasGraphicsProvider();
    const formal = layoutEditorStateWithGraphicsForTest(editor, {
      graphicsProvider: provider,
      width: 120,
      textStyle: {
        fontFamilies: ["Soeditor Test"],
        fontSize: 16,
        heightMultiplier: 1.65,
      },
    });
    const formalParagraph = formal.layout.blocks[0]!.paragraph!;
    const formalArtifact = formal.layout.blocks[0]!.paragraphResource!.artifact;
    const draft = applyCompositionDraftWithGraphicsForTest(
      formal.layout,
      {
        blockKey: formal.layout.blocks[0]!.key,
        startOffset: 6,
        endOffset: 6,
        preedit: "中",
      },
      { graphicsProvider: provider },
    );
    const draftParagraph = draft.layout.blocks[0]!.paragraph!;
    const draftArtifact = draft.layout.blocks[0]!.paragraphResource!.artifact;

    expect(draft.layout.blocks[0]!.text).toBe("formal中");
    expect(draftParagraph).not.toBe(formalParagraph);
    expect(draftArtifact).not.toBe(formalArtifact);
    draft.dispose();
    expect(draft.disposed).toBe(true);
    expect(draftArtifact.disposed).toBe(true);
    expect(formalParagraph.disposed).toBe(false);
    expect(formalArtifact.disposed).toBe(false);
    expect(provider.disposed).toBe(false);
    formal.dispose();
    provider.dispose();
  });

  it("reports document adapter coverage without returning registry state", () => {
    const editor = keep(createTestEditor(HorizontalRuleExtension));
    let horizontalRuleType = "";
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const paragraph = $createParagraphNode();
        paragraph.append($createTextNode("covered"));
        const horizontalRule = $createHorizontalRuleNode();
        horizontalRuleType = horizontalRule.getType();
        root.append(paragraph, horizontalRule);
      },
      { discrete: true },
    );

    const coverage = getCanvasAdapterCoverageForTest(editor);
    expect(coverage.complete).toBe(false);
    expect(coverage.supportedNodeTypes).toEqual(["paragraph", "text"]);
    expect(coverage.unsupportedNodeTypes).toEqual([horizontalRuleType]);
    expect("registry" in coverage).toBe(false);
  });

  function keep<T extends LexicalEditor & { dispose(): void }>(editor: T): T {
    editors.push(editor);
    return editor;
  }
});

function seedParagraph(editor: LexicalEditor, text: string): void {
  editor.update(
    () => {
      const root = $getRoot();
      root.clear();
      const paragraph = $createParagraphNode();
      paragraph.append($createTextNode(text));
      root.append(paragraph);
    },
    { discrete: true },
  );
}
