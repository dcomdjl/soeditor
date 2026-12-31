import type { LayoutRect } from "../shared/geometry.js";
import type { CanvasTargetDecoration } from "../composition/types.js";
import {
  atomVisualInteractionTransientKey,
  type AtomVisualGridIntrinsicLayout,
} from "../layout/atom-visual-intrinsic-layout.js";
import type {
  BlockAtomLayout,
  BlockLayout,
  BlockTextRun,
} from "../layout/types.js";
import { emptyParagraphFormattingContextRect } from "../layout/inline-formatting-geometry.js";
import { caretRectForOffset } from "../layout/offset-geometry.js";
import type { CanvasChromeStyle } from "../style/types.js";
import { mergeCanvasChromeStyleLayers } from "../style/merge.js";
import {
  compileCanvasChromePaintOperations,
  type CanvasChromePaintPhase,
} from "./chrome.js";
import { compileCanvasVectorPaintOperations } from "./vector.js";
import {
  type CanvasNonTextDisplayCommand,
  type CanvasPrimitiveDisplayList,
  type CanvasTargetBackgroundDisplayCommand,
  createCanvasPrimitiveDisplayList,
} from "./target-display-list.js";
import { markerVisualRect } from "./marker-visual.js";
import type {
  CanvasPaintInteractionState,
  CanvasBlockGridSelectionSnapshot,
  CanvasDisplayListInput,
  CanvasPrimitiveDisplayListInput,
  CanvasSelectionSegment,
  CanvasSelectionSnapshot,
} from "./display-list-input.js";
import {
  selectionHighlightRects,
  textRangeChromeRects,
  unifyRectHeightsPerLine,
} from "./selection-geometry.js";
import {
  canvasBlocksForDamage,
  canvasBlocksForSourceRect,
  canvasFragmentIncludesBlockEnd,
  clipCanvasDamageToSource,
  mapCanvasDamageToTarget,
  mergeCanvasDamageBands,
} from "./display-list-damage.js";
import {
  canvasBlockGridOrigin,
  compileCollapsedGridBorders,
  type CanvasCollapsedGridBorderCell,
} from "./grid-border-display-list.js";

type PrimitivePass = "background" | "foreground" | "overlay";
type ContentChromePass = Exclude<PrimitivePass, "overlay">;
type DisplayListPaintOptions = CanvasPrimitiveDisplayListInput;

const DEFAULT_BLOCK_GRID_RESIZE_GUIDE_COLOR = "#2563eb";
const DEFAULT_BLOCK_GRID_SELECTION_BACKGROUND_COLOR = "rgba(37, 99, 235, 0.2)";

/**
 * Compile one non-text placement pass into explicit typed commands.
 *
 * DocumentLayout is consumed only here. The returned executor recipe contains
 * no layout, resolver, callback, DOM object, Canvas context or mutable Set.
 */
export function compileCanvasPrimitiveDisplayList(
  options: DisplayListPaintOptions,
): CanvasPrimitiveDisplayList {
  const scale = options.dpr * options.zoom;
  const { sourceRect, sourceToTargetMatrix, targetClip } = options;
  const sourceDamage =
    options.damage === undefined
      ? null
      : clipCanvasDamageToSource(options.damage, sourceRect);
  const sourcePaintDamage =
    sourceDamage === null
      ? null
      : mergeCanvasDamageBands(
          sourceDamage,
          sourceRect?.y ?? 0,
          sourceRect === undefined
            ? options.layout.height
            : sourceRect.y + sourceRect.height,
        );
  const blocks =
    sourceRect !== undefined
      ? canvasBlocksForSourceRect(
          options.layout,
          sourceRect,
          sourcePaintDamage,
          options.includePaintOverflow === true,
        )
      : sourcePaintDamage === null
        ? options.layout.blocks
        : canvasBlocksForDamage(options.layout, sourcePaintDamage);
  const commands: CanvasNonTextDisplayCommand[] = [];

  if (options.pass === "background") {
    for (const block of blocks) {
      compileBlockBackgroundTree(block, options.interactionState, commands);
    }
    for (const block of blocks) {
      compileBlockSelectionTree(block, options, commands);
    }
  } else if (options.pass === "foreground") {
    for (const block of blocks) {
      compileBlockForegroundTree(block, options, commands);
    }
  } else {
    for (const block of blocks) {
      compileBlockOverlayTree(block, options, commands);
    }
    if (options.gridResizePreview !== null) {
      for (const block of blocks) {
        if (
          compileBlockGridResizePreview(
            block,
            options.gridResizePreview,
            commands,
          )
        ) {
          break;
        }
      }
    }
    if (options.showCaret && options.caret !== null) {
      pushFillRect(
        commands,
        options.caret,
        options.color,
        Math.max(1, options.caret.width),
      );
    }
    compileTransientRangeCarets(blocks, options, commands);
  }

  return createCanvasPrimitiveDisplayList({
    kind: "canvas-primitive-display-list",
    pass: options.pass,
    scale,
    ...(sourceRect === undefined ? {} : { sourceRect }),
    ...(sourceToTargetMatrix === undefined ? {} : { sourceToTargetMatrix }),
    ...(targetClip === undefined ? {} : { targetClip }),
    commands: Object.freeze(commands),
  });
}

