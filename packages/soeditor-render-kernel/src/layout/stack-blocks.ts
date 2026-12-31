import {
  type BlockAtomRun,
  type BlockInlineFormattingRun,
  type BlockLayout,
  type BlockGridLayout,
  type BlockTextRun,
  type DocumentLayout,
  type FlowLayoutArtifact,
  type LayoutOptions,
  type UnpositionedBlock,
} from "./types.js";
import { createBlockFlowIndex } from "./flow-index.js";
import {
  canvasBlockHorizontalInsets,
  createBlockBoxGeometry,
  intrinsicBlockContentHeight,
  intrinsicParagraphTopInset,
  translateBlockBoxGeometry,
} from "./block-box.js";
import { layoutBlockParagraph } from "./inline-formatting-layout.js";
import { createBandParagraphGeometry } from "./paragraph-band-geometry.js";
import type { ParagraphIntrinsicLayout } from "./paragraph-intrinsic-layout.js";
import type { ParagraphLayoutResource } from "./paragraph-resource.js";
import { translateBlockGridLayout } from "./translate-layout.js";

const MIN_WRAP_COLUMN_WIDTH = 48;

interface ActiveFloatExclusion {
  readonly side: "left" | "right";
  readonly width: number;
  readonly bottomY: number;
}

type StackBlocksOptions = Pick<
  LayoutOptions,
  | "contentWidth"
  | "padding"
  | "lineHeight"
  | "blockGap"
  | "textStyle"
  | "paragraphStyle"
> &
  Partial<Pick<LayoutOptions, "graphicsProvider" | "paragraphArtifacts">>;

/**
 * Stack unpositioned blocks into one flow-local layout artifact.
 * Single owner of vertical gap / padding / float-wrap math (formal + draft share this).
 */
