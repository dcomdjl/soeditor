import {
  composeCanvasDocumentProjection,
  type CanvasProjectionUnit,
} from "../projection/document-projection.js";
import type {
  CanvasAtomVisual,
  CanvasBlock,
  CanvasBlockContainer,
  CanvasBlockGrid,
  CanvasChromeStyle,
  CanvasInlineChromeGeometry,
  CanvasInlineDecoration,
  CanvasProjectionNode,
  CanvasTextStyle,
  CanvasTransientTextStyle,
} from "../projection/types.js";
import {
  mergeCanvasChromeStyleLayers,
  mergeCanvasTextStyleLayers,
} from "../style/merge.js";
import {
  layoutUnpositionedBlockGrid,
  resolveBlockGridColumnWidths,
} from "./block-grid-layout.js";
import {
  canvasBlockHorizontalInsets,
  createBlockBoxGeometry,
  intrinsicBlockContentHeight,
  resolveCanvasBlockBoxStyle,
} from "./block-box.js";
import {
  layoutAtomVisualIntrinsic,
  layoutPlainAtomIntrinsic,
} from "./atom-visual-intrinsic-layout.js";
import { resolveParagraphTypography } from "./graphics-text-style.js";
import { layoutBlockParagraph } from "./inline-formatting-layout.js";
export { layoutBlockParagraph } from "./inline-formatting-layout.js";
import type { ParagraphIntrinsicLayout } from "./paragraph-intrinsic-layout.js";
import {
  INLINE_VALUE_EDGE_PART_ID,
  INLINE_VALUE_EDGE_POLICY,
} from "../shared/inline-caret.js";
import { stackBlocks } from "./stack-blocks.js";
import type {
  BlockAtomRun,
  BlockSourceRange,
  BlockInlineContentCaretRun,
  BlockInlineContentNavigationRun,
  BlockInlineFormattingRun,
  BlockInlineDecorationCaretRun,
  BlockTextRun,
  FlowLayoutArtifact,
  FlowContainerAddress,
  LayoutOptions,
  UnpositionedBlock,
} from "./types.js";

/** Intrinsic block layout owned by one reusable projection unit. */
export interface CanvasFlowLayoutUnit {
  readonly rootKey: string;
  readonly rootType: string;
  readonly projection: CanvasProjectionUnit;
  readonly blocks: readonly UnpositionedBlock[];
}

/** Supplied only for a dirty unit of the same previously accepted flow signature. */
interface AcceptedUnit {
  readonly unit: CanvasFlowLayoutUnit;
  readonly dirtyNodeKeys: ReadonlySet<string>;
  readonly retainParagraphResources: (
    blocks: readonly UnpositionedBlock[],
  ) => void;
}

/** Layout a projection unit without assigning document-space Y coordinates. */
export function layoutCanvasProjectionUnit(
  projection: CanvasProjectionUnit,
  options: LayoutOptions,
  previous?: AcceptedUnit,
): CanvasFlowLayoutUnit {
  const blocks: UnpositionedBlock[] = [];
  collectBlocks(
    [projection.projection],
    0,
    options,
    blocks,
    projection.rootKey,
    Object.freeze([]),
    Object.freeze([]),
    previous,
  );
  return Object.freeze({
    rootKey: projection.rootKey,
    rootType: projection.rootType,
    projection,
    blocks: Object.freeze(blocks),
  });
}

/** Arrange reusable intrinsic units into the default continuous flow. */
export function composeCanvasFlowLayout(
  units: readonly CanvasFlowLayoutUnit[],
  options: LayoutOptions,
  previous?: {
    readonly units: readonly CanvasFlowLayoutUnit[];
    readonly layout: FlowLayoutArtifact;
  },
): FlowLayoutArtifact {
  const projection = composeCanvasDocumentProjection(
    units.map((unit) => unit.projection),
  );
  const intrinsicBlocks = units.flatMap((unit) => unit.blocks);
  const layout = stackBlocks(
    intrinsicBlocks,
    options,
    previous === undefined
      ? undefined
      : {
          layout: previous.layout,
        },
  );
  return Object.freeze({
    ...layout,
    coordinateSpace: "flow-local" as const,
    capabilities: projection.capabilities,
    readonlyNodeKeys: projection.readonlyNodeKeys,
    imeUnsupportedNodeKeys: projection.imeUnsupportedNodeKeys,
    ...(projection.unsupportedNodes.length === 0
      ? {}
      : { unsupportedNodes: projection.unsupportedNodes }),
  });
}

function collectBlocks(
  nodes: readonly CanvasProjectionNode[],
  depth: number,
  options: LayoutOptions,
  blocks: UnpositionedBlock[],
  flowUnitKey: string,
  containerPath: readonly FlowContainerAddress[],
  inheritedBlockStyles: readonly CanvasTextStyle[],
  previous?: AcceptedUnit,
): void {
  for (const node of nodes) {
    if (
      (node.kind === "block" || node.kind === "block-container") &&
      node.visibility === "hidden"
    ) {
      continue;
    }
    if (node.kind === "block-container") {
      if (node.boxStyle !== undefined || node.float !== undefined) {
        collectBlockContainer(
          node,
          depth,
          options,
          blocks,
          flowUnitKey,
          containerPath,
          inheritedBlockStyles,
        );
        continue;
      }
      collectBlocks(
        node.children,
        depth + 1,
        options,
        blocks,
        flowUnitKey,
        Object.freeze([
          ...containerPath,
          Object.freeze({ key: node.key, type: node.blockType }),
        ]),
        inheritedBlockStyles,
      );
      continue;
    }
    if (node.kind === "block") {
      collectBlock(
        node,
        depth,
        options,
        blocks,
        flowUnitKey,
        containerPath,
        inheritedBlockStyles,
      );
      continue;
    }
    if (node.kind === "block-grid") {
      collectBlockGrid(
        node,
        depth,
        options,
        blocks,
        flowUnitKey,
        containerPath,
        inheritedBlockStyles,
        previous,
      );
      continue;
    }
    if (node.kind === "atom" || node.kind === "unsupported") {
      const synthetic: CanvasBlock = {
        kind: "block",
        key: node.key,
        blockType: node.kind,
        children: [
          node.kind === "atom" && node.formattingContext !== undefined
            ? {
                ...node,
                formattingContext: {
                  ...node.formattingContext,
                  width: node.formattingContext.width ?? options.contentWidth,
                },
              }
            : node,
        ],
      };
      collectBlock(
        synthetic,
        depth,
        options,
        blocks,
        flowUnitKey,
        containerPath,
        inheritedBlockStyles,
      );
      continue;
    }
    throw new Error(
      `Canvas projection ${node.kind} cannot appear at the document root`,
    );
  }
}