/**
 * Compile the target clear/fill performed before placement passes.
 *
 * Partial damage remains target-local. The executor upgrades it to a complete
 * clear whenever the backing store had to be resized.
 */
export function compileCanvasTargetBackground(
  options: CanvasDisplayListInput & {
    readonly pass: "background";
    readonly border?: NonNullable<
      CanvasTargetBackgroundDisplayCommand["border"]
    >;
    readonly decorations?: readonly CanvasTargetDecoration[];
  },
): Omit<CanvasTargetBackgroundDisplayCommand, "kind" | "pass" | "zOrder"> {
  const scale = options.dpr * options.zoom;
  const width = options.cssWidth / options.zoom + 1;
  const height = options.cssHeight / options.zoom + 1;
  const sourceRect = options.sourceRect;
  const sourceDamage =
    options.damage === undefined
      ? null
      : options.includePaintOverflow === true
        ? Object.freeze([...options.damage])
        : clipCanvasDamageToSource(options.damage, sourceRect);
  const sourcePaintDamage =
    sourceDamage === null
      ? null
      : mergeCanvasDamageBands(
          sourceDamage,
          options.includePaintOverflow === true
            ? Number.NEGATIVE_INFINITY
            : (sourceRect?.y ?? 0),
          options.includePaintOverflow === true
            ? Number.POSITIVE_INFINITY
            : sourceRect === undefined
              ? height
              : sourceRect.y + sourceRect.height,
        );
  const targetDamage =
    sourcePaintDamage === null
      ? null
      : mapCanvasDamageToTarget(
          sourcePaintDamage,
          options.sourceToTargetMatrix,
        );
  return Object.freeze({
    scale,
    width,
    height,
    background: options.background,
    ...(options.border === undefined ? {} : { border: options.border }),
    ...(options.decorations === undefined
      ? {}
      : { decorations: options.decorations }),
    ...(targetDamage === null
      ? {}
      : {
          damage: Object.freeze(
            targetDamage.map((rect) =>
              Object.freeze({
                x: 0,
                y: rect.y,
                width,
                height: rect.height,
              }),
            ),
          ),
        }),
  });
}

function compileBlockBackgroundTree(
  block: BlockLayout,
  interactionState: CanvasPaintInteractionState | undefined,
  commands: CanvasNonTextDisplayCommand[],
  ancestorClip?: LayoutRect,
): void {
  const fragmentClip = intersectOptionalClips(
    ancestorClip,
    block.box.fragmentPaint?.clipRect,
  );
  compileBlockBoxBackground(block, commands, fragmentClip);
  const contentClip = intersectOptionalClips(
    fragmentClip,
    block.box.contentClip,
  );
  if (block.grid !== undefined) {
    for (const cell of block.grid.cells) {
      const cellClip = intersectOptionalClips(
        contentClip,
        cell.fragmentPaint?.clipRect,
      );
      const cellCommands: CanvasNonTextDisplayCommand[] = [];
      pushChrome(
        cellCommands,
        cell.fragmentPaint?.sourceRect ?? cell.rect,
        cell.source.chromeStyle,
        "background",
      );
      pushClippedCommands(commands, cellCommands, cellClip);
      for (const nested of cell.blocks) {
        compileBlockBackgroundTree(
          nested,
          interactionState,
          commands,
          cellClip,
        );
      }
    }
    return;
  }
  const contentCommands: CanvasNonTextDisplayCommand[] = [];
  compileTextRunChrome(block, interactionState, "background", contentCommands);
  compileMarker(block, interactionState, "background", contentCommands);
  compileBlockAtoms(block, interactionState, "background", contentCommands);
  pushClippedCommands(commands, contentCommands, contentClip);
}

function compileBlockSelectionTree(
  block: BlockLayout,
  options: DisplayListPaintOptions,
  commands: CanvasNonTextDisplayCommand[],
  ancestorClip?: LayoutRect,
  suppressRangeSelection = false,
): void {
  const fragmentClip = intersectOptionalClips(
    ancestorClip,
    block.box.fragmentPaint?.clipRect,
  );
  const contentClip = intersectOptionalClips(
    fragmentClip,
    block.box.contentClip,
  );
  const selectionCommands: CanvasNonTextDisplayCommand[] = [];
  let suppressDescendantRangeSelection = suppressRangeSelection;
  if (block.grid === undefined) {
    compileSelectionForBlock(
      block,
      options,
      selectionCommands,
      suppressRangeSelection,
    );
    pushClippedCommands(commands, selectionCommands, contentClip);
    return;
  }
  const coveredByRange =
    !suppressRangeSelection &&
    isGridCoveredByRangeSelection(block, options.selection);
  if (coveredByRange) {
    compileWholeGridRangeSelection(block, commands, contentClip);
    suppressDescendantRangeSelection = true;
  } else {
    compileBlockGridSelectionSelf(
      block,
      options.gridSelection,
      selectionCommands,
    );
    pushClippedCommands(commands, selectionCommands, contentClip);
  }
  for (const cell of block.grid.cells) {
    const cellClip = intersectOptionalClips(
      contentClip,
      cell.fragmentPaint?.clipRect,
    );
    for (const nested of cell.blocks) {
      compileBlockSelectionTree(
        nested,
        options,
        commands,
        cellClip,
        suppressDescendantRangeSelection,
      );
    }
  }
}