export function stackBlocks(
  blocks: readonly UnpositionedBlock[],
  options: StackBlocksOptions,
  previous?: {
    readonly layout: DocumentLayout;
  },
): FlowLayoutArtifact {
  const { contentWidth, padding, lineHeight, blockGap } = options;
  let y = padding;
  let floatMaxBottom = padding;
  const activeFloats: ActiveFloatExclusion[] = [];
  const positioned: BlockLayout[] = [];

  const pruneFloats = (currentY: number): void => {
    for (let i = activeFloats.length - 1; i >= 0; i -= 1) {
      if (activeFloats[i]!.bottomY <= currentY + 0.5) {
        activeFloats.splice(i, 1);
      }
    }
  };
  const clearFloats = (currentY: number): number => {
    let nextY = currentY;
    for (const exclusion of activeFloats) {
      nextY = Math.max(nextY, exclusion.bottomY);
    }
    activeFloats.length = 0;
    return nextY;
  };
  const activeInsets = (): {
    left: number;
    right: number;
    maxBottom: number;
  } => {
    let left = 0;
    let right = 0;
    let maxBottom = y;
    for (const exclusion of activeFloats) {
      if (exclusion.side === "left") left = Math.max(left, exclusion.width);
      else right = Math.max(right, exclusion.width);
      maxBottom = Math.max(maxBottom, exclusion.bottomY);
    }
    return { left, right, maxBottom };
  };

  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex]!;
    const followingGap = blockIndex + 1 < blocks.length ? blockGap : 0;
    pruneFloats(y);

    if (block.float !== undefined) {
      const floatWidth = block.box.marginBox.width;
      const insets = activeInsets();
      const sameSideOccupied = activeFloats.some(
        (exclusion) => exclusion.side === block.float!.side,
      );
      if (
        sameSideOccupied ||
        (activeFloats.length > 0 &&
          insets.left + insets.right + floatWidth > contentWidth)
      ) {
        y = clearFloats(y);
      }
      const floatX =
        block.float.side === "left"
          ? padding + (block.indent ?? 0)
          : padding + Math.max(0, contentWidth - floatWidth);
      const box = translateBlockBoxGeometry(block.box, floatX, y);
      const grid = positionBlockGrid(block, box);
      positioned.push(
        Object.freeze({
          key: block.key,
          type: block.type,
          text: block.text,
          lines: Object.freeze([]),
          box,
          textNodeKeys: block.textNodeKeys,
          textNodeRanges: block.textNodeRanges,
          ...(block.sourceRanges === undefined
            ? {}
            : { sourceRanges: block.sourceRanges }),
          ...(grid === undefined ? {} : { grid }),
          ...(block.structuralContainer === undefined
            ? {}
            : { structuralContainer: true as const }),
          float: block.float,
          ...(block.flowUnitKey === undefined
            ? {}
            : { flowUnitKey: block.flowUnitKey }),
          ...(block.containerPath === undefined
            ? {}
            : { containerPath: block.containerPath }),
          intrinsic: block,
        }),
      );
      const floatBottom = y + box.marginBox.height;
      floatMaxBottom = Math.max(floatMaxBottom, floatBottom);
      activeFloats.push({
        side: block.float.side,
        width: floatWidth + block.float.gap,
        bottomY: floatBottom + blockGap,
      });
      continue;
    }

    const previousBlock = previous?.layout.blocks[blockIndex];
    if (
      activeFloats.length === 0 &&
      previousBlock?.floatWrapped !== true &&
      previousBlock?.intrinsic === block &&
      previousBlock?.key === block.key &&
      previousBlock.box.marginBox.y === y
    ) {
      positioned.push(previousBlock);
      y = y + previousBlock.box.marginBox.height + followingGap;
      continue;
    }

    const indent = block.indent ?? 0;
    let activeParagraph = block.paragraph;
    let activeParagraphResource = block.paragraphResource;
    let activeUnpositionedBox = block.box;
    let floatWrapped = false;

    if (activeFloats.length > 0) {
      const insets = activeInsets();
      const boxHorizontalInsets = canvasBlockHorizontalInsets(block.box.style);
      const fullContentWidth = Math.max(
        0,
        contentWidth - indent - boxHorizontalInsets,
      );
      const narrowWidth = fullContentWidth - insets.left - insets.right;
      const topInset =
        block.box.style.margin.top +
        (block.box.style.border.top?.width ?? 0) +
        block.box.style.padding.top;
      const overlapHeight = insets.maxBottom - y - topInset;
      const canWrap =
        block.paragraph !== undefined &&
        block.grid === undefined &&
        block.structuralContainer !== true &&
        block.explicitContentHeight === undefined &&
        block.marker === undefined &&
        options.graphicsProvider !== undefined &&
        options.paragraphArtifacts !== undefined &&
        narrowWidth >= MIN_WRAP_COLUMN_WIDTH &&
        overlapHeight > 0;
      if (!canWrap) {
        y = clearFloats(y);
      } else {
        const wrapped = layoutFloatWrappedParagraph(
          block,
          options as LayoutOptions,
          fullContentWidth,
          narrowWidth,
          insets.left,
          overlapHeight,
        );
        activeParagraph = wrapped.paragraph;
        activeParagraphResource = wrapped.resource;
        activeUnpositionedBox = createBlockBoxGeometry(
          block.box.style,
          fullContentWidth,
          intrinsicBlockContentHeight(
            { paragraph: wrapped.paragraph },
            lineHeight,
          ),
        );
        floatWrapped = true;
      }
    }

    const box = translateBlockBoxGeometry(
      activeUnpositionedBox,
      padding + indent,
      y,
    );
    const paragraphTopInset =
      activeParagraph === undefined
        ? 0
        : intrinsicParagraphTopInset(activeParagraph);
    const paragraphOrigin = Object.freeze({
      x: box.contentBox.x,
      y: box.contentBox.y + paragraphTopInset,
    });
    const lines = Object.freeze(
      (activeParagraph?.flowLines ?? []).map((flowLine) => {
        const line = activeParagraph!.lines[flowLine.lineIndex];
        if (line === undefined) {
          throw new Error(
            `Canvas paragraph ${activeParagraph!.id} has no native line ${flowLine.lineIndex.toString()}`,
          );
        }
        return Object.freeze({
          paragraphId: line.paragraphId,
          fontRevision: line.fontRevision,
          lineIndex: line.lineIndex,
          text: block.text.slice(line.sourceStart, line.sourceEnd),
          x: box.contentBox.x + flowLine.rect.x,
          y: box.contentBox.y + flowLine.rect.y,
          width: flowLine.rect.width,
          height: flowLine.rect.height,
          nativeRect: Object.freeze({
            x: paragraphOrigin.x + line.rect.x,
            y: paragraphOrigin.y + line.rect.y,
            width: line.rect.width,
            height: line.rect.height,
          }),
          ascent: line.ascent,
          descent: line.descent,
          baseline: paragraphOrigin.y + line.baseline,
          nativeAscent: line.ascent,
          nativeDescent: line.descent,
          nativeBaseline: paragraphOrigin.y + line.baseline,
          startOffset: line.sourceStart,
          displayEnd: line.sourceEnd,
          endExcludingWhitespace: line.sourceEndExcludingWhitespace,
          endOffset: line.sourceEndIncludingNewline,
          hardBreak: line.hardBreak,
        });
      }),
    );
    const visualLines =
      activeParagraph?.inlineContexts === undefined
        ? undefined
        : Object.freeze(
            activeParagraph.lines.map((line) => {
              const flowLine = lines.find(
                (candidate) => candidate.lineIndex === line.lineIndex,
              );
              if (flowLine !== undefined) return flowLine;
              const nativeRect = Object.freeze({
                x: paragraphOrigin.x + line.rect.x,
                y: paragraphOrigin.y + line.rect.y,
                width: line.rect.width,
                height: line.rect.height,
              });
              return Object.freeze({
                paragraphId: line.paragraphId,
                fontRevision: line.fontRevision,
                lineIndex: line.lineIndex,
                text: block.text.slice(line.sourceStart, line.sourceEnd),
                x: nativeRect.x,
                y: nativeRect.y,
                width: nativeRect.width,
                height: nativeRect.height,
                nativeRect,
                ascent: line.ascent,
                descent: line.descent,
                baseline: paragraphOrigin.y + line.baseline,
                nativeAscent: line.ascent,
                nativeDescent: line.descent,
                nativeBaseline: paragraphOrigin.y + line.baseline,
                startOffset: line.sourceStart,
                displayEnd: line.sourceEnd,
                endExcludingWhitespace: line.sourceEndExcludingWhitespace,
                endOffset: line.sourceEndIncludingNewline,
                hardBreak: line.hardBreak,
              });
            }),
          );
    const height = box.marginBox.height;
    const atomRuns = (block.atomRuns ?? []).map((atom) => {
      const placeholder = activeParagraph?.placeholders.find(
        (candidate) => candidate.id === atom.key,
      );
      if (placeholder === undefined) {
        throw new Error(
          `Canvas atom ${atom.key} has no paragraph placeholder geometry`,
        );
      }
      const width = atom.width ?? atom.visualLayout.width;
      const height = atom.height ?? atom.visualLayout.height;
      const availableAlignmentSpace = Math.max(
        0,
        placeholder.rect.width - width,
      );
      const logicalAlignment = atom.flowStyle?.alignment ?? "start";
      const alignment =
        logicalAlignment === "center" || atom.flowDirection !== "rtl"
          ? logicalAlignment
          : logicalAlignment === "start"
            ? "end"
            : "start";
      const alignmentOffset =
        atom.flowStyle?.textWrap !== "break-text" || alignment === "start"
          ? 0
          : alignment === "center"
            ? availableAlignmentSpace / 2
            : availableAlignmentSpace;
      const rect = Object.freeze({
        x: paragraphOrigin.x + placeholder.rect.x + alignmentOffset,
        y:
          paragraphOrigin.y +
          placeholder.rect.y +
          Math.max(0, (placeholder.rect.height - height) / 2),
        width,
        height,
      });
      return Object.freeze({
        ...atom,
        rect,
        visualOrigin: Object.freeze({
          x: rect.x,
          y: rect.y + (rect.height - atom.visualLayout.height) / 2,
        }),
      });
    });
    const grid = positionBlockGrid(block, box);
    positioned.push(
      Object.freeze({
        key: block.key,
        type: block.type,
        text: block.text,
        ...(activeParagraph === undefined
          ? {}
          : {
              paragraph: activeParagraph,
              paragraphOrigin,
              paragraphResource: activeParagraphResource!,
            }),
        lines,
        ...(visualLines === undefined ? {} : { visualLines }),
        box,
        textNodeKeys: block.textNodeKeys,
        textNodeRanges: block.textNodeRanges,
        ...(block.sourceRanges === undefined
          ? {}
          : { sourceRanges: block.sourceRanges }),
        ...(block.textRuns === undefined ? {} : { textRuns: block.textRuns }),
        ...(block.inlineDecorationCaretRuns === undefined
          ? {}
          : { inlineDecorationCaretRuns: block.inlineDecorationCaretRuns }),
        ...(block.inlineContentCaretRuns === undefined
          ? {}
          : { inlineContentCaretRuns: block.inlineContentCaretRuns }),
        ...(block.inlineFormattingRuns === undefined
          ? {}
          : { inlineFormattingRuns: block.inlineFormattingRuns }),
        ...(block.nodeSelectionRuns === undefined
          ? {}
          : { nodeSelectionRuns: block.nodeSelectionRuns }),
        ...(block.inlineOwnerRuns === undefined
          ? {}
          : { inlineOwnerRuns: block.inlineOwnerRuns }),
        ...(block.inlineContentNavigationRuns === undefined
          ? {}
          : { inlineContentNavigationRuns: block.inlineContentNavigationRuns }),
        ...(atomRuns.length === 0 ? {} : { atomRuns: Object.freeze(atomRuns) }),
        ...(indent === 0 ? {} : { indent }),
        ...(block.marker === undefined
          ? {}
          : {
              marker: positionMarker(
                block.marker,
                box.contentBox.x,
                box.contentBox.y,
                lineHeight,
              ),
            }),
        ...(grid === undefined ? {} : { grid }),
        ...(block.structuralContainer === undefined
          ? {}
          : { structuralContainer: true as const }),
        ...(floatWrapped ? { floatWrapped: true as const } : {}),
        ...(block.flowUnitKey === undefined
          ? {}
          : { flowUnitKey: block.flowUnitKey }),
        ...(block.containerPath === undefined
          ? {}
          : { containerPath: block.containerPath }),
        intrinsic: block,
      }),
    );
    y = y + height + followingGap;
  }

  const contentBottom = Math.max(y - padding, floatMaxBottom - padding);
  const height = stackedFlowBlockSize(contentBottom, padding, lineHeight);
  const baseWidth = contentWidth + padding * 2;
  const paintedRight = positioned.reduce((right, block) => {
    let next = Math.max(
      right,
      block.box.marginBox.x + block.box.marginBox.width,
    );
    for (const line of block.visualLines ?? block.lines) {
      next = Math.max(next, line.x + line.width);
    }
    if (
      block.paragraph?.inlineContexts !== undefined &&
      block.paragraphOrigin !== undefined
    ) {
      next = Math.max(
        next,
        block.paragraphOrigin.x +
          block.paragraph.paintBounds.x +
          block.paragraph.paintBounds.width,
      );
    }
    for (const atom of block.atomRuns ?? []) {
      next = Math.max(next, atom.rect.x + atom.rect.width);
      next = Math.max(next, atom.visualOrigin.x + atom.visualLayout.width);
    }
    if (block.marker !== undefined) {
      next = Math.max(next, block.marker.rect.x + block.marker.rect.width);
    }
    for (const cell of block.grid?.cells ?? []) {
      next = Math.max(next, cell.rect.x + cell.rect.width);
    }
    return next;
  }, 0);

  return Object.freeze({
    coordinateSpace: "flow-local" as const,
    contentWidth,
    // Unbreakable graphemes and explicit-width atoms may exceed the requested
    // content column. Surface geometry must include the real paint extent so
    // zoom/backing-store sizing cannot crop them.
    width: Math.max(baseWidth, paintedRight + padding),
    height,
    blocks: Object.freeze(positioned),
    blockIndex: createBlockFlowIndex(positioned),
    padding,
    lineHeight,
    blockGap,
    textStyle: options.textStyle,
    ...(options.paragraphStyle === undefined
      ? {}
      : { paragraphStyle: options.paragraphStyle }),
  });
}