/** A sequential structural scope reuses the measured descendant-flow engine. */
function collectBlockContainer(
  container: CanvasBlockContainer,
  depth: number,
  options: LayoutOptions,
  blocks: UnpositionedBlock[],
  flowUnitKey: string,
  containerPath: readonly FlowContainerAddress[],
  inheritedBlockStyles: readonly CanvasTextStyle[],
): void {
  const style = resolveCanvasBlockBoxStyle(container.boxStyle);
  const structuralIndent = depth * options.lineHeight * 1.25;
  const availableWidth = Math.max(
    0,
    options.contentWidth -
      structuralIndent -
      canvasBlockHorizontalInsets(style),
  );
  const contentWidth =
    container.width ??
    (container.widthFraction === undefined
      ? availableWidth
      : availableWidth * container.widthFraction);
  const logicalAlignment = container.alignment ?? "start";
  const alignment =
    container.direction !== "rtl" || logicalAlignment === "center"
      ? logicalAlignment
      : logicalAlignment === "start"
        ? "end"
        : "start";
  const resolvedFloat =
    container.float === undefined
      ? undefined
      : Object.freeze({
          side: (container.direction === "rtl"
            ? container.float.side === "start"
              ? "right"
              : "left"
            : container.float.side === "start"
              ? "left"
              : "right") as "left" | "right",
          gap: container.float.gap ?? 0,
        });
  const indent =
    resolvedFloat !== undefined
      ? structuralIndent
      : structuralIndent +
        Math.max(0, availableWidth - contentWidth) *
          (alignment === "center" ? 0.5 : alignment === "end" ? 1 : 0);
  const childOptions = { ...options, contentWidth };
  const children: UnpositionedBlock[] = [];
  collectBlocks(
    container.children,
    0,
    childOptions,
    children,
    flowUnitKey,
    Object.freeze([
      ...containerPath,
      Object.freeze({ key: container.key, type: container.blockType }),
    ]),
    inheritedBlockStyles,
  );
  const grid = layoutUnpositionedBlockGrid(
    {
      columnWidths: [contentWidth],
      minimumRowHeights: [0],
      cells: [
        {
          source: {
            key: container.key,
            row: 0,
            column: 0,
            fragmentation: { breakInside: "auto" },
          },
          intrinsicBlocks: children,
        },
      ],
      cellPadding: 0,
      lineHeight: options.lineHeight,
      rowFragmentation: [{ breakInside: "auto" }],
    },
    childOptions,
  );
  blocks.push(
    Object.freeze({
      key: container.key,
      type: container.blockType,
      text: "",
      textNodeKeys: Object.freeze([]),
      textNodeRanges: Object.freeze([]),
      box: createBlockBoxGeometry(style, contentWidth, grid.height),
      structuralContainer: true as const,
      ...(resolvedFloat === undefined ? {} : { float: resolvedFloat }),
      ...(children.length === 0 ? {} : { grid }),
      flowUnitKey,
      containerPath,
      ...(indent === 0 ? {} : { indent }),
    }),
  );
}