function compileBlockForegroundTree(
  block: BlockLayout,
  options: DisplayListPaintOptions,
  commands: CanvasNonTextDisplayCommand[],
  ancestorClip?: LayoutRect,
): void {
  const fragmentClip = intersectOptionalClips(
    ancestorClip,
    block.box.fragmentPaint?.clipRect,
  );
  const contentClip = intersectOptionalClips(
    fragmentClip,
    block.box.contentClip,
  );
  if (block.grid === undefined) {
    const contentCommands: CanvasNonTextDisplayCommand[] = [];
    compileTextRunChrome(
      block,
      options.interactionState,
      "foreground",
      contentCommands,
    );
    compileMarker(
      block,
      options.interactionState,
      "foreground",
      contentCommands,
    );
    compileBlockAtoms(
      block,
      options.interactionState,
      "foreground",
      contentCommands,
    );
    pushClippedCommands(commands, contentCommands, contentClip);
  } else {
    for (const cell of block.grid.cells) {
      const cellClip = intersectOptionalClips(
        contentClip,
        cell.fragmentPaint?.clipRect,
      );
      for (const nested of cell.blocks) {
        compileBlockForegroundTree(nested, options, commands, cellClip);
      }
    }
    const gridBorderCommands: CanvasNonTextDisplayCommand[] = [];
    compileBlockGridBordersSelf(block, gridBorderCommands);
    pushClippedCommands(commands, gridBorderCommands, contentClip);
  }
  compileBlockBoxBorders(block, commands, fragmentClip);
}

function compileBlockOverlayTree(
  block: BlockLayout,
  options: DisplayListPaintOptions,
  commands: CanvasNonTextDisplayCommand[],
  ancestorClip?: LayoutRect,
): void {
  const fragmentClip = intersectOptionalClips(
    ancestorClip,
    block.box.fragmentPaint?.clipRect,
  );
  const contentClip = intersectOptionalClips(
    fragmentClip,
    block.box.contentClip,
  );
  if (block.grid === undefined) {
    const overlayCommands: CanvasNonTextDisplayCommand[] = [];
    compilePreeditUnderline(block, options, overlayCommands);
    pushClippedCommands(commands, overlayCommands, contentClip);
    return;
  }
  for (const cell of block.grid.cells) {
    const cellClip = intersectOptionalClips(
      contentClip,
      cell.fragmentPaint?.clipRect,
    );
    for (const nested of cell.blocks) {
      compileBlockOverlayTree(nested, options, commands, cellClip);
    }
  }
}

function compileBlockBoxBackground(
  block: BlockLayout,
  commands: CanvasNonTextDisplayCommand[],
  ancestorClip: LayoutRect | undefined,
): void {
  const { style, borderBox } = block.box;
  if (style.background === undefined && style.boxShadows.length === 0) {
    return;
  }
  const boxCommands: CanvasNonTextDisplayCommand[] = [];
  pushChrome(
    boxCommands,
    block.box.fragmentPaint?.sourceRect ?? borderBox,
    Object.freeze({
      ...(style.background === undefined
        ? {}
        : { background: style.background }),
      borderRadius: style.borderRadius,
      boxShadows: style.boxShadows,
      opacity: style.opacity,
    }),
    "background",
  );
  pushClippedCommands(commands, boxCommands, ancestorClip);
}

function compileBlockBoxBorders(
  block: BlockLayout,
  commands: CanvasNonTextDisplayCommand[],
  ancestorClip: LayoutRect | undefined,
): void {
  const { border, borderRadius, opacity } = block.box.style;
  const fragmentPaint = block.box.fragmentPaint;
  for (const side of ["top", "right", "bottom", "left"] as const) {
    const stroke = border[side];
    if (stroke === undefined || stroke.width <= 0) {
      continue;
    }
    const blockEdge =
      side === "top"
        ? fragmentPaint?.blockStart
        : side === "bottom"
          ? fragmentPaint?.blockEnd
          : undefined;
    if (blockEdge === "suppress") {
      continue;
    }
    const command = Object.freeze({
      kind: "box-border-side" as const,
      side,
      rect: Object.freeze({
        ...(blockEdge === "paint"
          ? fragmentPaint!.fragmentRect
          : (fragmentPaint?.sourceRect ?? block.box.borderBox)),
      }),
      stroke,
      borderRadius: snapshotBorderRadius(borderRadius),
      opacity,
    });
    commands.push(withContentClip(command, ancestorClip));
  }
}