/**
 * Block size of one padded stacked flow. A flow never collapses below one
 * line box; grid row sizing and grid fragmentation share this single rule.
 */
export function stackedFlowBlockSize(
  contentBlockSize: number,
  padding: number,
  lineHeight: number,
): number {
  return Math.max(lineHeight, contentBlockSize) + padding * 2;
}

function positionMarker(
  marker: NonNullable<UnpositionedBlock["marker"]>,
  paragraphX: number,
  blockY: number,
  lineHeight: number,
): NonNullable<BlockLayout["marker"]> {
  const topInset = intrinsicParagraphTopInset(marker.paragraph);
  const x = paragraphX - marker.gap - marker.width;
  return Object.freeze({
    text: marker.text,
    ...(marker.textStyle === undefined ? {} : { textStyle: marker.textStyle }),
    rect: Object.freeze({
      x,
      y: blockY,
      width: marker.width,
      height: Math.max(
        lineHeight,
        topInset + marker.paragraph.height,
        marker.visual?.height ?? 0,
      ),
    }),
    paragraph: marker.paragraph,
    paragraphOrigin: Object.freeze({
      x,
      y: blockY + topInset,
    }),
    paragraphResource: marker.paragraphResource,
    ...(marker.visual === undefined ? {} : { visual: marker.visual }),
    ...(marker.interaction === undefined
      ? {}
      : { interaction: marker.interaction }),
  });
}

