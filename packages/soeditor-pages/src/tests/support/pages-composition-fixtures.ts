import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
} from "lexical";

import {
  type CanvasDocumentComposeContext,
  type CanvasFlowArtifact,
} from "@soeditor/surface-canvas/extension";
import {
  createCanvasFlowArtifactForTest,
  createTestEditor,
  getCanvasFlowLayoutForTest,
  layoutEditorStateForTest,
  type FlowLayoutArtifact,
  fragmentCanvasLinearFlow,
} from "@soeditor/testing";
import { getExtensionDependencyFromEditor } from "@lexical/extension";
import {
  CanvasSurfaceExtension,
  defineCanvasNodeAdapter,
} from "@soeditor/surface-canvas/extension";
import {
  TableExtension,
  TableNode,
  TableRowNode,
  TableCellNode,
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableRowNode,
} from "@lexical/table";

import { normalizePageFormat } from "../../model/page-format.js";
import { composePagesDocument } from "../../composition/pages-compose-artifact.js";

export function composePagesDocumentForTest(
  sections: Parameters<typeof composePagesDocument>[0],
  flows: Parameters<typeof composePagesDocument>[1],
  options: Parameters<typeof composePagesDocument>[2],
  previousAccepted: Parameters<typeof composePagesDocument>[3] = null,
) {
  return composePagesDocument(
    sections,
    flows,
    options,
    previousAccepted,
    fragmentCanvasLinearFlow,
  );
}

export function formatWithBodyHeight(bodyHeight: number, width: number) {
  return normalizePageFormat({
    size: { width, height: bodyHeight + 40 },
    margins: { top: 20, right: 20, bottom: 20, left: 20 },
    headerDistance: 4,
    footerDistance: 4,
  });
}

export function createDocumentComposeContext(): CanvasDocumentComposeContext {
  return Object.freeze({
    viewportWidth: 220,
    viewportHeight: 600,
    preferredTargetBlockSize: 600,
    changedObjectKeys: new Set<string>(),
    intrinsicChangedObjectKeys: new Set<string>(),
    fragmentLinearFlow: fragmentCanvasLinearFlow,
  });
}

export function flowLayout(flow: CanvasFlowArtifact): FlowLayoutArtifact {
  return getCanvasFlowLayoutForTest(flow);
}

export function linesOwnedByPage(
  flow: CanvasFlowArtifact,
  page: { readonly bodySourceStart: number; readonly bodySourceEnd: number },
): number {
  return flowLayout(flow)
    .blocks.flatMap((block) => block.lines)
    .filter(
      (line) =>
        line.y >= page.bodySourceStart - 0.001 &&
        line.y + line.height <= page.bodySourceEnd + 0.001,
    ).length;
}

export function createFlow(
  id: string,
  storyId: string,
  paragraphs: readonly string[],
  width: number,
): CanvasFlowArtifact {
  const editor = createTestEditor();
  editor.update(
    () => {
      $getRoot()
        .clear()
        .append(
          ...paragraphs.map((text) =>
            $createParagraphNode().append($createTextNode(text)),
          ),
        );
    },
    { discrete: true },
  );
  const layout = layoutEditorStateForTest(editor, {
    width,
    padding: 0,
    lineHeight: 20,
    measureText: (text) => text.length * 10,
  });
  const rootKey = editor.getEditorState().read(() => $getRoot().getKey());
  editor.dispose();
  return createFlowArtifact(id, storyId, rootKey, layout);
}