function compileTextRunChrome(
  block: BlockLayout,
  interactionState: CanvasPaintInteractionState | undefined,
  phase: CanvasChromePaintPhase,
  commands: CanvasNonTextDisplayCommand[],
): void {
  const paintedEmptyContexts = new Set<string>();
  const tightRunRects = unifiedTightRunRects(block);
  for (const run of block.textRuns ?? []) {
    const resolvedStyle = resolveTransientPaintStyle(
      run.chromeStyle,
      run.transientKey,
      run.transientStyle,
      interactionState,
    );
    const belongsToInspectedOwner =
      phase === "foreground" &&
      interactionState?.suppressedChromeOwnerKey !== undefined &&
      run.chromeOwnerKey === interactionState.suppressedChromeOwnerKey;
    const style = belongsToInspectedOwner
      ? withoutChromeBorder(resolvedStyle)
      : resolvedStyle;
    if (
      style === undefined ||
      run.start > run.end ||
      block.paragraph === undefined
    ) {
      continue;
    }
    if (run.start === run.end) {
      const key = run.formattingContextKey;
      const origin = block.paragraphOrigin;
      if (
        key === undefined ||
        origin === undefined ||
        paintedEmptyContexts.has(key)
      )
        continue;
      const rect = emptyParagraphFormattingContextRect(
        block.paragraph,
        key,
        origin.x,
        origin.y,
      );
      if (rect !== null) {
        paintedEmptyContexts.add(key);
        pushChrome(commands, rect, style, phase);
      }
      continue;
    }
    const rects =
      run.chromeGeometry === "tight"
        ? (tightRunRects.get(run) ??
          textRangeChromeRects(block, run.start, run.end))
        : selectionHighlightRects(block, run.start, run.end);
    for (const rect of rects) {
      pushChrome(commands, rect, style, phase);
    }
  }
}

/**
 * Tight chrome of one owner (prefix, value and suffix are separate runs, each
 * shaped with its own font metrics) must share one height per visual line, so
 * rects are unified across every tight run of the same chrome owner.
 */
function unifiedTightRunRects(
  block: BlockLayout,
): ReadonlyMap<BlockTextRun, readonly LayoutRect[]> {
  const groups = new Map<string, BlockTextRun[]>();
  for (const run of block.textRuns ?? []) {
    if (
      run.chromeGeometry !== "tight" ||
      run.start >= run.end ||
      block.paragraph === undefined
    ) {
      continue;
    }
    const owner = run.chromeOwnerKey ?? run.transientKey;
    if (owner === undefined) continue;
    const group = groups.get(owner);
    if (group === undefined) groups.set(owner, [run]);
    else group.push(run);
  }
  const result = new Map<BlockTextRun, readonly LayoutRect[]>();
  for (const runs of groups.values()) {
    if (runs.length < 2) continue;
    const perRun = runs.map((run) =>
      textRangeChromeRects(block, run.start, run.end),
    );
    const unified = unifyRectHeightsPerLine(block, perRun.flat());
    let cursor = 0;
    runs.forEach((run, index) => {
      const count = perRun[index]!.length;
      result.set(run, unified.slice(cursor, cursor + count));
      cursor += count;
    });
  }
  return result;
}

function compileMarker(
  block: BlockLayout,
  interactionState: CanvasPaintInteractionState | undefined,
  phase: ContentChromePass,
  commands: CanvasNonTextDisplayCommand[],
): void {
  const marker = block.marker;
  if (marker?.visual === undefined) {
    return;
  }
  const rect = markerVisualRect(block);
  if (rect === null) {
    return;
  }
  const style = resolveTransientPaintStyle(
    marker.visual.paintStyle,
    marker.interaction?.targetKey,
    marker.visual.transientStyle,
    interactionState,
  );
  pushChrome(commands, rect, style, phase);
  if (phase === "foreground") {
    pushVector(commands, rect, marker.visual.primitives);
  }
}

function compileBlockAtoms(
  block: BlockLayout,
  interactionState: CanvasPaintInteractionState | undefined,
  phase: ContentChromePass,
  commands: CanvasNonTextDisplayCommand[],
): void {
  for (const atom of block.atomRuns ?? []) {
    if (interactionState?.resizingAtomKey === atom.key) continue;
    compileAtomVisual(atom, interactionState, phase, commands);
  }
}