function positionBlockGrid(
  block: UnpositionedBlock,
  box: BlockLayout["box"],
): BlockGridLayout | undefined {
  if (block.grid === undefined) return undefined;
  return translateBlockGridLayout(
    Object.freeze({
      width: block.grid.width,
      ...(block.grid.inlineViewportWidth === undefined
        ? {}
        : { inlineViewportWidth: block.grid.inlineViewportWidth }),
      height: block.grid.height,
      columnOffsets: block.grid.columnOffsets,
      rowOffsets: block.grid.rowOffsets,
      cells: Object.freeze(
        block.grid.cells.map((cell) =>
          Object.freeze({
            source: cell.source,
            rect: cell.rect,
            contentRect: cell.contentRect,
            blocks: cell.blocks,
          }),
        ),
      ),
      ...(block.grid.borderColor === undefined
        ? {}
        : { borderColor: block.grid.borderColor }),
      ...(block.grid.borderWidth === undefined
        ? {}
        : { borderWidth: block.grid.borderWidth }),
      ...(block.grid.selectionCommand === undefined
        ? {}
        : { selectionCommand: block.grid.selectionCommand }),
      ...(block.grid.controls === undefined
        ? {}
        : { controls: block.grid.controls }),
      ...(block.grid.resize === undefined ? {} : { resize: block.grid.resize }),
      ...(block.grid.interactionStyle === undefined
        ? {}
        : { interactionStyle: block.grid.interactionStyle }),
      ...(block.grid.forcedBreakBeforeRows === undefined
        ? {}
        : {
            forcedBreakBeforeRows: block.grid.forcedBreakBeforeRows,
          }),
      minimumRowHeights: block.grid.minimumRowHeights,
      cellPadding: block.grid.cellPadding,
      ...(block.grid.rowFragmentation === undefined
        ? {}
        : { rowFragmentation: block.grid.rowFragmentation }),
      ...(block.grid.continuationPrefixRows === undefined
        ? {}
        : {
            continuationPrefixRows: block.grid.continuationPrefixRows,
          }),
    }) satisfies BlockGridLayout,
    box.contentBox.x,
    box.contentBox.y,
  );
}