function collectBlockGrid(
  grid: CanvasBlockGrid,
  depth: number,
  options: LayoutOptions,
  blocks: UnpositionedBlock[],
  flowUnitKey: string,
  containerPath: readonly FlowContainerAddress[],
  inheritedBlockStyles: readonly CanvasTextStyle[],
  previous?: AcceptedUnit,
): void {
  const structuralIndent = depth * options.lineHeight * 1.25;
  const gridAvailableInlineSize = Math.max(
    0,
    options.contentWidth - structuralIndent,
  );
  const cellPadding = grid.cellPadding ?? 0;
  const cellLineHeight = grid.lineHeight ?? options.lineHeight;
  const gridPath = Object.freeze([
    ...containerPath,
    Object.freeze({ key: grid.key, type: grid.blockType }),
  ]);
  const prior = previous?.unit.projection.projection;
  const accepted =
    prior?.kind === "block-grid" &&
    prior.key === grid.key &&
    prior.blockType === grid.blockType
      ? previous?.unit.blocks[0]?.grid
      : undefined;
  const locatedCells = locateGridCells(
    grid,
    gridPath,
    cellLineHeight,
    prior?.kind === "block-grid" ? prior.children : undefined,
  );
  const columnWidths = resolveBlockGridColumnWidths({
    columnWidths: grid.columnWidths,
    ...(grid.columnSizing === undefined
      ? {}
      : { columnSizing: grid.columnSizing }),
    availableInlineSize: gridAvailableInlineSize,
    cellPadding,
    cells: locatedCells,
  });
  const minimumColumnWidths = resolveBlockGridColumnWidths({
    columnWidths: grid.columnWidths,
    ...(grid.columnSizing === undefined
      ? {}
      : { columnSizing: grid.columnSizing, availableInlineSize: 0 }),
    cellPadding,
    cells: locatedCells,
  });
  const minimumInlineSize = minimumColumnWidths.reduce(
    (total, width) => total + width,
    0,
  );
  const reusable =
    accepted !== undefined &&
    accepted.cellPadding === cellPadding &&
    accepted.lineHeight === cellLineHeight &&
    sameTrackWidths(accepted.columnWidths, columnWidths);
  const intrinsicCells = locatedCells.map(({ source, located }, index) => {
    const old = reusable ? accepted.cells[index] : undefined;
    // Always use the current adapter output. An ancestor (or a host policy)
    // can change a clean cell's style, interactions or content projection.
    if (
      old !== undefined &&
      previous !== undefined &&
      !previous.dirtyNodeKeys.has(source.key) &&
      located.previous !== undefined &&
      old.source.key === source.key &&
      old.source.column === source.column &&
      old.source.columnSpan === source.columnSpan &&
      sameProjectionValue(old.source.textStyle, source.textStyle) &&
      sameProjectionValue(located.previous.children, located.container.children)
    ) {
      previous.retainParagraphResources(old.intrinsicBlocks);
      return Object.freeze({ source, intrinsicBlocks: old.intrinsicBlocks });
    }
    const columnSpan = source.columnSpan ?? 1;
    const width = columnWidths
      .slice(source.column, source.column + columnSpan)
      .reduce((total, value) => total + value, 0);
    const cellOptions: LayoutOptions = {
      ...options,
      contentWidth: Math.max(0, width - cellPadding * 2),
      lineHeight: cellLineHeight,
    };
    const cellBlocks: UnpositionedBlock[] = [];
    collectBlocks(
      located.container.children,
      0,
      cellOptions,
      cellBlocks,
      flowUnitKey,
      located.path,
      source.textStyle === undefined
        ? inheritedBlockStyles
        : Object.freeze([...inheritedBlockStyles, source.textStyle]),
    );
    if (cellBlocks.length === 0) {
      throw new Error(
        `Canvas block grid ${grid.key} cell ${source.key} must project at least one block`,
      );
    }
    return Object.freeze({
      source,
      intrinsicBlocks: Object.freeze(cellBlocks),
    });
  });
  const blockOptions: LayoutOptions = {
    ...options,
    contentWidth: gridAvailableInlineSize,
  };
  const gridLayout = layoutUnpositionedBlockGrid(
    {
      columnWidths,
      minimumInlineSize,
      ...(grid.inlineOverflow === undefined
        ? {}
        : { inlineOverflow: grid.inlineOverflow }),
      minimumRowHeights: grid.rowHeights,
      cells: intrinsicCells,
      cellPadding,
      lineHeight: cellLineHeight,
      ...(grid.borderColor === undefined
        ? {}
        : { borderColor: grid.borderColor }),
      ...(grid.borderWidth === undefined
        ? {}
        : { borderWidth: grid.borderWidth }),
      ...(grid.selectionCommand === undefined
        ? {}
        : { selectionCommand: grid.selectionCommand }),
      ...(grid.controls === undefined ? {} : { controls: grid.controls }),
      ...(grid.resize === undefined ? {} : { resize: grid.resize }),
      ...(grid.interactionStyle === undefined
        ? {}
        : { interactionStyle: grid.interactionStyle }),
      ...(grid.forcedBreakBeforeRows === undefined
        ? {}
        : { forcedBreakBeforeRows: grid.forcedBreakBeforeRows }),
      ...(grid.rowFragmentation === undefined
        ? {}
        : { rowFragmentation: grid.rowFragmentation }),
      ...(grid.continuationPrefixRows === undefined
        ? {}
        : { continuationPrefixRows: grid.continuationPrefixRows }),
    },
    blockOptions,
  );
  if (!sameTrackWidths(gridLayout.columnWidths, columnWidths)) {
    throw new Error(
      `Canvas block grid ${grid.key} changed track widths after cell paragraphs were shaped`,
    );
  }
  // A native inline scrollbar occupies a separate block-axis gutter. It must
  // participate in fragmentation instead of covering the final cell line.
  const hasInlineOverflow =
    gridLayout.inlineViewportWidth !== undefined &&
    gridLayout.width > gridLayout.inlineViewportWidth + 0.01;
  const boxStyle = resolveCanvasBlockBoxStyle(
    hasInlineOverflow
      ? { padding: { top: 0, right: 0, bottom: 8, left: 0 } }
      : undefined,
  );
  // Alignment places a narrower grid like a block-container: the offset joins
  // the structural indent, so cell, hit, caret, selection and control geometry
  // all derive from the same translated box.
  const alignmentOffset =
    hasInlineOverflow || grid.alignment === undefined
      ? 0
      : Math.max(0, gridAvailableInlineSize - gridLayout.width) *
        (grid.alignment === "center" ? 0.5 : grid.alignment === "end" ? 1 : 0);
  const indent = structuralIndent + alignmentOffset;
  const box = createBlockBoxGeometry(
    boxStyle,
    blockOptions.contentWidth - alignmentOffset,
    Math.max(blockOptions.lineHeight, gridLayout.height),
  );
  blocks.push(
    Object.freeze({
      key: grid.key,
      type: grid.blockType,
      text: "",
      textNodeKeys: Object.freeze([]),
      textNodeRanges: Object.freeze([]),
      sourceRanges: Object.freeze([]),
      textRuns: Object.freeze([]),
      nodeSelectionRuns: Object.freeze([]),
      inlineOwnerRuns: Object.freeze([]),
      atomRuns: Object.freeze([]),
      box,
      flowUnitKey,
      containerPath,
      ...(indent === 0 ? {} : { indent }),
      grid: gridLayout,
    }),
  );
}

/**
 * Read structural widths from the validated projection so track expansion
 * finishes before the first paragraph resource is created. This mirrors the
 * structural part of collectBlocks: containers increase indentation depth,
 * blocks retain it for their nested structural children, and each grid resets
 * depth for the descendant flow inside its own cells.
 */
function projectedStructuralGridInlineSize(
  nodes: readonly CanvasProjectionNode[],
  depth: number,
  lineHeight: number,
): number {
  let minimum = 0;
  for (const node of nodes) {
    if (
      (node.kind === "block" || node.kind === "block-container") &&
      node.visibility === "hidden"
    ) {
      continue;
    }
    if (node.kind === "block-container") {
      if (node.width !== undefined)
        minimum = Math.max(
          minimum,
          depth * lineHeight * 1.25 +
            node.width +
            canvasBlockHorizontalInsets(
              resolveCanvasBlockBoxStyle(node.boxStyle),
            ),
        );
      minimum = Math.max(
        minimum,
        projectedStructuralGridInlineSize(node.children, depth + 1, lineHeight),
      );
      continue;
    }
    if (node.kind === "block") {
      minimum = Math.max(
        minimum,
        projectedStructuralGridInlineSize(node.children, depth, lineHeight),
      );
      continue;
    }
    if (node.kind !== "block-grid") {
      continue;
    }
    const nestedLineHeight = node.lineHeight ?? lineHeight;
    const cellPadding = node.cellPadding ?? 0;
    const columnWidths = resolveBlockGridColumnWidths({
      columnWidths: node.columnWidths,
      ...(node.columnSizing === undefined
        ? {}
        : { columnSizing: node.columnSizing }),
      ...(node.columnSizing === undefined ? {} : { availableInlineSize: 0 }),
      cellPadding,
      cells: locateGridCells(node, [], nestedLineHeight),
    });
    minimum = Math.max(
      minimum,
      depth * lineHeight * 1.25 +
        columnWidths.reduce((total, width) => total + width, 0),
    );
  }
  return minimum;
}

function sameTrackWidths(
  left: readonly number[],
  right: readonly number[],
): boolean {
  return (
    left.length === right.length &&
    left.every((width, index) => width === right[index])
  );
}