function compileAtomVisual(
  atom: BlockAtomLayout,
  interactionState: CanvasPaintInteractionState | undefined,
  phase: ContentChromePass,
  commands: CanvasNonTextDisplayCommand[],
): void {
  if (atom.domOverlay !== undefined) {
    return;
  }
  const atomStyle = resolveTransientPaintStyle(
    atom.paintStyle,
    atom.transientKey,
    atom.transientStyle,
    interactionState,
  );
  if (phase === "background") {
    pushChrome(commands, atom.rect, atomStyle, "background");
  }

  for (const [partIndex, part] of atom.visualLayout.parts.entries()) {
    const partTransientKey =
      atom.transientScope === "owner"
        ? atom.transientKey
        : (atomVisualInteractionTransientKey(atom.key, part, partIndex) ??
          atom.transientKey);
    const partStyle = resolveTransientPaintStyle(
      part.source.paintStyle,
      partTransientKey,
      part.source.transientStyle,
      interactionState,
    );
    const visualStyle =
      phase === "foreground" &&
      atom.key === interactionState?.suppressedChromeOwnerKey &&
      part.kind === "text"
        ? withoutChromeBorder(partStyle)
        : partStyle;
    const rect = Object.freeze({
      x: atom.visualOrigin.x + part.rect.x,
      y: atom.visualOrigin.y + part.rect.y,
      width: part.rect.width,
      height: part.rect.height,
    });
    if (part.kind === "grid") {
      compileAtomGridVisual(
        part,
        atom.visualOrigin.x,
        atom.visualOrigin.y,
        partTransientKey,
        interactionState,
        phase,
        commands,
      );
    } else if (phase === "background") {
      pushChrome(commands, rect, partStyle, "background");
    } else if (part.kind === "vector") {
      pushVector(commands, rect, part.source.primitives);
      pushChrome(commands, rect, visualStyle, "foreground");
    } else if (part.kind === "image") {
      commands.push(
        Object.freeze({
          kind: "image" as const,
          src: part.source.src,
          fallbackKey: part.fallbackKey,
          rect,
          fit: part.source.fit ?? "contain",
          ...(partStyle?.borderRadius === undefined
            ? {}
            : { borderRadius: snapshotBorderRadius(partStyle.borderRadius) }),
        }),
      );
      pushChrome(commands, rect, visualStyle, "foreground");
    } else {
      pushChrome(commands, rect, visualStyle, "foreground");
    }
  }
  if (phase === "foreground") {
    pushChrome(commands, atom.rect, atomStyle, "foreground");
  }
}

function compileAtomGridVisual(
  grid: AtomVisualGridIntrinsicLayout,
  originX: number,
  originY: number,
  transientKey: string | undefined,
  interactionState: CanvasPaintInteractionState | undefined,
  phase: ContentChromePass,
  commands: CanvasNonTextDisplayCommand[],
): void {
  const borderCells: CanvasCollapsedGridBorderCell[] = [];
  for (const cell of grid.cells) {
    const style = resolveTransientPaintStyle(
      mergeCanvasChromeStyleLayers(
        grid.source.paintStyle,
        cell.source.paintStyle,
      ),
      transientKey,
      grid.source.transientStyle,
      interactionState,
    );
    const rect = Object.freeze({
      x: originX + cell.rect.x,
      y: originY + cell.rect.y,
      width: cell.rect.width,
      height: cell.rect.height,
    });
    if (phase === "background") {
      pushChrome(commands, rect, style, "background");
      continue;
    }
    const color = cell.source.collapsedBorderColor ?? grid.source.borderColor;
    if (color !== undefined) {
      borderCells.push({
        cell,
        color,
        width: 1,
        priority: cell.source.collapsedBorderColor === undefined ? 0 : 1,
      });
    }
  }
  if (phase === "foreground" && borderCells.length > 0) {
    compileCollapsedGridBorders(
      grid.columnOffsets,
      grid.rowOffsets,
      originX + grid.rect.x,
      originY + grid.rect.y,
      borderCells,
      commands,
    );
  }
}

function compileWholeGridRangeSelection(
  block: BlockLayout,
  commands: CanvasNonTextDisplayCommand[],
  contentClip?: LayoutRect,
): void {
  const grid = block.grid;
  if (grid === undefined) {
    return;
  }
  const color =
    grid.interactionStyle?.selectionBackgroundColor ??
    DEFAULT_BLOCK_GRID_SELECTION_BACKGROUND_COLOR;
  for (const cell of grid.cells) {
    const cellClip = intersectOptionalClips(
      contentClip,
      cell.fragmentPaint?.clipRect,
    );
    const cellCommands: CanvasNonTextDisplayCommand[] = [];
    pushFillRect(
      cellCommands,
      Object.freeze({
        x: cell.rect.x + 1,
        y: cell.rect.y + 1,
        width: Math.max(0, cell.rect.width - 2),
        height: Math.max(0, cell.rect.height - 2),
      }),
      color,
    );
    pushClippedCommands(commands, cellCommands, cellClip);
  }
}

function collectGridLeafBlocks(
  block: BlockLayout,
  leaves: BlockLayout[],
): void {
  if (block.grid === undefined) {
    leaves.push(block);
    return;
  }
  for (const cell of block.grid.cells) {
    for (const nested of cell.blocks) {
      collectGridLeafBlocks(nested, leaves);
    }
  }
}