export function createTableFlow(
  id: string,
  storyId: string,
  rowCount: number,
  width: number,
): CanvasFlowArtifact {
  // A one-column layout fixture isolates row fragmentation from table editing.
  const editor = createTestEditor(TableExtension);
  const canvas = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  ).output;
  const removeRow = canvas.registerNodeAdapter(
    defineCanvasNodeAdapter({
      id: "fixture/pages-row",
      node: TableRowNode,
      editing: "children",
      project(node, context) {
        return context.blockContainer(node);
      },
    }),
  );
  const removeCell = canvas.registerNodeAdapter(
    defineCanvasNodeAdapter({
      id: "fixture/pages-cell",
      node: TableCellNode,
      editing: "children",
      project(node, context) {
        return context.blockContainer(node);
      },
    }),
  );
  const remove = canvas.registerNodeAdapter(
    defineCanvasNodeAdapter({
      id: "fixture/pages-grid",
      node: TableNode,
      editing: "children",
      project(node, context) {
        return context.blockGrid(node, {
          columnWidths: [width],
          rowHeights: Array(rowCount).fill(36),
          cellPadding: 8,
          lineHeight: 20,
          borderColor: "#cbd5e1",
          cells: node.getChildren().map((child, row) => {
            if (!$isTableRowNode(child)) throw new Error("Expected a row");
            return {
              key: child.getFirstChildOrThrow().getKey(),
              row,
              column: 0,
            };
          }),
        });
      },
    }),
  );
  try {
    editor.update(
      () => {
        const table = $createTableNodeWithDimensions(rowCount, 1, false);
        table.getChildren().forEach((row, rowIndex) => {
          if (!$isTableRowNode(row)) {
            throw new Error("expected a TableRowNode fixture");
          }
          const cell = row.getFirstChild();
          if (!$isTableCellNode(cell)) {
            throw new Error("expected a TableCellNode fixture");
          }
          cell
            .clear()
            .append(
              $createParagraphNode().append($createTextNode(`row-${rowIndex}`)),
            );
        });
        $getRoot().clear().append(table);
      },
      { discrete: true },
    );
    const layout = layoutEditorStateForTest(editor, {
      width,
      padding: 0,
      lineHeight: 20,
      measureText: (text) => text.length * 10,
    });
    const rootKey = editor.getEditorState().read(() => $getRoot().getKey());
    return createFlowArtifact(id, storyId, rootKey, layout);
  } finally {
    remove();
    removeCell();
    removeRow();
    editor.dispose();
  }
}

function createFlowArtifact(
  id: string,
  storyId: string,
  rootKey: string,
  layout: FlowLayoutArtifact,
): CanvasFlowArtifact {
  const objectKeys: string[] = [];
  const sourceNodeKeys = new Set<string>([rootKey]);
  const visit = (block: FlowLayoutArtifact["blocks"][number]): void => {
    objectKeys.push(block.key);
    sourceNodeKeys.add(block.key);
    block.textNodeKeys.forEach((key) => sourceNodeKeys.add(key));
    block.sourceRanges?.forEach((range) => sourceNodeKeys.add(range.key));
    for (const cell of block.grid?.cells ?? []) {
      sourceNodeKeys.add(cell.source.key);
      cell.blocks.forEach(visit);
    }
  };
  layout.blocks.forEach(visit);
  const unitKey = `${rootKey}:fixture-unit`;
  return createCanvasFlowArtifactForTest({
    id,
    storyId,
    rootKey,
    source: Object.freeze({
      rootKey,
      units: Object.freeze([
        Object.freeze({
          key: unitKey,
          nodeType: "fixture",
          sourceNodeKeys: Object.freeze([...sourceNodeKeys]),
          objectKeys: Object.freeze(objectKeys),
        }),
      ]),
    }),
    dependencies: Object.freeze({
      sourceNodeKeys,
      objectKeys: new Set(objectKeys),
      unitKeyByObjectKey: new Map(
        objectKeys.map((objectKey) => [objectKey, unitKey]),
      ),
    }),
    layout,
  });
}

export function withNestedStructuralSource(
  flow: CanvasFlowArtifact,
  sourceKey: string,
): CanvasFlowArtifact {
  const table = flowLayout(flow).blocks[0];
  const grid = table?.grid;
  const cell = grid?.cells[0];
  const nested = cell?.blocks[0];
  const line = nested?.lines[0];
  if (
    table === undefined ||
    grid === undefined ||
    cell === undefined ||
    nested === undefined ||
    line === undefined
  ) {
    throw new Error("expected nested structural flow fixture");
  }
  const nextNested = Object.freeze({
    ...nested,
    sourceRanges: Object.freeze([
      ...(nested.sourceRanges ?? []),
      Object.freeze({
        key: sourceKey,
        type: "element" as const,
        start: line.startOffset,
        end: Math.min(line.endOffset, line.startOffset + 1),
        sourceStart: line.startOffset,
        sourceEnd: Math.min(line.endOffset, line.startOffset + 1),
        mapping: "identity" as const,
      }),
    ]),
  });
  const nextGrid = Object.freeze({
    ...grid,
    cells: Object.freeze([
      Object.freeze({
        ...cell,
        blocks: Object.freeze([nextNested, ...cell.blocks.slice(1)]),
      }),
      ...grid.cells.slice(1),
    ]),
  });
  const nextTable = Object.freeze({ ...table, grid: nextGrid });
  return createCanvasFlowArtifactForTest({
    id: flow.id,
    storyId: flow.storyId,
    source: flow.source,
    dependencies: flow.dependencies,
    layout: Object.freeze({
      ...flowLayout(flow),
      blocks: Object.freeze([nextTable, ...flowLayout(flow).blocks.slice(1)]),
    }),
  });
}