/** Index this grid's container paths once. Nested grids own their own cells. */
function locateGridCells(
  grid: CanvasBlockGrid,
  gridPath: readonly FlowContainerAddress[],
  lineHeight: number,
  previousChildren?: CanvasBlockGrid["children"],
) {
  const containers = new Map<
    string,
    {
      container: CanvasBlockContainer;
      path: readonly FlowContainerAddress[];
      previous: CanvasBlockContainer | undefined;
    }
  >();
  const visit = (
    nodes: CanvasBlockContainer["children"],
    parentPath: readonly FlowContainerAddress[],
    previousNodes?: CanvasBlockContainer["children"],
  ): void => {
    for (const [index, node] of nodes.entries()) {
      if (node.kind !== "block-container") continue;
      const candidate = previousNodes?.[index];
      const previous =
        candidate?.kind === "block-container" &&
        candidate.key === node.key &&
        candidate.blockType === node.blockType
          ? candidate
          : undefined;
      const path = Object.freeze([
        ...parentPath,
        Object.freeze({ key: node.key, type: node.blockType }),
      ]);
      if (!containers.has(node.key))
        containers.set(node.key, { container: node, path, previous });
      visit(node.children, path, previous?.children);
    }
  };
  visit(grid.children, gridPath, previousChildren);
  return grid.cells.map((source) => {
    const located = containers.get(source.key);
    if (located === undefined) {
      throw new Error(
        `Canvas block grid ${grid.key} cell ${source.key} has no projected block-container`,
      );
    }
    return {
      source,
      located,
      minimumContentWidth: projectedStructuralGridInlineSize(
        located.container.children,
        0,
        lineHeight,
      ),
    };
  });
}

/** Compare frozen projection data directly. Command tokens have reference identity. */
function sameProjectionValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (
    left === null ||
    right === null ||
    typeof left !== "object" ||
    typeof right !== "object"
  )
    return false;
  if (Array.isArray(left)) {
    return (
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => sameProjectionValue(value, right[index]))
    );
  }
  if (Array.isArray(right)) return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(b, key)) return false;
    if (a[key] === b[key]) continue;
    if (
      key === "command" ||
      key === "selectionCommand" ||
      !sameProjectionValue(a[key], b[key])
    )
      return false;
  }
  return true;
}