function isGridCoveredByRangeSelection(
  block: BlockLayout,
  selection: CanvasSelectionSnapshot | null | undefined,
): boolean {
  const grid = block.grid;
  if (
    grid === undefined ||
    grid.cells.length === 0 ||
    selection === null ||
    selection === undefined ||
    selection.segments.length === 0
  ) {
    return false;
  }
  const leaves: BlockLayout[] = [];
  collectGridLeafBlocks(block, leaves);
  if (leaves.length === 0) {
    return false;
  }
  const segmentByBlockKey = new Map<string, CanvasSelectionSegment>();
  for (const segment of selection.segments) {
    segmentByBlockKey.set(segment.blockKey, segment);
  }
  const leafKeys = new Set<string>();
  for (let index = 0; index < leaves.length; index += 1) {
    const leaf = leaves[index]!;
    leafKeys.add(leaf.key);
    const segment = segmentByBlockKey.get(leaf.key);
    const visibleWindow = visibleLineOffsetRange(leaf);
    const expectedStart = visibleWindow?.start ?? 0;
    const expectedEnd = visibleWindow?.end ?? leaf.text.length;
    if (segment === undefined) {
      // A trailing empty cell at the end of a covered table (e.g. Lead..C22e:1
      // where C22 has an empty paragraph) emits no segment of its own, while
      // the preceding leaf crosses its block boundary into it.
      const isTrailingEmptyLeaf =
        index === leaves.length - 1 && expectedStart === expectedEnd;
      const previousLeafSegment =
        index > 0 ? segmentByBlockKey.get(leaves[index - 1]!.key) : undefined;
      const previousExternalBreak =
        index === 0 &&
        selection.segments.some(
          (candidate) =>
            !leafKeys.has(candidate.blockKey) &&
            candidate.includesBlockBreak === true,
        );
      if (
        !isTrailingEmptyLeaf ||
        (previousLeafSegment?.includesBlockBreak !== true &&
          !previousExternalBreak)
      ) {
        return false;
      }
      continue;
    }
    if (segment.start > expectedStart || segment.end < expectedEnd) {
      return false;
    }
  }
  if (grid.cells.length > 1) {
    return true;
  }
  if (selection.segments.some((segment) => !leafKeys.has(segment.blockKey))) {
    return true;
  }
  const lastSegment = segmentByBlockKey.get(leaves[leaves.length - 1]!.key);
  return lastSegment?.includesBlockBreak === true;
}

function compileBlockGridSelectionSelf(
  block: BlockLayout,
  selection: CanvasBlockGridSelectionSnapshot | null | undefined,
  commands: CanvasNonTextDisplayCommand[],
): void {
  const grid = block.grid;
  if (grid === undefined || selection === null || selection === undefined) {
    return;
  }
  if (block.key === selection.gridKey) {
    for (const cell of grid.cells) {
      if (selection.cellKeys.has(cell.source.key)) {
        pushFillRect(
          commands,
          Object.freeze({
            x: cell.rect.x + 1,
            y: cell.rect.y + 1,
            width: Math.max(0, cell.rect.width - 2),
            height: Math.max(0, cell.rect.height - 2),
          }),
          grid.interactionStyle?.selectionBackgroundColor ??
            DEFAULT_BLOCK_GRID_SELECTION_BACKGROUND_COLOR,
        );
      }
    }
  }
}

function compileBlockGridBordersSelf(
  block: BlockLayout,
  commands: CanvasNonTextDisplayCommand[],
): void {
  const grid = block.grid;
  if (grid === undefined) {
    return;
  }
  const borderCells: CanvasCollapsedGridBorderCell[] = [];
  for (const cell of grid.cells) {
    const color =
      cell.source.chromeStyle?.collapsedBorderColor ?? grid.borderColor;
    if (color !== undefined) {
      borderCells.push({
        cell,
        color,
        width:
          cell.source.chromeStyle?.collapsedBorderWidth ??
          grid.borderWidth ??
          1,
        priority:
          cell.source.chromeStyle?.collapsedBorderColor === undefined &&
          cell.source.chromeStyle?.collapsedBorderWidth === undefined
            ? 0
            : 1,
      });
    }
  }
  const origin = canvasBlockGridOrigin(block);
  compileCollapsedGridBorders(
    grid.columnOffsets,
    grid.rowOffsets,
    origin.x,
    origin.y,
    borderCells,
    commands,
  );
}

