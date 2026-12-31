import { $createHeadingNode } from "@lexical/rich-text";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $isTextNode,
} from "lexical";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createCanvasKitGraphicsProvider } from "@soeditor/canvaskit";
import type {
  CanvasGraphicsProvider,
  ParagraphArtifact,
  ParagraphArtifactBuildContext,
  ParagraphInput,
  RasterCanvas,
  TextStyleSpec,
} from "@soeditor/render-kernel";
import { applyCompositionDraft } from "../runtime/layout/draft-layout.js";
import {
  createTestEditor,
  layoutEditorStateWithGraphicsForTest,
} from "../testing.js";
import {
  TEST_CJK_FONT_FAMILY,
  TEST_FONT_FAMILY,
  loadDeterministicMixedTextFonts,
  resolveCanvasKitWasmPath,
} from "@soeditor/canvaskit/testing";

const BASE_FONT_SIZE = 16;
const HEIGHT_MULTIPLIER = 1.65;
const BASE_LINE_HEIGHT = BASE_FONT_SIZE * HEIGHT_MULTIPLIER;
const H2_FONT_SIZE = BASE_FONT_SIZE * 1.5;
const UNIFORM_FONT_SIZE = 18;

const BASE_STYLE: TextStyleSpec = Object.freeze({
  fontFamilies: Object.freeze([TEST_FONT_FAMILY, TEST_CJK_FONT_FAMILY]),
  fontSize: BASE_FONT_SIZE,
  fontWeight: 400,
  heightMultiplier: HEIGHT_MULTIPLIER,
  halfLeading: true,
  color: Object.freeze({ red: 0.05, green: 0.1, blue: 0.2, alpha: 1 }),
});