function collectBlock(
  block: CanvasBlock,
  depth: number,
  options: LayoutOptions,
  blocks: UnpositionedBlock[],
  flowUnitKey: string,
  containerPath: readonly FlowContainerAddress[],
  inheritedBlockStyles: readonly CanvasTextStyle[],
): void {
  const paragraphStyle =
    options.paragraphStyle === undefined && block.paragraphStyle === undefined
      ? undefined
      : Object.freeze({
          ...options.paragraphStyle,
          ...block.paragraphStyle,
        });
  const paragraphTypography = resolveParagraphTypography({
    hostTextStyle: options.textStyle,
    textStyleLayers:
      block.textStyle === undefined
        ? inheritedBlockStyles
        : Object.freeze([...inheritedBlockStyles, block.textStyle]),
    ...(paragraphStyle === undefined ? {} : { paragraphStyle }),
  });
  const inlineChildren = block.children.filter(
    (child) =>
      child.kind !== "block" &&
      child.kind !== "block-container" &&
      child.kind !== "block-grid",
  );
  const accumulator = createInlineAccumulator();
  collectInline(
    block.content === undefined
      ? inlineChildren
      : [
          {
            kind: "inline",
            key: block.key,
            children: inlineChildren,
            ...block.content,
          },
        ],
    Object.freeze([]),
    undefined,
    undefined,
    undefined,
    undefined,
    accumulator,
  );

  const markerParagraph =
    block.leading === undefined
      ? undefined
      : layoutBlockParagraph(
          `${block.key}:marker`,
          block.leading.text,
          block.leading.textStyle === undefined ||
            block.leading.text.length === 0
            ? Object.freeze([])
            : Object.freeze([
                Object.freeze({
                  key: `${block.key}:marker`,
                  start: 0,
                  end: block.leading.text.length,
                  textStyleLayers: Object.freeze([block.leading.textStyle]),
                }),
              ]),
          Object.freeze([]),
          options,
          options.contentWidth,
          undefined,
          false,
        );
  const markerWidth =
    block.leading === undefined
      ? 0
      : Math.max(
          block.leading.width ??
            block.leading.visual?.width ??
            occupiedParagraphWidth(markerParagraph!.paragraph),
          block.leading.visual?.width ?? 0,
        );
  const markerGap =
    block.leading?.gap ?? Math.max(6, options.lineHeight * 0.25);
  const structuralIndent = depth * options.lineHeight * 1.25;
  const markerIndent =
    block.leading === undefined ? 0 : markerWidth + markerGap;
  const indent = structuralIndent + markerIndent;
  const boxStyle = resolveCanvasBlockBoxStyle(block.boxStyle);
  const availableBoxWidth = Math.max(0, options.contentWidth - indent);
  const contentWidth = Math.max(
    0,
    block.width ?? availableBoxWidth - canvasBlockHorizontalInsets(boxStyle),
  );
  const blockOptions: LayoutOptions = {
    contentWidth,
    padding: options.padding,
    lineHeight: options.lineHeight,
    blockGap: options.blockGap,
    graphicsProvider: options.graphicsProvider,
    paragraphArtifacts: options.paragraphArtifacts,
    textStyle: paragraphTypography.textStyle,
    ...(paragraphTypography.paragraphStyle === undefined
      ? {}
      : { paragraphStyle: paragraphTypography.paragraphStyle }),
  };
  const text = accumulator.textParts.join("");
  const atomRuns = Object.freeze(
    accumulator.atomRuns.map((source): BlockAtomRun => {
      let atom = source;
      if (source.relativeSize !== undefined) {
        const contexts = accumulator.inlineFormattingRuns.filter(
          (run) =>
            run.start <= source.start &&
            run.end >= source.end &&
            run.width !== undefined,
        );
        const available = contexts.at(-1)?.width ?? contentWidth;
        const width = available * source.relativeSize.widthFraction;
        const height = width / source.relativeSize.aspectRatio;
        atom = {
          ...source,
          width,
          height,
          ...(source.resize === undefined ||
          source.relativeSize.maximumWidthFraction === undefined
            ? {}
            : {
                resize: Object.freeze({
                  ...source.resize,
                  maximumWidth: Math.min(
                    source.resize.maximumWidth ?? Infinity,
                    available * source.relativeSize.maximumWidthFraction,
                  ),
                }),
              }),
          visual: Object.freeze(
            source.visual!.map((visual) =>
              visual.kind === "image" || visual.kind === "vector"
                ? Object.freeze({ ...visual, width, height })
                : visual,
            ),
          ),
        };
      }
      const flowDirection =
        paragraphTypography.paragraphStyle?.textDirection ?? "ltr";
      const visualLayout =
        atom.visual === undefined
          ? layoutPlainAtomIntrinsic(
              atom.key,
              text.slice(atom.start, atom.end),
              atom.textStyle,
              atom.width,
              atom.height,
              blockOptions,
            )
          : layoutAtomVisualIntrinsic(
              atom.key,
              atom.visual,
              blockOptions,
              flowDirection,
            );
      return Object.freeze({
        ...atom,
        visualLayout,
        flowDirection,
      });
    }),
  );
  const paragraph = layoutBlockParagraph(
    block.key,
    text,
    accumulator.textRuns,
    atomRuns,
    blockOptions,
    blockOptions.contentWidth,
    undefined,
    true,
    accumulator.inlineFormattingRuns,
  );
  const box = createBlockBoxGeometry(
    boxStyle,
    contentWidth,
    block.height ??
      intrinsicBlockContentHeight(
        { paragraph: paragraph.paragraph },
        blockOptions.lineHeight,
      ),
  );

  if (text.length === 0 && accumulator.sourceRanges.length === 0) {
    accumulator.sourceRanges.push({
      key: block.key,
      type: "element",
      start: 0,
      end: 0,
      sourceStart: 0,
      sourceEnd: 0,
      mapping: "identity",
    });
  }

  blocks.push(
    Object.freeze({
      key: block.key,
      type: block.blockType,
      text,
      paragraph: paragraph.paragraph,
      paragraphResource: paragraph.resource,
      box,
      ...(block.height === undefined
        ? {}
        : { explicitContentHeight: block.height }),
      paragraphTypography,
      textNodeKeys: Object.freeze(
        accumulator.sourceRanges
          .filter(
            (range) => range.type === "text" && range.mapping !== "anchor",
          )
          .map((range) => range.key),
      ),
      textNodeRanges: Object.freeze(
        accumulator.sourceRanges
          .filter(
            (range) => range.type === "text" && range.mapping !== "anchor",
          )
          .map(({ start, end }) => ({ start, end })),
      ),
      sourceRanges: Object.freeze(accumulator.sourceRanges),
      textRuns: Object.freeze(accumulator.textRuns),
      inlineDecorationCaretRuns: Object.freeze(
        accumulator.inlineDecorationCaretRuns,
      ),
      inlineContentCaretRuns: Object.freeze(accumulator.inlineContentCaretRuns),
      inlineFormattingRuns: Object.freeze(accumulator.inlineFormattingRuns),
      nodeSelectionRuns: Object.freeze(accumulator.nodeSelectionRuns),
      inlineContentNavigationRuns: Object.freeze(
        accumulator.inlineContentNavigationRuns,
      ),
      inlineOwnerRuns: Object.freeze([
        ...accumulator.nodeSelectionRuns
          .filter(
            (run) =>
              run.ownerSelection === "whole" ||
              run.pointerSelection === "content-nearest",
          )
          .map(({ key, start, end }) => ({ key, start, end })),
        ...atomRuns
          .filter(
            (run) =>
              run.ownerSelection === "whole" &&
              !accumulator.nodeSelectionRuns.some(
                (owner) => owner.key === run.key,
              ),
          )
          .map(({ key, start, end }) => ({ key, start, end })),
      ]),
      atomRuns,
      flowUnitKey,
      containerPath,
      indent,
      ...(block.leading === undefined
        ? {}
        : {
            marker: {
              text: block.leading.text,
              ...(block.leading.textStyle === undefined
                ? {}
                : { textStyle: block.leading.textStyle }),
              width: markerWidth,
              gap: markerGap,
              paragraph: markerParagraph!.paragraph,
              paragraphResource: markerParagraph!.resource,
              ...(block.leading.visual === undefined
                ? {}
                : { visual: block.leading.visual }),
              ...(block.leading.interaction === undefined
                ? {}
                : { interaction: block.leading.interaction }),
            },
          }),
    }),
  );

  const nested = block.children.filter(
    (child) =>
      child.kind === "block" ||
      child.kind === "block-container" ||
      child.kind === "block-grid",
  );
  collectBlocks(
    nested,
    depth,
    options,
    blocks,
    flowUnitKey,
    containerPath,
    inheritedBlockStyles,
  );
}

function occupiedParagraphWidth(paragraph: ParagraphIntrinsicLayout): number {
  return Math.max(
    0,
    ...paragraph.lines.map((line) => line.rect.x + line.rect.width),
    ...paragraph.placeholders.map(
      (placeholder) => placeholder.rect.x + placeholder.rect.width,
    ),
  );
}

interface InlineAccumulator {
  readonly textParts: string[];
  readonly sourceRanges: BlockSourceRange[];
  readonly textRuns: BlockTextRun[];
  readonly inlineDecorationCaretRuns: BlockInlineDecorationCaretRun[];
  readonly inlineContentCaretRuns: BlockInlineContentCaretRun[];
  readonly inlineFormattingRuns: BlockInlineFormattingRun[];
  readonly inlineContentNavigationRuns: BlockInlineContentNavigationRun[];
  readonly formattingStack: string[];
  readonly nodeSelectionRuns: Array<{
    readonly key: string;
    readonly start: number;
    readonly end: number;
    readonly contentStart: number;
    readonly contentEnd: number;
    readonly contentNavigation?: "text";
    readonly compositionScope?: "owner";
    readonly ownerSelection?: "whole";
    readonly pointerSelection?: "content-nearest";
  }>;
  readonly atomRuns: PendingBlockAtomRun[];
  offset: number;
}

type PendingBlockAtomRun = Omit<BlockAtomRun, "visualLayout">;

function createInlineAccumulator(): InlineAccumulator {
  return {
    textParts: [],
    sourceRanges: [],
    textRuns: [],
    inlineDecorationCaretRuns: [],
    inlineContentCaretRuns: [],
    inlineFormattingRuns: [],
    inlineContentNavigationRuns: [],
    formattingStack: [],
    nodeSelectionRuns: [],
    atomRuns: [],
    offset: 0,
  };
}

function formattingContextSourceFields(
  accumulator: InlineAccumulator,
): Readonly<{ readonly formattingContextKey?: string }> {
  const key = accumulator.formattingStack.at(-1);
  return key === undefined ? {} : { formattingContextKey: key };
}

