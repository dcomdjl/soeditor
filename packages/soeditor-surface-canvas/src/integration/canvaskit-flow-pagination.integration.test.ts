import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $isTextNode,
} from "lexical";
import { describe, expect, it } from "vitest";

import { createCanvasKitGraphicsProvider } from "@soeditor/canvaskit";
import {
  fragmentCanvasLinearFlow,
  hitTestLayout,
} from "@soeditor/render-kernel";
import { createCanvasDocumentFlowEngine } from "../runtime/presentation/flow-layout-engine.js";
import { sealCanvasSurfaceRegistry } from "../extension/canvas-surface-extension.js";
import {
  createTestEditor,
  createCanvasFlowArtifactForTest,
  getCanvasFlowLayoutForTest,
  layoutEditorStateWithGraphicsForTest,
} from "../testing.js";
import {
  TEST_CJK_FONT_FAMILY,
  TEST_FONT_FAMILY,
  TEST_FONT_ID,
  loadDeterministicTestFont,
  loadDeterministicMixedTextFonts,
  resolveCanvasKitWasmPath,
} from "@soeditor/canvaskit/testing";

describe("real CanvasKit flow pagination integration", () => {
  it("paginates character-wrapped text using unchanged source offsets", async () => {
    const provider = await createCanvasKitGraphicsProvider({
      locateFile: () => resolveCanvasKitWasmPath(),
      fonts: [
        {
          id: TEST_FONT_ID,
          family: TEST_FONT_FAMILY,
          bytes: await loadDeterministicTestFont(),
          style: { weight: 400 },
        },
      ],
    });
    const editor = createTestEditor();
    const text = "AAAAA 12345678 BBBBB 12345678";
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode(text)));
        },
        { discrete: true },
      );
      const document = editor.getEditorState().toJSON();
      const firstLineEnds: number[] = [];
      for (const wordBreak of ["normal", "break-all"] as const) {
        const lease = layoutEditorStateWithGraphicsForTest(editor, {
          graphicsProvider: provider,
          width: 115,
          padding: 0,
          blockGap: 0,
          textStyle: {
            fontFamilies: [TEST_FONT_FAMILY],
            fontSize: 16,
            heightMultiplier: 1.5,
            halfLeading: true,
            wordBreak,
          },
        });
        try {
          const block = lease.layout.blocks[0]!;
          const paragraph = block.paragraph!;
          expect(paragraph.sourceText).toBe(text);
          firstLineEnds.push(paragraph.lines[0]!.sourceEnd);
          expect(paragraph.lines.at(-1)!.sourceEnd).toBe(text.length);
          for (let index = 1; index < paragraph.lines.length; index++)
            expect(paragraph.lines[index]!.sourceStart).toBe(
              paragraph.lines[index - 1]!.sourceEndIncludingNewline,
            );
          const pagination = fragmentCanvasLinearFlow({
            flow: createCanvasFlowArtifactForTest({
              id: `wrapped-${wordBreak}`,
              layout: lease.layout,
            }),
            fragmentainerAt(index) {
              return {
                id: `page-${index}`,
                rect: { x: 0, y: 0, width: 115, height: 24 },
                blockSize: 24,
                writingMode: "horizontal-tb",
              };
            },
          });
          expect(pagination.completed).toBe(true);
          expect(pagination.diagnostics).toEqual([]);
          expect(pagination.fragments).toHaveLength(paragraph.lines.length);
          expect(editor.getEditorState().toJSON()).toEqual(document);
        } finally {
          lease.dispose();
        }
      }
      expect(firstLineEnds[0]).toBe(6);
      expect(firstLineEnds[1]).toBeGreaterThan(firstLineEnds[0]!);
    } finally {
      editor.dispose();
      provider.dispose();
    }
  });

  it("keeps structural flow and page seams stable across Latin and mixed CJK edits", async () => {
    const provider = await createCanvasKitGraphicsProvider({
      locateFile: () => resolveCanvasKitWasmPath(),
      fonts: await loadDeterministicMixedTextFonts(),
    });
    const editor = createTestEditor();
    const lineHeight = 26.4;
    let editableTextKey = "";

    try {
      editor.update(
        () => {
          const editableText = $createTextNode("English 123");
          editableTextKey = editableText.getKey();
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(editableText),
              $createParagraphNode().append(
                $createTextNode("Stable successor"),
              ),
            );
        },
        { discrete: true },
      );

      const updateEditableText = (text: string): void => {
        editor.update(
          () => {
            const editableText = $getNodeByKey(editableTextKey);
            if (!$isTextNode(editableText)) {
              throw new Error("Expected the dynamic fixture TextNode");
            }
            editableText.setTextContent(text);
          },
          { discrete: true },
        );
      };
      const snapshotStructure = () => {
        const lease = layoutEditorStateWithGraphicsForTest(editor, {
          graphicsProvider: provider,
          textStyle: {
            fontFamilies: [TEST_FONT_FAMILY, TEST_CJK_FONT_FAMILY],
            fontSize: 16,
            fontWeight: 400,
            heightMultiplier: 1.65,
            halfLeading: true,
            color: { red: 0.05, green: 0.1, blue: 0.2, alpha: 1 },
          },
          width: 360,
          lineHeight,
          blockGap: 0,
        });
        try {
          const { layout } = lease;
          expect(layout.blocks).toHaveLength(2);
          const block = layout.blocks[0]!;
          const successor = layout.blocks[1]!;
          const paragraph = block.paragraph!;
          expect(block.lines).toHaveLength(1);
          expect(paragraph.lines).toHaveLength(1);
          expect(paragraph.flowLines).toHaveLength(1);
          const canonicalLine = paragraph.lines[0]!;
          expect(paragraph.flowHeight).toBe(
            paragraph.nativeOriginY +
              canonicalLine.rect.y +
              canonicalLine.rect.height,
          );
          // The one-line minimum is the whole-pixel line advance.
          expect(block.box.marginBox.height).toBe(
            Math.max(Math.round(lineHeight), paragraph.flowHeight),
          );
          expect(successor.box.marginBox.y).toBe(
            block.box.marginBox.y + block.box.marginBox.height,
          );
          expect(layout.height).toBe(
            successor.box.marginBox.y + successor.box.marginBox.height,
          );

          const pagination = fragmentCanvasLinearFlow({
            flow: createCanvasFlowArtifactForTest({
              id: "dynamic-mixed-flow",
              layout,
            }),
            fragmentainerAt(index) {
              return {
                id: `dynamic-page-${index.toString()}`,
                rect: { x: 0, y: 0, width: 360, height: lineHeight },
                blockSize: lineHeight,
                writingMode: "horizontal-tb",
              };
            },
          });
          expect(pagination.completed).toBe(true);
          expect(pagination.diagnostics).toEqual([]);
          expect(pagination.fragments).toHaveLength(2);
          expect(pagination.fragments[0]!.sourceEnd).toBeCloseTo(
            successor.box.marginBox.y,
            8,
          );

          return Object.freeze({
            nativeHeight: paragraph.height,
            baseline: paragraph.lines[0]!.baseline,
            flowHeight: paragraph.flowHeight,
            blockHeight: block.box.marginBox.height,
            successorY: successor.box.marginBox.y,
            layoutHeight: layout.height,
            pageSeams: Object.freeze(
              pagination.fragments.map((fragment) =>
                Object.freeze({
                  fragmentainerId: fragment.fragmentainer.id,
                  sourceStart: fragment.sourceStart,
                  sourceEnd: fragment.sourceEnd,
                }),
              ),
            ),
          });
        } finally {
          lease.dispose();
        }
      };

      const latinBefore = snapshotStructure();
      updateEditableText("English \u4e2d\u6587 123");
      const mixed = snapshotStructure();
      updateEditableText("English 123");
      const latinAfter = snapshotStructure();

      expect(mixed.nativeHeight).toBeCloseTo(latinBefore.nativeHeight, 8);
      expect(mixed.baseline).toBeCloseTo(latinBefore.baseline, 8);
      expect(latinAfter.nativeHeight).toBeCloseTo(latinBefore.nativeHeight, 8);
      expect(latinAfter.baseline).toBeCloseTo(latinBefore.baseline, 8);

      const structuralSnapshot = (snapshot: typeof latinBefore) => ({
        flowHeight: snapshot.flowHeight,
        blockHeight: snapshot.blockHeight,
        successorY: snapshot.successorY,
        layoutHeight: snapshot.layoutHeight,
        pageSeams: snapshot.pageSeams,
      });
      expect(structuralSnapshot(mixed)).toEqual(
        structuralSnapshot(latinBefore),
      );
      expect(structuralSnapshot(latinAfter)).toEqual(
        structuralSnapshot(latinBefore),
      );
    } finally {
      editor.dispose();
      provider.dispose();
    }
  });

  it("keeps mixed CJK/Latin shaping and stable primary-font line structure", async () => {
    const provider = await createCanvasKitGraphicsProvider({
      locateFile: () => resolveCanvasKitWasmPath(),
      fonts: await loadDeterministicMixedTextFonts(),
    });
    const editor = createTestEditor();
    try {
      editor.update(
        () => {
          const paragraph = $createParagraphNode();
          paragraph.append(
            $createTextNode("普通 text mixed "),
            $createTextNode("加粗 Bold content ").toggleFormat("bold"),
            $createTextNode("斜体 Italic words ").toggleFormat("italic"),
            $createTextNode("粗斜 Mixed ending")
              .toggleFormat("bold")
              .toggleFormat("italic"),
          );
          $getRoot().clear().append(paragraph);
        },
        { discrete: true },
      );

      const lease = layoutEditorStateWithGraphicsForTest(editor, {
        graphicsProvider: provider,
        textStyle: {
          fontFamilies: [TEST_FONT_FAMILY, TEST_CJK_FONT_FAMILY],
          fontSize: 16,
          fontWeight: 400,
          heightMultiplier: 1.65,
          halfLeading: true,
          color: { red: 0.05, green: 0.1, blue: 0.2, alpha: 1 },
        },
        width: 190,
        lineHeight: 26.4,
        blockGap: 0,
      });
      try {
        const layout = lease.layout;
        const block = layout.blocks[0]!;
        const paragraph = block.paragraph!;
        expect(block.lines).toHaveLength(3);
        const lastNativeLine = paragraph.lines.at(-1)!;
        expect(paragraph.flowHeight).toBe(
          paragraph.nativeOriginY +
            lastNativeLine.rect.y +
            lastNativeLine.rect.height,
        );
        expect(block.box.marginBox.height).toBe(paragraph.flowHeight);
        block.lines.forEach((line, index) => {
          const native = paragraph.lines[index]!;
          const nextNative = paragraph.lines[index + 1];
          expect(line.y).toBeCloseTo(
            block.paragraphOrigin!.y + native.rect.y,
            6,
          );
          expect(line.height).toBeCloseTo(
            nextNative === undefined
              ? native.rect.height
              : nextNative.rect.y - native.rect.y,
            6,
          );
          expect(native.rect.height).toBeCloseTo(Math.round(26.4), 4);
        });
        expect(paragraph.height).toBeGreaterThan(0);

        const seam = block.lines[0]!.y + block.lines[0]!.height;
        const x = block.lines[0]!.x + 1;
        const above = hitTestLayout(layout, x, seam - 0.01)!;
        const below = hitTestLayout(layout, x, seam + 0.01)!;
        expect(above.lineIndex).toBe(0);
        expect(below.lineIndex).toBe(1);
        expect(above.offset).toBeGreaterThanOrEqual(
          block.lines[0]!.startOffset,
        );
        expect(above.offset).toBeLessThanOrEqual(block.lines[0]!.endOffset);
        expect(below.offset).toBeGreaterThanOrEqual(
          block.lines[1]!.startOffset,
        );
        expect(below.offset).toBeLessThanOrEqual(block.lines[1]!.endOffset);
        expect(
          paragraph.caretRect(above.offset, above.affinity).lineIndex,
        ).toBe(0);
        expect(
          paragraph.caretRect(below.offset, below.affinity).lineIndex,
        ).toBe(1);

        const flow = createCanvasFlowArtifactForTest({
          id: "fixed-mixed-flow",
          layout,
        });
        const pagination = fragmentCanvasLinearFlow({
          flow,
          fragmentainerAt(index) {
            return {
              id: `fixed-page-${index.toString()}`,
              rect: { x: 0, y: 0, width: 190, height: 52.8 },
              blockSize: 52.8,
              writingMode: "horizontal-tb",
            };
          },
        });
        expect(pagination.fragments[0]!.sourceEnd).toBe(block.lines[2]!.y);
      } finally {
        lease.dispose();
      }
    } finally {
      editor.dispose();
      provider.dispose();
    }
  });

  it("shapes one flow with SkParagraph and fragments only its flow-local line geometry", async () => {
    const provider = await createCanvasKitGraphicsProvider({
      locateFile: () => resolveCanvasKitWasmPath(),
      fonts: [
        {
          id: TEST_FONT_ID,
          family: TEST_FONT_FAMILY,
          bytes: await loadDeterministicTestFont(),
          style: {
            weight: 400,
            width: "normal",
            slant: "upright",
          },
        },
      ],
    });
    const editor = createTestEditor();
    const flowEngine = createCanvasDocumentFlowEngine({
      registry: sealCanvasSurfaceRegistry(editor),
      unsupportedNodePolicy: "error",
      graphicsProvider: provider,
      textStyle: {
        fontFamilies: [TEST_FONT_FAMILY],
        fontSize: 18,
        fontWeight: 400,
        heightMultiplier: 1.25,
        color: { red: 0.05, green: 0.1, blue: 0.2, alpha: 1 },
      },
    });

    try {
      editor.update(
        () => {
          const root = $getRoot();
          root.clear();
          for (let index = 0; index < 3; index += 1) {
            root.append(
              $createParagraphNode().append(
                $createTextNode(
                  `Section ${index + 1}: The quick brown fox jumps over the lazy dog. `.repeat(
                    3,
                  ),
                ),
              ),
            );
          }
        },
        { discrete: true },
      );

      const candidate = flowEngine.derive({
        editorState: editor.getEditorState(),
        contentWidth: 132,
        padding: 0,
        lineHeight: 22.5,
        blockGap: 7.875,
      });
      expect(flowEngine.accept(candidate)).toBe(true);

      const flow = candidate.source.flows[0]!;
      const layout = getCanvasFlowLayoutForTest(flow);
      expect(layout.coordinateSpace).toBe("flow-local");
      expect(layout.blocks).toHaveLength(3);
      expect(
        layout.blocks.flatMap((block) => block.lines).length,
      ).toBeGreaterThan(12);
      expect(
        layout.blocks.every(
          (block) =>
            block.paragraph?.fontRevision === provider.fontRevision &&
            block.lines.every(
              (line) => line.fontRevision === provider.fontRevision,
            ),
        ),
      ).toBe(true);

      const pageBodyHeight = 72;
      const pagination = fragmentCanvasLinearFlow({
        flow,
        fragmentainerAt(index) {
          return {
            id: `page-body-${index}`,
            rect: {
              x: 0,
              y: 0,
              width: 132,
              height: pageBodyHeight,
            },
            blockSize: pageBodyHeight,
            writingMode: "horizontal-tb",
          };
        },
      });

      expect(pagination.completed).toBe(true);
      expect(pagination.nextCursor).toBeNull();
      expect(pagination.fragments.length).toBeGreaterThan(3);
      expect(pagination.diagnostics).toEqual([]);
      expect(
        pagination.fragments.every(
          (fragment) =>
            fragment.sourceEnd > fragment.sourceStart &&
            fragment.fragmentainer.rect.y === 0,
        ),
      ).toBe(true);
      for (let index = 1; index < pagination.fragments.length; index += 1) {
        expect(pagination.fragments[index - 1]!.sourceEnd).toBeLessThanOrEqual(
          pagination.fragments[index]!.sourceStart,
        );
      }
      expect(
        Math.abs(
          pagination.fragments.at(-1)!.sourceEnd -
            (layout.blocks.at(-1)!.box.marginBox.y +
              layout.blocks.at(-1)!.box.marginBox.height),
        ),
      ).toBeLessThan(1);

      // Fragment placement must not translate the accepted flow artifact.
      expect(layout.blocks[0]?.box.marginBox.y).toBe(0);
      expect(layout.coordinateSpace).toBe("flow-local");
    } finally {
      flowEngine.reset();
      editor.dispose();
      provider.dispose();
    }
  });
});