export function createAtomFlow(
  id: string,
  storyId: string,
  atoms: readonly { readonly key: string; readonly length: number }[],
  width: number,
): CanvasFlowArtifact {
  const text = atoms.map((atom) => "8".repeat(atom.length)).join("");
  const base = createFlow(id, storyId, [text], width);
  const block = flowLayout(base).blocks[0];
  const line = block?.lines[0];
  const paragraph = block?.paragraph;
  const paragraphOrigin = block?.paragraphOrigin;
  const paragraphResource = block?.paragraphResource;
  if (
    block === undefined ||
    line === undefined ||
    block.lines.length !== 1 ||
    paragraph === undefined ||
    paragraphOrigin === undefined ||
    paragraphResource === undefined
  ) {
    throw new Error("expected one-line atom flow fixture");
  }
  let offset = 0;
  const atomRuns: NonNullable<
    FlowLayoutArtifact["blocks"][number]["atomRuns"]
  > = atoms.map((atom) => {
    const start = offset;
    const end = start + atom.length;
    offset = end;
    const selection = paragraph.selectionRects({ start, end });
    const rangeRect = selection.rects[0];
    if (selection.rects.length !== 1 || rangeRect === undefined) {
      throw new Error("expected one visual rect for atom fixture");
    }
    const source = Object.freeze({
      kind: "text" as const,
      text: text.slice(start, end),
      width: rangeRect.width,
      height: rangeRect.height,
    });
    const rect = Object.freeze({
      x: paragraphOrigin.x + rangeRect.x,
      y: paragraphOrigin.y + rangeRect.y,
      width: rangeRect.width,
      height: rangeRect.height,
    });
    return Object.freeze({
      key: atom.key,
      start,
      end,
      width: rangeRect.width,
      height: rangeRect.height,
      visual: Object.freeze([source]),
      visualLayout: Object.freeze({
        width: rangeRect.width,
        height: rangeRect.height,
        parts: Object.freeze([
          Object.freeze({
            kind: "text" as const,
            source,
            rect: Object.freeze({
              x: 0,
              y: 0,
              width: rangeRect.width,
              height: rangeRect.height,
            }),
            paragraph,
            paragraphOrigin: Object.freeze({ x: 0, y: 0 }),
            paragraphResource,
            textStyle: Object.freeze({
              fontFamilies: Object.freeze(["Soeditor Test"]),
              fontSize: 16,
              heightMultiplier: 1.25,
            }),
          }),
        ]),
      }),
      visualOrigin: Object.freeze({ x: rect.x, y: rect.y }),
      rect,
    });
  });
  const nextBlock = Object.freeze({
    ...block,
    atomRuns: Object.freeze(atomRuns),
    sourceRanges: Object.freeze(
      atomRuns.map((atom) =>
        Object.freeze({
          key: atom.key,
          type: "element" as const,
          start: atom.start,
          end: atom.end,
          sourceStart: atom.start,
          sourceEnd: atom.end,
          mapping: "identity" as const,
        }),
      ),
    ),
  });
  return createCanvasFlowArtifactForTest({
    id: base.id,
    storyId: base.storyId,
    source: base.source,
    dependencies: base.dependencies,
    layout: Object.freeze({
      ...flowLayout(base),
      blocks: Object.freeze([nextBlock]),
    }),
  });
}