function compileBlockGridResizePreview(
  block: BlockLayout,
  preview: CanvasDisplayListInput["gridResizePreview"],
  commands: CanvasNonTextDisplayCommand[],
): boolean {
  const grid = block.grid;
  if (grid === undefined || preview === null || preview === undefined) {
    return false;
  }
  if (block.key === preview.gridKey) {
    const offsets =
      preview.axis === "column" ? grid.columnOffsets : grid.rowOffsets;
    if (
      preview.trackSizes.length !== offsets.length - 1 ||
      preview.trackIndex < 0 ||
      preview.trackIndex >= preview.trackSizes.length
    ) {
      return true;
    }
    const origin = canvasBlockGridOrigin(block);
    const boundary = preview.trackSizes
      .slice(0, preview.trackIndex + 1)
      .reduce((total, size) => total + size, 0);
    const color =
      grid.interactionStyle?.resizeGuideColor ??
      DEFAULT_BLOCK_GRID_RESIZE_GUIDE_COLOR;
    pushFillRect(
      commands,
      preview.axis === "column"
        ? Object.freeze({
            x: origin.x + boundary - 1,
            y: origin.y,
            width: 2,
            height: grid.height,
          })
        : Object.freeze({
            x: origin.x,
            y: origin.y + boundary - 1,
            width: grid.width,
            height: 2,
          }),
      color,
    );
    return true;
  }
  for (const cell of grid.cells) {
    for (const nested of cell.blocks) {
      if (compileBlockGridResizePreview(nested, preview, commands)) {
        return true;
      }
    }
  }
  return false;
}

function compileSelectionForBlock(
  block: BlockLayout,
  options: CanvasDisplayListInput,
  commands: CanvasNonTextDisplayCommand[],
  suppressRangeSelection = false,
): void {
  const visibleWindow = visibleLineOffsetRange(block);
  if (!suppressRangeSelection) {
    const segments =
      options.selection?.segments.filter(
        (segment) => segment.blockKey === block.key,
      ) ?? [];
    for (const segment of segments) {
      pushSelectionSegmentRects(
        block,
        segment,
        visibleWindow,
        "rgba(37, 99, 235, 0.28)",
        commands,
      );
    }
  }
  for (const overlay of options.transientRangeOverlays ?? []) {
    for (const segment of overlay.segments) {
      if (segment.blockKey !== block.key) {
        continue;
      }
      pushSelectionSegmentRects(
        block,
        segment,
        visibleWindow,
        overlay.selectionColor,
        commands,
      );
    }
  }
}

/**
 * Paint one selection segment clipped to the fragment window: offsets outside
 * this fragment block's visible lines belong to another placement and are
 * intentionally not painted here. Blocks without lines (whole-unbreakable
 * fragments) have no window and keep full-segment paint. A collapsed segment
 * only survives when its block-break marker still belongs to this fragment,
 * i.e. it covers the visible window end; the damage/source slicer continues
 * to suppress markers on continuation slices.
 */
function pushSelectionSegmentRects(
  block: BlockLayout,
  segment: CanvasSelectionSegment,
  visibleWindow: { readonly start: number; readonly end: number } | null,
  color: string,
  commands: CanvasNonTextDisplayCommand[],
): void {
  const sourceWindow = visibleSelectionSegmentWindow(segment, visibleWindow);
  if (sourceWindow === null) {
    return;
  }
  for (const rect of selectionHighlightRects(
    block,
    sourceWindow.start,
    sourceWindow.end,
    segment.includesBlockBreak === true &&
      canvasFragmentIncludesBlockEnd(block),
  )) {
    pushFillRect(commands, rect, color);
  }
}

/**
 * Fragment-window clamp for one selection segment. `null` means the segment
 * paints nothing on this fragment block.
 */
function visibleSelectionSegmentWindow(
  segment: CanvasSelectionSegment,
  sourceWindow: { readonly start: number; readonly end: number } | null,
): { readonly start: number; readonly end: number } | null {
  if (sourceWindow === null) {
    return { start: segment.start, end: segment.end };
  }
  const start = Math.max(segment.start, sourceWindow.start);
  const end = Math.min(segment.end, sourceWindow.end);
  if (end < start) {
    return null;
  }
  if (
    end === start &&
    (segment.includesBlockBreak !== true || segment.end < sourceWindow.end)
  ) {
    return null;
  }
  return { start, end };
}

/**
 * Visible source offset window of a fragment block.
 *
 * Fragment blocks only keep the lines inside their placement source rect, so
 * `[first.startOffset, last.endOffset)` is exactly the slice this placement
 * owns. Blocks without lines (whole-unbreakable fragments) have no source slice.
 */
function visibleLineOffsetRange(
  block: BlockLayout,
): { readonly start: number; readonly end: number } | null {
  const first = block.lines[0];
  const last = block.lines[block.lines.length - 1];
  if (first === undefined || last === undefined) {
    return null;
  }
  return { start: first.startOffset, end: last.endOffset };
}

function compileTransientRangeCarets(
  blocks: readonly BlockLayout[],
  options: CanvasDisplayListInput,
  commands: CanvasNonTextDisplayCommand[],
): void {
  for (const overlay of options.transientRangeOverlays ?? []) {
    const block = findBlockInTree(blocks, overlay.focus.blockKey);
    if (block === undefined) {
      continue;
    }
    const caret = caretRectForOffset(
      block,
      overlay.focus.offset,
      block.lines[0]?.height ?? 16,
      "downstream",
    );
    pushFillRect(commands, caret, overlay.caretColor, Math.max(1, caret.width));
  }
}