function collectInline(
  nodes: readonly CanvasProjectionNode[],
  inheritedTextStyleLayers: readonly CanvasTextStyle[],
  inheritedPaintStyle: CanvasChromeStyle | undefined,
  inheritedChromeGeometry: CanvasInlineChromeGeometry | undefined,
  inheritedChromeOwnerKey: string | undefined,
  inheritedTransient: InheritedTransientStyle | undefined,
  accumulator: InlineAccumulator,
): void {
  for (const node of nodes) {
    if (
      (node.kind === "atom" || node.kind === "text") &&
      node.visibility === "hidden"
    ) {
      continue;
    }
    switch (node.kind) {
      case "text": {
        const textFormattingStart = accumulator.offset;
        const textFormattingParent = accumulator.formattingStack.at(-1);
        if (node.formattingContext !== undefined) {
          accumulator.formattingStack.push(node.key);
        }
        appendDecorations(
          node.decorations?.before,
          node.key,
          inheritedTextStyleLayers,
          inheritedPaintStyle,
          inheritedChromeGeometry,
          inheritedChromeOwnerKey,
          inheritedTransient,
          accumulator,
        );
        if (node.text.length === 0)
          appendDecorations(
            node.decorations?.empty,
            node.key,
            inheritedTextStyleLayers,
            inheritedPaintStyle,
            inheritedChromeGeometry,
            inheritedChromeOwnerKey,
            inheritedTransient,
            accumulator,
          );
        const start = accumulator.offset;
        accumulator.textParts.push(node.text);
        accumulator.offset += node.text.length;
        const end = accumulator.offset;
        accumulator.sourceRanges.push({
          key: node.key,
          type: "text",
          start,
          end,
          ...formattingContextSourceFields(accumulator),
          sourceStart: 0,
          sourceEnd: node.text.length,
          mapping: "identity",
        });
        const textChromeStyle = mergeCanvasChromeStyleLayers(
          inheritedPaintStyle,
          node.chromeStyle,
        );
        const textChromeGeometry =
          node.chromeGeometry ??
          inheritedChromeGeometry ??
          (node.chromeStyle?.textLineMarks !== undefined ? "tight" : undefined);
        accumulator.textRuns.push({
          key: node.key,
          start,
          end,
          ...formattingContextSourceFields(accumulator),
          ...textStyleRunFields(inheritedTextStyleLayers, node.paintStyle),
          ...chromeRunFields(textChromeStyle, textChromeGeometry),
          ...(inheritedChromeOwnerKey === undefined
            ? {}
            : { chromeOwnerKey: inheritedChromeOwnerKey }),
          ...transientRunFields(inheritedTransient),
        });
        appendDecorations(
          node.decorations?.after,
          node.key,
          inheritedTextStyleLayers,
          inheritedPaintStyle,
          inheritedChromeGeometry,
          inheritedChromeOwnerKey,
          inheritedTransient,
          accumulator,
        );
        if (node.formattingContext !== undefined) {
          accumulator.formattingStack.pop();
          accumulator.inlineFormattingRuns.push({
            key: node.key,
            start: textFormattingStart,
            end: accumulator.offset,
            ...node.formattingContext,
            ...(textFormattingParent === undefined
              ? {}
              : { parentKey: textFormattingParent }),
          });
        }
        break;
      }
      case "line-break": {
        const start = accumulator.offset;
        accumulator.textParts.push("\n");
        accumulator.offset += 1;
        accumulator.sourceRanges.push({
          key: node.key,
          type: "element",
          start,
          end: accumulator.offset,
          sourceStart: 0,
          sourceEnd: 1,
          mapping: "identity",
        });
        break;
      }
      case "inline": {
        if (node.visibility === "hidden") {
          break;
        }
        const nodeSelectionStart = accumulator.offset;
        const formattingParent = accumulator.formattingStack.at(-1);
        if (node.formattingContext !== undefined)
          accumulator.formattingStack.push(node.key);
        const inlineTextStyleLayers = appendTextStyleLayer(
          inheritedTextStyleLayers,
          node.textStyle,
        );
        const contentTextStyleLayers = appendTextStyleLayer(
          inlineTextStyleLayers,
          node.contentTextStyle,
        );
        const contentPaintStyle = mergeCanvasChromeStyleLayers(
          inheritedPaintStyle,
          node.contentPaintStyle,
        );
        const contentChromeGeometry =
          node.contentChromeGeometry ?? inheritedChromeGeometry;
        const contentChromeOwnerKey =
          node.contentPaintStyle === undefined
            ? inheritedChromeOwnerKey
            : node.key;
        const contentTransient = resolveTransientOwner(
          inheritedTransient,
          node.key,
          node.contentTransientStyle,
          node.transientScope,
        );
        const ownerTransient =
          contentTransient?.scope === "owner"
            ? contentTransient
            : inheritedTransient;
        const ownerChromeGeometry =
          contentTransient?.scope === "owner"
            ? contentChromeGeometry
            : inheritedChromeGeometry;
        appendDecorations(
          node.decorations?.before,
          node.key,
          inlineTextStyleLayers,
          inheritedPaintStyle,
          ownerChromeGeometry,
          inheritedChromeOwnerKey,
          ownerTransient,
          accumulator,
        );
        const contentStart = accumulator.offset;
        const contentRangeStart = accumulator.sourceRanges.length;
        collectInline(
          node.children,
          contentTextStyleLayers,
          contentPaintStyle,
          contentChromeGeometry,
          contentChromeOwnerKey,
          contentTransient,
          accumulator,
        );
        const contentEnd = accumulator.offset;
        const hasProjectedContent =
          accumulator.sourceRanges.length > contentRangeStart ||
          contentEnd > contentStart;
        if (accumulator.offset === contentStart) {
          appendDecorations(
            node.decorations?.empty,
            node.key,
            contentTextStyleLayers,
            contentPaintStyle,
            contentChromeGeometry,
            contentChromeOwnerKey,
            contentTransient,
            accumulator,
          );
        }
        if (
          hasProjectedContent &&
          (node.contentCaret === "prefer-inside" ||
            node.decorations !== undefined)
        ) {
          accumulator.inlineContentCaretRuns.push({
            key: node.key,
            start: contentStart,
            end: contentEnd,
            ...(node.contentCaret === "prefer-inside"
              ? { preference: "inside" as const }
              : {}),
          });
          accumulator.inlineDecorationCaretRuns.push(
            Object.freeze({
              ownerKey: node.key,
              boundaryKey: node.key,
              partId: INLINE_VALUE_EDGE_PART_ID,
              start: contentStart,
              end: contentEnd,
              caret: INLINE_VALUE_EDGE_POLICY,
            }),
          );
        }
        appendDecorations(
          node.decorations?.after,
          node.key,
          inlineTextStyleLayers,
          inheritedPaintStyle,
          ownerChromeGeometry,
          inheritedChromeOwnerKey,
          ownerTransient,
          accumulator,
        );
        if (node.formattingContext !== undefined) {
          accumulator.formattingStack.pop();
          accumulator.inlineFormattingRuns.push({
            key: node.key,
            start: nodeSelectionStart,
            end: accumulator.offset,
            ...node.formattingContext,
            ...(formattingParent === undefined
              ? {}
              : { parentKey: formattingParent }),
          });
        }
        if (
          node.contentNavigation === "text" &&
          accumulator.offset > nodeSelectionStart
        ) {
          accumulator.inlineContentNavigationRuns.push({
            key: node.key,
            start: nodeSelectionStart,
            end: accumulator.offset,
            contentStart,
            contentEnd,
          });
        }
        if (
          (node.nodeSelection === "whole" || node.ownerSelection === "whole") &&
          (accumulator.offset > nodeSelectionStart ||
            (node.formattingContext !== undefined && hasProjectedContent))
        ) {
          accumulator.nodeSelectionRuns.push({
            key: node.key,
            start: nodeSelectionStart,
            end: accumulator.offset,
            contentStart,
            contentEnd,
            ...(node.contentNavigation === undefined
              ? {}
              : { contentNavigation: node.contentNavigation }),
            ...(node.compositionScope === undefined
              ? {}
              : { compositionScope: node.compositionScope }),
            ...(node.nodeSelection === undefined
              ? {}
              : { nodeSelection: node.nodeSelection }),
            ...(node.ownerSelection === undefined
              ? {}
              : { ownerSelection: node.ownerSelection }),
            ...(node.pointerSelection === undefined
              ? {}
              : { pointerSelection: node.pointerSelection }),
          });
        }
        break;
      }
      case "atom":
      case "unsupported": {
        const ownerStart = accumulator.offset;
        const transient =
          node.kind === "atom"
            ? resolveTransientOwner(
                inheritedTransient,
                node.key,
                node.transientStyle,
                node.transientScope,
                node.visual?.some(
                  (part) => part.transientStyle !== undefined,
                ) === true,
              )
            : inheritedTransient;
        const ownerTransient =
          transient?.scope === "owner" ? transient : inheritedTransient;
        const ownerChromeGeometry =
          transient?.scope === "owner"
            ? (inheritedChromeGeometry ?? "tight")
            : inheritedChromeGeometry;
        if (node.kind === "atom")
          appendDecorations(
            node.decorations?.before,
            node.key,
            inheritedTextStyleLayers,
            inheritedPaintStyle,
            ownerChromeGeometry,
            inheritedChromeOwnerKey,
            ownerTransient,
            accumulator,
          );
        const text =
          node.kind === "atom"
            ? node.visual === undefined
              ? (node.text ?? "\uFFFC")
              : atomVisualFallbackText(node.visual)
            : node.message;
        const start = accumulator.offset;
        accumulator.textParts.push(text);
        accumulator.offset += text.length;
        accumulator.sourceRanges.push({
          key: node.key,
          type: "element",
          start,
          end: accumulator.offset,
          sourceStart: 0,
          sourceEnd: text.length,
          mapping: "identity",
        });
        if (node.kind === "atom") {
          const textStyle = mergeCanvasTextStyleLayers(
            ...inheritedTextStyleLayers,
            node.textStyle,
          );
          const paintStyle = mergeCanvasChromeStyleLayers(
            inheritedPaintStyle,
            node.paintStyle,
          );
          const visual =
            node.visual === undefined
              ? undefined
              : Object.freeze(
                  node.visual.map((part) => {
                    const transientStyle = mergeTransientStyleValues(
                      transient?.style,
                      part.transientStyle,
                    );
                    const partTextStyle =
                      part.kind === "vector"
                        ? undefined
                        : mergeCanvasTextStyleLayers(textStyle, part.textStyle);
                    return Object.freeze({
                      ...part,
                      ...(partTextStyle === undefined
                        ? {}
                        : { textStyle: partTextStyle }),
                      ...(transientStyle === undefined
                        ? {}
                        : { transientStyle }),
                    });
                  }),
                );
          accumulator.atomRuns.push({
            key: node.key,
            start,
            end: accumulator.offset,
            ...(node.width === undefined ? {} : { width: node.width }),
            ...(node.height === undefined ? {} : { height: node.height }),
            ...(node.relativeSize === undefined
              ? {}
              : { relativeSize: node.relativeSize }),
            ...(textStyle === undefined ? {} : { textStyle }),
            ...(paintStyle === undefined ? {} : { paintStyle }),
            ...transientRunFields(transient),
            ...(transient?.scope === undefined
              ? {}
              : { transientScope: transient.scope }),
            ...(node.flowStyle === undefined
              ? {}
              : { flowStyle: node.flowStyle }),
            ...(visual === undefined ? {} : { visual }),
            ...(node.ownerSelection === undefined
              ? {}
              : { ownerSelection: node.ownerSelection }),
            ...(node.interaction === undefined
              ? {}
              : { interaction: node.interaction }),
            ...(node.resize === undefined ? {} : { resize: node.resize }),
            ...(node.interactionStyle === undefined
              ? {}
              : { interactionStyle: node.interactionStyle }),
            ...(node.domOverlay === undefined
              ? {}
              : { domOverlay: node.domOverlay }),
          });
          const contentEnd = accumulator.offset;
          appendDecorations(
            node.decorations?.after,
            node.key,
            inheritedTextStyleLayers,
            inheritedPaintStyle,
            ownerChromeGeometry,
            inheritedChromeOwnerKey,
            ownerTransient,
            accumulator,
          );
          if (
            node.ownerSelection === "whole" &&
            node.decorations !== undefined
          ) {
            accumulator.nodeSelectionRuns.push({
              key: node.key,
              start: ownerStart,
              end: accumulator.offset,
              contentStart: start,
              contentEnd,
              ownerSelection: "whole",
            });
          }
          if (node.formattingContext !== undefined) {
            const parentKey = accumulator.formattingStack.at(-1);
            accumulator.inlineFormattingRuns.push({
              key: node.key,
              start: ownerStart,
              end: accumulator.offset,
              ...node.formattingContext,
              ...(parentKey === undefined ? {} : { parentKey }),
            });
          }
        }
        break;
      }
      case "block":
      case "block-container":
      case "block-grid":
        break;
    }
  }
}