export function cloneIntrinsicBlock(
  flow: CanvasFlowArtifact,
  blockIndex: number,
): CanvasFlowArtifact {
  const blocks = flowLayout(flow).blocks.map((block, index) =>
    index === blockIndex
      ? Object.freeze({
          ...block,
          intrinsic: Object.freeze({ ...block.intrinsic }),
        })
      : block,
  );
  return flowWithBlocks(flow, blocks, flowLayout(flow).height);
}

export function changeSingleLineBlockHeight(
  flow: CanvasFlowArtifact,
  blockIndex: number,
  heightDelta: number,
): CanvasFlowArtifact {
  const target = flowLayout(flow).blocks[blockIndex];
  if (target === undefined || target.lines.length !== 1) {
    throw new Error("expected a single-line block fixture");
  }
  const blocks = flowLayout(flow).blocks.map((block, index) => {
    if (index < blockIndex) {
      return block;
    }
    if (index === blockIndex) {
      const line = block.lines[0]!;
      const lines = Object.freeze([
        Object.freeze({ ...line, height: line.height + heightDelta }),
      ]);
      return Object.freeze({
        ...block,
        lines,
        box: adjustFixtureBlockBox(block.box, { heightDelta }),
        intrinsic: Object.freeze({ ...block.intrinsic }),
      });
    }
    return Object.freeze({
      ...block,
      lines: Object.freeze(
        block.lines.map((line) =>
          Object.freeze({ ...line, y: line.y + heightDelta }),
        ),
      ),
      box: adjustFixtureBlockBox(block.box, { dy: heightDelta }),
      ...(block.paragraphOrigin === undefined
        ? {}
        : {
            paragraphOrigin: Object.freeze({
              ...block.paragraphOrigin,
              y: block.paragraphOrigin.y + heightDelta,
            }),
          }),
      ...(block.atomRuns === undefined
        ? {}
        : {
            atomRuns: Object.freeze(
              block.atomRuns.map((atom) =>
                Object.freeze({
                  ...atom,
                  rect: Object.freeze({
                    ...atom.rect,
                    y: atom.rect.y + heightDelta,
                  }),
                  visualOrigin: Object.freeze({
                    ...atom.visualOrigin,
                    y: atom.visualOrigin.y + heightDelta,
                  }),
                }),
              ),
            ),
          }),
      ...(block.marker === undefined
        ? {}
        : {
            marker: Object.freeze({
              ...block.marker,
              rect: Object.freeze({
                ...block.marker.rect,
                y: block.marker.rect.y + heightDelta,
              }),
            }),
          }),
    });
  });
  return flowWithBlocks(flow, blocks, flowLayout(flow).height + heightDelta);
}

export function widenSingleLineFlow(
  flow: CanvasFlowArtifact,
  inlineSize: number,
): CanvasFlowArtifact {
  const layout = flowLayout(flow);
  const target = layout.blocks[0];
  const line = target?.lines[0];
  if (target === undefined || line === undefined || target.lines.length !== 1) {
    throw new Error("expected a single-line block fixture");
  }
  const blocks = Object.freeze([
    Object.freeze({
      ...target,
      lines: Object.freeze([Object.freeze({ ...line, width: inlineSize })]),
      ...(target.atomRuns === undefined
        ? {}
        : {
            atomRuns: Object.freeze(
              target.atomRuns.map((atom, index) =>
                index === 0
                  ? Object.freeze({
                      ...atom,
                      width: inlineSize,
                      rect: Object.freeze({ ...atom.rect, width: inlineSize }),
                      visualLayout: Object.freeze({
                        ...atom.visualLayout,
                        width: inlineSize,
                      }),
                    })
                  : atom,
              ),
            ),
          }),
    }),
  ]);
  return createCanvasFlowArtifactForTest({
    id: flow.id,
    storyId: flow.storyId,
    source: flow.source,
    dependencies: flow.dependencies,
    layout: Object.freeze({
      ...layout,
      width: inlineSize,
      blocks,
    }),
  });
}