function findBlockInTree(
  blocks: readonly BlockLayout[],
  key: string,
): BlockLayout | undefined {
  for (const block of blocks) {
    if (block.key === key) {
      return block;
    }
    for (const cell of block.grid?.cells ?? []) {
      const nested = findBlockInTree(cell.blocks, key);
      if (nested !== undefined) {
        return nested;
      }
    }
  }
  return undefined;
}

function compilePreeditUnderline(
  block: BlockLayout,
  options: CanvasDisplayListInput,
  commands: CanvasNonTextDisplayCommand[],
): void {
  const preedit = options.preedit;
  if (
    preedit === null ||
    preedit === undefined ||
    preedit.blockKey !== block.key ||
    preedit.start >= preedit.end
  ) {
    return;
  }
  for (const rect of selectionHighlightRects(
    block,
    preedit.start,
    preedit.end,
  )) {
    pushFillRect(
      commands,
      Object.freeze({
        x: rect.x,
        y: rect.y + rect.height - 2,
        width: rect.width,
        height: 2,
      }),
      "rgba(17, 24, 39, 0.85)",
    );
  }
}

function withoutChromeBorder(
  style: CanvasChromeStyle | undefined,
): CanvasChromeStyle | undefined {
  if (style?.border === undefined) return style;
  const { border, ...remaining } = style;
  void border;
  return remaining;
}

function pushChrome(
  commands: CanvasNonTextDisplayCommand[],
  rect: LayoutRect,
  style: CanvasChromeStyle | undefined,
  phase: CanvasChromePaintPhase,
): void {
  for (const operation of compileCanvasChromePaintOperations(
    rect,
    style,
    phase,
  )) {
    commands.push(Object.freeze({ kind: "chrome" as const, operation }));
  }
}

function pushVector(
  commands: CanvasNonTextDisplayCommand[],
  rect: LayoutRect,
  primitives: Parameters<typeof compileCanvasVectorPaintOperations>[1],
): void {
  for (const operation of compileCanvasVectorPaintOperations(
    rect,
    primitives,
  )) {
    commands.push(Object.freeze({ kind: "vector" as const, operation }));
  }
}

function pushFillRect(
  commands: CanvasNonTextDisplayCommand[],
  rect: LayoutRect,
  color: string,
  width = rect.width,
): void {
  commands.push(
    Object.freeze({
      kind: "fill-rect" as const,
      rect: Object.freeze({ ...rect, width }),
      color,
    }),
  );
}

function pushClippedCommands(
  target: CanvasNonTextDisplayCommand[],
  source: readonly CanvasNonTextDisplayCommand[],
  contentClip: LayoutRect | undefined,
): void {
  for (const command of source) {
    target.push(withContentClip(command, contentClip));
  }
}

function withContentClip<T extends CanvasNonTextDisplayCommand>(
  command: T,
  contentClip: LayoutRect | undefined,
): T {
  return (
    contentClip === undefined
      ? command
      : Object.freeze({
          ...command,
          contentClip: Object.freeze({ ...contentClip }),
        })
  ) as T;
}

function intersectOptionalClips(
  ancestor: LayoutRect | undefined,
  own: LayoutRect | undefined,
): LayoutRect | undefined {
  if (ancestor === undefined) {
    return own;
  }
  if (own === undefined) {
    return ancestor;
  }
  const x = Math.max(ancestor.x, own.x);
  const y = Math.max(ancestor.y, own.y);
  const right = Math.min(ancestor.x + ancestor.width, own.x + own.width);
  const bottom = Math.min(ancestor.y + ancestor.height, own.y + own.height);
  return Object.freeze({
    x,
    y,
    width: Math.max(0, right - x),
    height: Math.max(0, bottom - y),
  });
}

function resolveTransientPaintStyle(
  base: CanvasChromeStyle | undefined,
  key: string | undefined,
  transient:
    | {
        readonly hover?: CanvasChromeStyle;
        readonly pressed?: CanvasChromeStyle;
      }
    | undefined,
  state: CanvasPaintInteractionState | undefined,
): CanvasChromeStyle | undefined {
  if (key === undefined || transient === undefined || state === undefined) {
    return base;
  }
  const hover =
    state.hoveredKey === key || state.pressedKey === key
      ? transient.hover
      : undefined;
  const pressed = state.pressedKey === key ? transient.pressed : undefined;
  return mergeCanvasChromeStyleLayers(base, hover, pressed);
}

function snapshotBorderRadius(
  value: NonNullable<CanvasChromeStyle["borderRadius"]>,
): NonNullable<CanvasChromeStyle["borderRadius"]> {
  return typeof value === "number" ? value : Object.freeze({ ...value });
}