function layoutFloatWrappedParagraph(
  block: UnpositionedBlock,
  options: LayoutOptions,
  fullContentWidth: number,
  narrowWidth: number,
  leftInset: number,
  overlapHeight: number,
): {
  readonly paragraph: ParagraphIntrinsicLayout;
  readonly resource: ParagraphLayoutResource;
} {
  const blockOptions: LayoutOptions = {
    ...options,
    contentWidth: narrowWidth,
    textStyle: block.paragraphTypography?.textStyle ?? options.textStyle,
    ...(block.paragraphTypography?.paragraphStyle === undefined
      ? {}
      : { paragraphStyle: block.paragraphTypography.paragraphStyle }),
  };
  const textRuns = block.textRuns ?? [];
  const atomRuns = block.atomRuns ?? [];
  const formattingRuns = block.inlineFormattingRuns ?? [];
  const narrowKey = `${block.key}:float-narrow:${Math.round(narrowWidth)}:${Math.round(leftInset)}`;
  const narrow = layoutBlockParagraph(
    narrowKey,
    block.text,
    textRuns,
    atomRuns,
    blockOptions,
    narrowWidth,
    undefined,
    true,
    formattingRuns,
  );

  let splitLineIndex = -1;
  for (let i = 0; i < narrow.paragraph.flowLines.length; i += 1) {
    if (narrow.paragraph.flowLines[i]!.rect.y >= overlapHeight) {
      splitLineIndex = i;
      break;
    }
  }

  let splitOffset = -1;
  if (splitLineIndex >= 1) {
    const line =
      narrow.paragraph.lines[
        narrow.paragraph.flowLines[splitLineIndex]!.lineIndex
      ];
    if (line !== undefined) {
      splitOffset = line.sourceStart;
      // Avoid splitting strictly inside an atomic placeholder or inline formatting context.
      for (const run of [...atomRuns, ...formattingRuns]) {
        if (run.start < splitOffset && splitOffset < run.end) {
          splitOffset = run.end;
        }
      }
    }
  }

  if (splitOffset <= 0 || splitOffset >= block.text.length) {
    const band = Object.freeze({
      start: 0,
      end: block.text.length,
      x: leftInset,
      y: 0,
      width: narrowWidth,
      paragraph: narrow.paragraph,
      paragraphResource: narrow.resource,
    });
    return {
      paragraph: createBandParagraphGeometry(
        `${block.key}:float`,
        block.text,
        fullContentWidth,
        [band],
      ),
      resource: narrow.resource,
    };
  }

  // Probe wrapper is replaced by the exact two-band composition.
  narrow.paragraph.dispose();

  const band1Text = block.text.slice(0, splitOffset);
  const band2Text = block.text.slice(splitOffset);
  const band1 = layoutBlockParagraph(
    `${block.key}:float-b1:${splitOffset}:${Math.round(narrowWidth)}`,
    band1Text,
    sliceTextRuns(textRuns, 0, splitOffset),
    sliceAtomRuns(atomRuns, 0, splitOffset),
    blockOptions,
    narrowWidth,
    undefined,
    true,
    sliceFormattingRuns(formattingRuns, 0, splitOffset),
  );
  const band2Options: LayoutOptions = {
    ...blockOptions,
    contentWidth: fullContentWidth,
  };
  const band2 = layoutBlockParagraph(
    `${block.key}:float-b2:${splitOffset}:${Math.round(fullContentWidth)}`,
    band2Text,
    sliceTextRuns(textRuns, splitOffset, block.text.length),
    sliceAtomRuns(atomRuns, splitOffset, block.text.length),
    band2Options,
    fullContentWidth,
    undefined,
    true,
    sliceFormattingRuns(formattingRuns, splitOffset, block.text.length),
  );

  const combined = createBandParagraphGeometry(
    `${block.key}:float`,
    block.text,
    fullContentWidth,
    [
      Object.freeze({
        start: 0,
        end: splitOffset,
        x: leftInset,
        y: 0,
        width: narrowWidth,
        paragraph: band1.paragraph,
        paragraphResource: band1.resource,
      }),
      Object.freeze({
        start: splitOffset,
        end: block.text.length,
        x: 0,
        y: band1.paragraph.flowHeight,
        width: fullContentWidth,
        paragraph: band2.paragraph,
        paragraphResource: band2.resource,
      }),
    ],
  );
  return {
    paragraph: combined,
    resource: band1.resource,
  };
}

function sliceTextRuns(
  runs: readonly BlockTextRun[],
  start: number,
  end: number,
): readonly BlockTextRun[] {
  const result: BlockTextRun[] = [];
  for (const run of runs) {
    const s = Math.max(start, run.start);
    const e = Math.min(end, run.end);
    if (e <= s) continue;
    result.push(Object.freeze({ ...run, start: s - start, end: e - start }));
  }
  return result;
}

function sliceAtomRuns(
  runs: readonly BlockAtomRun[],
  start: number,
  end: number,
): readonly BlockAtomRun[] {
  const result: BlockAtomRun[] = [];
  for (const run of runs) {
    if (run.start < start || run.end > end) continue;
    result.push(
      Object.freeze({ ...run, start: run.start - start, end: run.end - start }),
    );
  }
  return result;
}

function sliceFormattingRuns(
  runs: readonly BlockInlineFormattingRun[],
  start: number,
  end: number,
): readonly BlockInlineFormattingRun[] {
  const result: BlockInlineFormattingRun[] = [];
  for (const run of runs) {
    if (run.start < start || run.end > end) continue;
    result.push(
      Object.freeze({ ...run, start: run.start - start, end: run.end - start }),
    );
  }
  return result;
}