export function widenStructuralFlow(
  flow: CanvasFlowArtifact,
  inlineSize: number,
): CanvasFlowArtifact {
  const layout = flowLayout(flow);
  const target = layout.blocks[0];
  if (target === undefined || target.grid === undefined) {
    throw new Error("expected a structural grid block fixture");
  }
  return createCanvasFlowArtifactForTest({
    id: flow.id,
    storyId: flow.storyId,
    source: flow.source,
    dependencies: flow.dependencies,
    layout: Object.freeze({
      ...layout,
      width: inlineSize,
      blocks: Object.freeze([
        Object.freeze({
          ...target,
          box: adjustFixtureBlockBox(target.box, {
            widthDelta: inlineSize - target.box.marginBox.width,
          }),
        }),
      ]),
    }),
  });
}

export function flowWithBlocks(
  flow: CanvasFlowArtifact,
  blocks: FlowLayoutArtifact["blocks"],
  height: number,
): CanvasFlowArtifact {
  const entries = Object.freeze(
    blocks.map((block, index) =>
      Object.freeze({
        key: block.key,
        index,
        top: block.box.marginBox.y,
        bottom: block.box.marginBox.y + block.box.marginBox.height,
      }),
    ),
  );
  return createCanvasFlowArtifactForTest({
    id: flow.id,
    storyId: flow.storyId,
    source: flow.source,
    dependencies: flow.dependencies,
    layout: Object.freeze({
      ...flowLayout(flow),
      blocks: Object.freeze([...blocks]),
      height,
      blockIndex: Object.freeze({
        entries,
        indexByKey: new Map(entries.map((entry) => [entry.key, entry.index])),
      }),
    }),
  });
}

export function adjustFixtureBlockBox(
  box: FlowLayoutArtifact["blocks"][number]["box"],
  change: Readonly<{
    dy?: number;
    widthDelta?: number;
    heightDelta?: number;
  }>,
): FlowLayoutArtifact["blocks"][number]["box"] {
  const dy = change.dy ?? 0;
  const widthDelta = change.widthDelta ?? 0;
  const heightDelta = change.heightDelta ?? 0;
  const adjustRect = (rect: typeof box.marginBox) =>
    Object.freeze({
      x: rect.x,
      y: rect.y + dy,
      width: rect.width + widthDelta,
      height: rect.height + heightDelta,
    });
  return Object.freeze({
    ...box,
    marginBox: adjustRect(box.marginBox),
    borderBox: adjustRect(box.borderBox),
    paddingBox: adjustRect(box.paddingBox),
    contentBox: adjustRect(box.contentBox),
    ...(box.contentClip === undefined
      ? {}
      : { contentClip: adjustRect(box.contentClip) }),
  });
}

export function createFlowWithBreak(
  id: string,
  storyId: string,
  before: string,
  after: string,
  width: number,
): { readonly flow: CanvasFlowArtifact; readonly breakKey: string } {
  const editor = createTestEditor();
  let breakKey = "";
  editor.update(
    () => {
      const boundary = $createLineBreakNode();
      breakKey = boundary.getKey();
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(
            $createTextNode(before),
            boundary,
            $createTextNode(after),
          ),
        );
    },
    { discrete: true },
  );
  const layout = layoutEditorStateForTest(editor, {
    width,
    padding: 0,
    lineHeight: 20,
    measureText: (text) => text.length * 10,
  });
  const rootKey = editor.getEditorState().read(() => $getRoot().getKey());
  editor.dispose();
  return Object.freeze({
    breakKey,
    flow: createFlowArtifact(id, storyId, rootKey, layout),
  });
}

export function createFlowWithLeadingBreaks(
  id: string,
  storyId: string,
  count: number,
  after: string,
  width: number,
): {
  readonly flow: CanvasFlowArtifact;
  readonly breakKeys: readonly string[];
} {
  const editor = createTestEditor();
  const breakKeys: string[] = [];
  editor.update(
    () => {
      const boundaries = Array.from({ length: count }, () => {
        const boundary = $createLineBreakNode();
        breakKeys.push(boundary.getKey());
        return boundary;
      });
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(...boundaries, $createTextNode(after)),
        );
    },
    { discrete: true },
  );
  const layout = layoutEditorStateForTest(editor, {
    width,
    padding: 0,
    lineHeight: 20,
    measureText: (text) => text.length * 10,
  });
  const rootKey = editor.getEditorState().read(() => $getRoot().getKey());
  editor.dispose();
  return Object.freeze({
    breakKeys: Object.freeze(breakKeys),
    flow: createFlowArtifact(id, storyId, rootKey, layout),
  });
}