describe("real CanvasKit resolved paragraph typography", () => {
  let backingProvider: CanvasGraphicsProvider;
  let provider: CanvasGraphicsProvider;
  const paragraphInputs: ParagraphInput[] = [];

  beforeAll(async () => {
    backingProvider = await createCanvasKitGraphicsProvider({
      locateFile: () => resolveCanvasKitWasmPath(),
      fonts: await loadDeterministicMixedTextFonts(),
    });
    provider = Object.freeze({
      get fontRevision(): number {
        return backingProvider.fontRevision;
      },
      get disposed(): boolean {
        return backingProvider.disposed;
      },
      createParagraph(input: ParagraphInput): ParagraphArtifact {
        paragraphInputs.push(input);
        return backingProvider.createParagraph(input);
      },
      createRasterSurface(canvas: RasterCanvas, width: number, height: number) {
        return backingProvider.createRasterSurface(canvas, width, height);
      },
      dispose(): void {
        backingProvider.dispose();
      },
      [Symbol.dispose](): void {
        backingProvider.dispose();
      },
    }) satisfies CanvasGraphicsProvider;
  });

  beforeEach(() => {
    paragraphInputs.length = 0;
  });

  afterAll(() => {
    provider.dispose();
  });

  it("uses the H2 primary-font strut so implicit CJK fallback cannot move its line", () => {
    const editor = createTestEditor();
    let textKey = "";
    try {
      editor.update(
        () => {
          const text = $createTextNode("English 123");
          textKey = text.getKey();
          $getRoot().clear().append($createHeadingNode("h2").append(text));
        },
        { discrete: true },
      );

      const latin = layoutEditorStateWithGraphicsForTest(editor, {
        graphicsProvider: provider,
        textStyle: BASE_STYLE,
        width: 500,
        lineHeight: BASE_LINE_HEIGHT,
        blockGap: 0,
      });
      const latinParagraph = latin.layout.blocks[0]!.paragraph!;
      const latinInput = paragraphInputs.at(-1)!;
      expect(latinInput.baseStyle).toMatchObject({
        fontSize: H2_FONT_SIZE,
        fontWeight: 700,
        heightMultiplier: HEIGHT_MULTIPLIER,
        halfLeading: true,
      });
      expect(latinInput.lineMetricStyle).toMatchObject({
        fontFamily: TEST_FONT_FAMILY,
        fontSize: H2_FONT_SIZE,
        fontWeight: 700,
        heightMultiplier: HEIGHT_MULTIPLIER,
        halfLeading: true,
      });
      const latinNativeHeight = latinParagraph.height;
      const latinBaseline = latinParagraph.lines[0]!.baseline;
      const latinFlowHeight = latinParagraph.flowHeight;
      const latinBlockHeight = latin.layout.blocks[0]!.box.marginBox.height;
      latin.dispose();

      editor.update(
        () => {
          const text = $getNodeByKey(textKey);
          if (!$isTextNode(text)) {
            throw new Error("H2 text node disappeared before CJK relayout");
          }
          text.setTextContent("English 中文 123");
        },
        { discrete: true },
      );

      const mixed = layoutEditorStateWithGraphicsForTest(editor, {
        graphicsProvider: provider,
        textStyle: BASE_STYLE,
        width: 500,
        lineHeight: BASE_LINE_HEIGHT,
        blockGap: 0,
      });
      try {
        const mixedParagraph = mixed.layout.blocks[0]!.paragraph!;
        expect(mixedParagraph.lines).toHaveLength(1);
        expect(mixedParagraph.height).toBeCloseTo(latinNativeHeight, 6);
        expect(mixedParagraph.lines[0]!.baseline).toBeCloseTo(latinBaseline, 6);
        expect(mixedParagraph.flowHeight).toBeCloseTo(latinFlowHeight, 6);
        expect(mixed.layout.blocks[0]!.box.marginBox.height).toBeCloseTo(
          latinBlockHeight,
          6,
        );
      } finally {
        mixed.dispose();
      }
    } finally {
      editor.dispose();
    }
  });

  it("accepts one uniform whole-paragraph font size but rejects partial mixed metrics", () => {
    const editor = createTestEditor();
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createTextNode("English 中文 123").setStyle(
                  `font-size: ${UNIFORM_FONT_SIZE}px`,
                ),
              ),
            );
        },
        { discrete: true },
      );
      const uniform = layoutEditorStateWithGraphicsForTest(editor, {
        graphicsProvider: provider,
        textStyle: BASE_STYLE,
        width: 500,
        lineHeight: BASE_LINE_HEIGHT,
        blockGap: 0,
      });
      try {
        const paragraph = uniform.layout.blocks[0]!.paragraph!;
        expect(paragraph.lines).toHaveLength(1);
        expect(paragraphInputs.at(-1)?.lineMetricStyle).toMatchObject({
          fontSize: UNIFORM_FONT_SIZE,
          heightMultiplier: HEIGHT_MULTIPLIER,
        });
      } finally {
        uniform.dispose();
      }

      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createTextNode("large ").setStyle(
                  `font-size: ${UNIFORM_FONT_SIZE}px`,
                ),
                $createTextNode("normal 中文"),
              ),
            );
        },
        { discrete: true },
      );
      const mixedMetrics = layoutEditorStateWithGraphicsForTest(editor, {
        graphicsProvider: provider,
        textStyle: BASE_STYLE,
        width: 500,
        lineHeight: BASE_LINE_HEIGHT,
        blockGap: 0,
      });
      try {
        expect(mixedMetrics.layout.blocks[0]!.paragraph?.lines).toHaveLength(1);
        expect(paragraphInputs.at(-1)?.lineMetricStyle).toBeUndefined();
      } finally {
        mixedMetrics.dispose();
      }
    } finally {
      editor.dispose();
    }
  });

  it("reuses resolved H2 typography and baseline for a CJK IME draft", () => {
    const editor = createTestEditor();
    let blockKey = "";
    const draftArtifacts = new Set<ParagraphArtifact>();
    let draftParagraph: ReturnType<
      typeof layoutEditorStateWithGraphicsForTest
    >["layout"]["blocks"][number]["paragraph"];
    try {
      editor.update(
        () => {
          const heading = $createHeadingNode("h2").append(
            $createTextNode("English 123"),
          );
          blockKey = heading.getKey();
          $getRoot().clear().append(heading);
        },
        { discrete: true },
      );
      const formal = layoutEditorStateWithGraphicsForTest(editor, {
        graphicsProvider: provider,
        textStyle: BASE_STYLE,
        width: 500,
        lineHeight: BASE_LINE_HEIGHT,
        blockGap: 0,
      });
      try {
        const formalHeight = formal.layout.blocks[0]!.paragraph!.height;
        const formalBaseline =
          formal.layout.blocks[0]!.paragraph!.lines[0]!.baseline;
        const paragraphArtifacts: ParagraphArtifactBuildContext = Object.freeze(
          {
            previousAccepted: null,
            reuse(): null {
              return null;
            },
            create(
              _key: string,
              _fingerprint: string,
              factory: () => ParagraphArtifact,
            ): ParagraphArtifact {
              const artifact = factory();
              draftArtifacts.add(artifact);
              return artifact;
            },
          },
        );
        const draft = applyCompositionDraft(
          formal.layout,
          {
            blockKey,
            startOffset: 8,
            endOffset: 8,
            preedit: "中文",
          },
          { graphicsProvider: provider, paragraphArtifacts },
        );
        const block = draft.blocks.find(
          (candidate) => candidate.key === blockKey,
        )!;
        draftParagraph = block.paragraph;
        const draftInput = paragraphInputs.at(-1)!;

        expect(draftInput.baseStyle).toMatchObject({
          fontSize: H2_FONT_SIZE,
          fontWeight: 700,
          heightMultiplier: HEIGHT_MULTIPLIER,
          halfLeading: true,
        });
        expect(draftInput.lineMetricStyle).toMatchObject({
          fontFamily: TEST_FONT_FAMILY,
          fontSize: H2_FONT_SIZE,
          fontWeight: 700,
          heightMultiplier: HEIGHT_MULTIPLIER,
          halfLeading: true,
        });
        expect(block.paragraph?.height).toBeCloseTo(formalHeight, 6);
        expect(block.paragraph?.lines[0]!.baseline).toBeCloseTo(
          formalBaseline,
          6,
        );
      } finally {
        draftParagraph?.dispose();
        draftArtifacts.forEach((artifact) => artifact.dispose());
        formal.dispose();
      }
    } finally {
      editor.dispose();
    }
  });
});