function atomVisualFallbackText(visual: readonly CanvasAtomVisual[]): string {
  return visual
    .map((part) =>
      part.kind === "text"
        ? (part.fallbackText ?? part.text)
        : part.kind === "image"
          ? part.alt || "\uFFFC"
          : part.fallbackText,
    )
    .join("");
}

function appendDecorations(
  decorations: readonly CanvasInlineDecoration[] | undefined,
  inlineOwnerKey: string,
  inheritedTextStyleLayers: readonly CanvasTextStyle[],
  inheritedPaintStyle: CanvasChromeStyle | undefined,
  inheritedChromeGeometry: CanvasInlineChromeGeometry | undefined,
  inheritedChromeOwnerKey: string | undefined,
  inheritedTransient: InheritedTransientStyle | undefined,
  accumulator: InlineAccumulator,
): void {
  for (const decoration of decorations ?? []) {
    const paintStyle =
      decoration.chromeStyle === undefined
        ? inheritedPaintStyle
        : mergeCanvasChromeStyleLayers(
            inheritedPaintStyle,
            decoration.chromeStyle,
          );
    const chromeOwnerKey =
      decoration.chromeStyle === undefined
        ? inheritedChromeOwnerKey
        : inlineOwnerKey;
    const chromeGeometry = decoration.chromeGeometry ?? inheritedChromeGeometry;
    const start = accumulator.offset;
    accumulator.textParts.push(decoration.text);
    accumulator.offset += decoration.text.length;
    const end = accumulator.offset;
    accumulator.sourceRanges.push(
      decoration.source.type === "text"
        ? {
            key: decoration.source.key,
            type: "text",
            start,
            end,
            sourceStart: decoration.source.offset,
            sourceEnd: decoration.source.offset,
            mapping: "anchor",
          }
        : {
            key: decoration.source.key,
            type: "element",
            start,
            end,
            sourceStart: 0,
            sourceEnd: 0,
            mapping: "node-boundary",
            boundaryEdge: decoration.source.edge,
          },
    );
    if (decoration.source.type === "node-boundary") {
      if (decoration.caret === undefined) {
        throw new Error(
          `Canvas node-boundary decoration ${decoration.id} is missing its explicit caret policy`,
        );
      }
      accumulator.inlineDecorationCaretRuns.push(
        Object.freeze({
          ownerKey: inlineOwnerKey,
          boundaryKey: decoration.source.key,
          partId: decoration.id,
          start,
          end,
          caret: decoration.caret,
          ...(decoration.interaction === undefined
            ? {}
            : { interaction: decoration.interaction }),
        }),
      );
    }
    if (decoration.visual !== undefined) {
      accumulator.atomRuns.push({
        key: JSON.stringify([inlineOwnerKey, "decoration", decoration.id]),
        sourceFree: true,
        start,
        end,
        visual: decoration.visual,
        ...(paintStyle === undefined ? {} : { paintStyle }),
      });
      continue;
    }
    accumulator.textRuns.push({
      key: decoration.source.key,
      start,
      end,
      ...textStyleRunFields(inheritedTextStyleLayers, decoration.paintStyle),
      ...chromeRunFields(paintStyle, chromeGeometry),
      ...(chromeOwnerKey === undefined ? {} : { chromeOwnerKey }),
      ...transientRunFields(inheritedTransient),
    });
  }
}

interface InheritedTransientStyle {
  readonly key: string;
  readonly style: CanvasTransientTextStyle | undefined;
  readonly scope?: "owner";
}

function resolveTransientOwner(
  inherited: InheritedTransientStyle | undefined,
  key: string,
  style: CanvasTransientTextStyle | undefined,
  scope: "owner" | undefined,
  hasVisualStyle = false,
): InheritedTransientStyle | undefined {
  if (scope === undefined && style === undefined && !hasVisualStyle)
    return inherited;
  const resolvedScope = scope ?? inherited?.scope;
  return {
    key:
      scope === "owner"
        ? key
        : inherited?.scope === "owner"
          ? inherited.key
          : key,
    style: mergeTransientStyleValues(inherited?.style, style),
    ...(resolvedScope === undefined ? {} : { scope: resolvedScope }),
  };
}

function transientRunFields(transient: InheritedTransientStyle | undefined): {
  readonly transientKey?: string;
  readonly transientStyle?: CanvasTransientTextStyle;
} {
  if (transient === undefined) {
    return {};
  }
  return {
    transientKey: transient.key,
    ...(transient.style === undefined
      ? {}
      : { transientStyle: transient.style }),
  };
}

function mergeTransientStyleValues(
  inherited: CanvasTransientTextStyle | undefined,
  own: CanvasTransientTextStyle | undefined,
): CanvasTransientTextStyle | undefined {
  if (inherited === undefined) {
    return own;
  }
  if (own === undefined) {
    return inherited;
  }
  const hover = mergeCanvasChromeStyleLayers(inherited.hover, own.hover);
  const pressed = mergeCanvasChromeStyleLayers(inherited.pressed, own.pressed);
  return Object.freeze({
    ...(hover === undefined ? {} : { hover }),
    ...(pressed === undefined ? {} : { pressed }),
  });
}

function textStyleRunFields(
  inherited: readonly CanvasTextStyle[],
  own: CanvasTextStyle | undefined,
): { readonly textStyleLayers?: readonly CanvasTextStyle[] } {
  const value = appendTextStyleLayer(inherited, own);
  return value.length === 0 ? {} : { textStyleLayers: value };
}

function appendTextStyleLayer(
  inherited: readonly CanvasTextStyle[],
  own: CanvasTextStyle | undefined,
): readonly CanvasTextStyle[] {
  return own === undefined ? inherited : Object.freeze([...inherited, own]);
}

function chromeRunFields(
  style: CanvasChromeStyle | undefined,
  geometry: CanvasInlineChromeGeometry | undefined,
): {
  readonly chromeStyle?: CanvasChromeStyle;
  readonly chromeGeometry?: CanvasInlineChromeGeometry;
} {
  return {
    ...(style === undefined ? {} : { chromeStyle: style }),
    ...(geometry === undefined ? {} : { chromeGeometry: geometry }),
  };
}
