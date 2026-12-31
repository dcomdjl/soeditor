import { type LayoutRect, translateRect } from "../shared/geometry.js";
import { encodeStableIdentity } from "../shared/stable-identity.js";
import type {
  ParagraphArtifactBuildContext,
  ParagraphStyleSpec,
  TextStyleSpec,
} from "../graphics/types.js";
import type {
  CanvasAtomGridCellVisual,
  CanvasAtomGridVisual,
  CanvasAtomImageVisual,
  CanvasAtomTextVisual,
  CanvasAtomVectorVisual,
  CanvasAtomVisual,
  CanvasTextStyle,
} from "../projection/types.js";
import { mergeCanvasTextStyleLayers } from "../style/merge.js";
import {
  mergeParagraphTextStyle,
  normalizeParagraphLineHeight,
  paragraphResourceFingerprint,
} from "./graphics-text-style.js";
import {
  createParagraphIntrinsicLayoutFromArtifact,
  prepareParagraphIntrinsicLayout,
  type ParagraphIntrinsicLayout,
  type ParagraphIntrinsicProvider,
} from "./paragraph-intrinsic-layout.js";
import type { ParagraphLayoutResource } from "./paragraph-resource.js";

const NATURAL_TEXT_INLINE_SIZE = 1_000_000;
const MINIMUM_PARAGRAPH_INLINE_SIZE = 0.001;

export interface AtomVisualParagraphLayout {
  readonly paragraph: ParagraphIntrinsicLayout;
  /** Part-local paragraph origin. */
  readonly paragraphOrigin: Readonly<{
    readonly x: number;
    readonly y: number;
  }>;
  readonly paragraphResource: ParagraphLayoutResource;
  readonly textStyle: TextStyleSpec;
  readonly paragraphStyle?: ParagraphStyleSpec;
}

export interface AtomVisualTextIntrinsicLayout extends AtomVisualParagraphLayout {
  readonly kind: "text";
  readonly source: CanvasAtomTextVisual;
  /** Atom-visual-local bounds. */
  readonly rect: LayoutRect;
}

export interface AtomVisualImageIntrinsicLayout {
  readonly kind: "image";
  readonly source: CanvasAtomImageVisual;
  /** Stable identity used to conditionally paint the SkParagraph fallback. */
  readonly fallbackKey: string;
  /** Atom-visual-local bounds. */
  readonly rect: LayoutRect;
  /**
   * The accessibility fallback is shaped up front. The paragraph pass paints
   * it only when presentation marks this image unresolved or paint-failed.
   */
  readonly fallback: AtomVisualParagraphLayout;
}

export interface AtomVisualVectorIntrinsicLayout {
  readonly kind: "vector";
  readonly source: CanvasAtomVectorVisual;
  /** Atom-visual-local bounds. */
  readonly rect: LayoutRect;
}

export interface AtomVisualGridCellIntrinsicLayout extends AtomVisualParagraphLayout {
  readonly source: CanvasAtomGridCellVisual;
  /** Atom-visual-local cell bounds. */
  readonly rect: LayoutRect;
  /** Atom-visual-local content bounds after cell padding. */
  readonly contentRect: LayoutRect;
}

export interface AtomVisualGridIntrinsicLayout {
  readonly kind: "grid";
  readonly source: CanvasAtomGridVisual;
  /** Atom-visual-local bounds. */
  readonly rect: LayoutRect;
  readonly columnOffsets: readonly number[];
  readonly rowOffsets: readonly number[];
  readonly cells: readonly AtomVisualGridCellIntrinsicLayout[];
}

export type AtomVisualIntrinsicPart =
  | AtomVisualTextIntrinsicLayout
  | AtomVisualImageIntrinsicLayout
  | AtomVisualVectorIntrinsicLayout
  | AtomVisualGridIntrinsicLayout;

/**
 * Product-neutral, disposable atom geometry.
 *
 * Every text-bearing primitive owns a borrowed ParagraphIntrinsicLayout
 * wrapper while ParagraphArtifactStore owns the native paragraph artifact.
 * Coordinates remain atom-local until stackBlocks positions the owning atom.
 */
export interface AtomVisualIntrinsicLayout {
  readonly width: number;
  readonly height: number;
  readonly parts: readonly AtomVisualIntrinsicPart[];
  /** Atom-local alphabetic baseline derived from the declared text anchor. */
  readonly baseline?: number;
}

export interface AtomVisualIntrinsicLayoutOptions {
  readonly graphicsProvider: ParagraphIntrinsicProvider;
  readonly paragraphArtifacts: ParagraphArtifactBuildContext;
  readonly textStyle: TextStyleSpec;
  readonly paragraphStyle?: ParagraphStyleSpec;
}

/**
 * Surface-local pointer-state identity for one interactive visual segment.
 * The identity is derived from accepted projection data and never becomes a
 * document source key.
 */
export function atomVisualInteractionTransientKey(
  atomKey: string,
  part: AtomVisualIntrinsicPart,
  partIndex: number,
): string | undefined {
  if (part.source.interaction === undefined) {
    return undefined;
  }
  return encodeStableIdentity(
    part.source.interactionId === undefined
      ? ["atom-visual-interaction", atomKey, "part-index", partIndex]
      : [
          "atom-visual-interaction",
          atomKey,
          "interaction-id",
          part.source.interactionId,
        ],
  );
}

interface UnpositionedTextPart extends AtomVisualParagraphLayout {
  readonly kind: "text";
  readonly source: CanvasAtomTextVisual;
  readonly width: number;
  readonly height: number;
}

interface UnpositionedImagePart {
  readonly kind: "image";
  readonly source: CanvasAtomImageVisual;
  readonly width: number;
  readonly height: number;
  readonly fallbackKey: string;
  readonly fallback: AtomVisualParagraphLayout;
}

interface UnpositionedVectorPart {
  readonly kind: "vector";
  readonly source: CanvasAtomVectorVisual;
  readonly width: number;
  readonly height: number;
}

interface UnpositionedGridPart {
  readonly kind: "grid";
  readonly source: CanvasAtomGridVisual;
  readonly width: number;
  readonly height: number;
  readonly columnOffsets: readonly number[];
  readonly rowOffsets: readonly number[];
  readonly cells: readonly AtomVisualGridCellIntrinsicLayout[];
}

type UnpositionedPart =
  | UnpositionedTextPart
  | UnpositionedImagePart
  | UnpositionedVectorPart
  | UnpositionedGridPart;

/** Shape every text segment and grid cell before the owning placeholder. */
export function layoutAtomVisualIntrinsic(
  atomKey: string,
  visual: readonly CanvasAtomVisual[],
  options: AtomVisualIntrinsicLayoutOptions,
  flowDirection: "ltr" | "rtl" = "ltr",
): AtomVisualIntrinsicLayout {
  // Projection validation permits a baselineAnchor only for a text-baseline
  // atom. Treat it as provenance for the complete visual group: otherwise a
  // CJK/punctuation prefix can contribute native glyph extent while the label
  // contributes another baseline, making the outer placeholder switch metrics
  // as adjacent IME text appears.
  const stabilizeTextLineMetrics = visual.some(
    (part) => part.kind === "text" && part.baselineAnchor === true,
  );
  const parts = visual.map((part, index) => {
    switch (part.kind) {
      case "text":
        return layoutTextPart(
          atomKey,
          index,
          part,
          options,
          stabilizeTextLineMetrics,
        );
      case "image":
        return layoutImagePart(atomKey, index, part, options);
      case "vector":
        return layoutVectorPart(part);
      case "grid":
        return layoutGridPart(atomKey, index, part, options);
    }
  });
  const width = parts.reduce((total, part) => total + part.width, 0);
  const verticalLayout = resolveAtomVisualVerticalLayout(atomKey, parts);
  let x = flowDirection === "rtl" ? width : 0;
  const positioned = parts.map((part, index): AtomVisualIntrinsicPart => {
    if (flowDirection === "rtl") {
      x -= part.width;
    }
    const y = verticalLayout.offsets[index]!;
    const rect = freezeRect(x, y, part.width, part.height);
    if (flowDirection === "ltr") {
      x += part.width;
    }
    if (part.kind === "text") {
      return Object.freeze({
        kind: part.kind,
        source: part.source,
        rect,
        paragraph: part.paragraph,
        paragraphOrigin: translatePoint(part.paragraphOrigin, rect.x, rect.y),
        paragraphResource: part.paragraphResource,
        textStyle: part.textStyle,
        ...(part.paragraphStyle === undefined
          ? {}
          : { paragraphStyle: part.paragraphStyle }),
      });
    }
    if (part.kind === "image") {
      return Object.freeze({
        kind: part.kind,
        source: part.source,
        fallbackKey: part.fallbackKey,
        rect,
        fallback: Object.freeze({
          ...part.fallback,
          paragraphOrigin: translatePoint(
            part.fallback.paragraphOrigin,
            rect.x,
            rect.y,
          ),
        }),
      });
    }
    if (part.kind === "vector") {
      return Object.freeze({
        kind: part.kind,
        source: part.source,
        rect,
      });
    }
    return Object.freeze({
      kind: part.kind,
      source: part.source,
      rect,
      columnOffsets: part.columnOffsets,
      rowOffsets: part.rowOffsets,
      cells: Object.freeze(
        part.cells.map((cell) =>
          Object.freeze({
            ...cell,
            rect: translateRect(cell.rect, rect.x, rect.y),
            contentRect: translateRect(cell.contentRect, rect.x, rect.y),
            paragraphOrigin: translatePoint(
              cell.paragraphOrigin,
              rect.x,
              rect.y,
            ),
          }),
        ),
      ),
    });
  });
  return Object.freeze({
    width,
    height: verticalLayout.height,
    parts: Object.freeze(positioned),
    ...(verticalLayout.baseline === undefined
      ? {}
      : { baseline: verticalLayout.baseline }),
  });
}

interface AtomVisualVerticalLayout {
  readonly height: number;
  readonly offsets: readonly number[];
  readonly baseline?: number;
}

/**
 * Resolve one vertical geometry authority for every visual in an atom.
 *
 * A geometric-middle atom continues to centre complete part boxes. For a
 * text-baseline atom, the declared part heights own the external atom box;
 * internal SkParagraph leading must never enlarge that box. The anchor is
 * centred inside the external box, text parts share its SkParagraph baseline,
 * and non-text parts centre on its line rect. This distinction is important
 * when Paragraph.getHeight() contains leading outside the declared part box:
 * the paragraph may need a negative internal offset, but fixed-height chrome
 * and the placeholder geometry must remain stable.
 */
function resolveAtomVisualVerticalLayout(
  atomKey: string,
  parts: readonly UnpositionedPart[],
): AtomVisualVerticalLayout {
  const anchor = parts.find(
    (part): part is UnpositionedTextPart =>
      part.kind === "text" && part.source.baselineAnchor === true,
  );
  if (anchor === undefined) {
    const height = Math.max(0, ...parts.map((part) => part.height));
    return Object.freeze({
      height,
      offsets: Object.freeze(
        parts.map((part) => Math.max(0, (height - part.height) / 2)),
      ),
    });
  }

  const height = Math.max(0, ...parts.map((part) => part.height));
  const anchorOffset = (height - anchor.height) / 2;
  const anchorLine = firstFiniteAtomTextLine(atomKey, anchor, true);
  const anchorBaseline =
    anchorOffset + anchor.paragraphOrigin.y + anchorLine.baseline;
  const anchorLineCenter =
    anchorOffset +
    anchor.paragraphOrigin.y +
    anchorLine.rect.y +
    anchorLine.rect.height / 2;
  const rawOffsets = parts.map((part) => {
    if (part.kind === "text") {
      const line = firstFiniteAtomTextLine(atomKey, part, false);
      if (line !== undefined) {
        return anchorBaseline - (part.paragraphOrigin.y + line.baseline);
      }
    }
    return anchorLineCenter - part.height / 2;
  });
  return Object.freeze({
    height,
    offsets: Object.freeze(rawOffsets),
    baseline: anchorBaseline,
  });
}

function firstFiniteAtomTextLine(
  atomKey: string,
  part: UnpositionedTextPart,
  required: true,
): NonNullable<UnpositionedTextPart["paragraph"]["lines"][number]>;
function firstFiniteAtomTextLine(
  atomKey: string,
  part: UnpositionedTextPart,
  required: false,
): UnpositionedTextPart["paragraph"]["lines"][number] | undefined;
function firstFiniteAtomTextLine(
  atomKey: string,
  part: UnpositionedTextPart,
  required: boolean,
): UnpositionedTextPart["paragraph"]["lines"][number] | undefined {
  const line = part.paragraph.lines[0];
  const valid =
    line !== undefined &&
    Number.isFinite(line.baseline) &&
    Number.isFinite(line.rect.y) &&
    Number.isFinite(line.rect.height);
  if (!valid) {
    if (required) {
      throw new Error(
        `Canvas text-baseline atom ${atomKey} has no finite anchor line`,
      );
    }
    return undefined;
  }
  return line;
}

/**
 * Plain atoms use the same intrinsic contract as explicit text visuals.
 * This keeps every placeholder paintable without a Canvas2D measurement path.
 */
export function layoutPlainAtomIntrinsic(
  atomKey: string,
  text: string,
  textStyle: CanvasTextStyle | undefined,
  width: number | undefined,
  height: number | undefined,
  options: AtomVisualIntrinsicLayoutOptions,
): AtomVisualIntrinsicLayout {
  return layoutAtomVisualIntrinsic(
    atomKey,
    Object.freeze([
      Object.freeze({
        kind: "text",
        text,
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
        ...(textStyle === undefined ? {} : { textStyle }),
      }),
    ]),
    options,
  );
}

/** Visit every borrowed paragraph wrapper in deterministic paint order. */
export function atomVisualParagraphs(
  layout: AtomVisualIntrinsicLayout,
): readonly AtomVisualParagraphLayout[] {
  const result: AtomVisualParagraphLayout[] = [];
  for (const part of layout.parts) {
    if (part.kind === "text") {
      result.push(part);
    } else if (part.kind === "image") {
      result.push(part.fallback);
    } else if (part.kind === "grid") {
      result.push(...part.cells);
    }
  }
  return Object.freeze(result);
}

function layoutTextPart(
  atomKey: string,
  partIndex: number,
  source: CanvasAtomTextVisual,
  options: AtomVisualIntrinsicLayoutOptions,
  stabilizeLineMetrics: boolean,
): UnpositionedTextPart {
  const width = optionalDimension(source.width, "atom text width");
  const defaults = normalizeParagraphLineHeight(
    options.textStyle,
    options.paragraphStyle,
  );
  const textStyle = mergeParagraphTextStyle(
    defaults.textStyle,
    source.textStyle,
  );
  const paragraphStyle = textParagraphStyle(
    defaults.paragraphStyle,
    source.alignment,
    width !== undefined,
  );
  const built = buildParagraph(
    `${atomKey}:visual:${partIndex.toString()}:text`,
    source.text,
    width ?? NATURAL_TEXT_INLINE_SIZE,
    textStyle,
    paragraphStyle,
    options,
    stabilizeLineMetrics,
  );
  const resolvedWidth = width ?? occupiedParagraphWidth(built.paragraph);
  // `height` is the native paint extent. Structural atom geometry must consume
  // the receipt-backed flow extent so fallback ink cannot enlarge the owning
  // placeholder; paragraph paintBounds still preserves that overflow.
  const resolvedHeight =
    optionalDimension(source.height, "atom text height") ??
    built.paragraph.flowHeight;
  return Object.freeze({
    kind: "text",
    source,
    width: resolvedWidth,
    height: resolvedHeight,
    paragraph: built.paragraph,
    paragraphOrigin: Object.freeze({
      x: 0,
      y: Math.max(0, (resolvedHeight - built.paragraph.flowHeight) / 2),
    }),
    paragraphResource: built.resource,
    textStyle,
    paragraphStyle,
  });
}

function layoutImagePart(
  atomKey: string,
  partIndex: number,
  source: CanvasAtomImageVisual,
  options: AtomVisualIntrinsicLayoutOptions,
): UnpositionedImagePart {
  const width = requiredDimension(source.width, "atom image width");
  const height = requiredDimension(source.height, "atom image height");
  const defaults = normalizeParagraphLineHeight(
    options.textStyle,
    options.paragraphStyle,
  );
  const textStyle = mergeParagraphTextStyle(
    defaults.textStyle,
    source.textStyle,
  );
  const paragraphStyle = textParagraphStyle(
    defaults.paragraphStyle,
    "center",
    true,
  );
  const built = buildParagraph(
    `${atomKey}:visual:${partIndex.toString()}:image-alt`,
    source.alt,
    width,
    textStyle,
    paragraphStyle,
    options,
  );
  return Object.freeze({
    kind: "image",
    source,
    width,
    height,
    fallbackKey: `${atomKey}:visual:${partIndex.toString()}:image-alt`,
    fallback: Object.freeze({
      paragraph: built.paragraph,
      paragraphOrigin: Object.freeze({
        x: 0,
        y: Math.max(0, (height - built.paragraph.height) / 2),
      }),
      paragraphResource: built.resource,
      textStyle,
      paragraphStyle,
    }),
  });
}

function layoutVectorPart(
  source: CanvasAtomVectorVisual,
): UnpositionedVectorPart {
  return Object.freeze({
    kind: "vector",
    source,
    width: requiredDimension(source.width, "atom vector width"),
    height: requiredDimension(source.height, "atom vector height"),
  });
}

function layoutGridPart(
  atomKey: string,
  partIndex: number,
  source: CanvasAtomGridVisual,
  options: AtomVisualIntrinsicLayoutOptions,
): UnpositionedGridPart {
  const defaults = normalizeParagraphLineHeight(
    options.textStyle,
    options.paragraphStyle,
  );
  const padding =
    optionalDimension(source.cellPadding, "atom grid padding") ?? 0;
  const columnOffsets = prefixOffsets(
    source.columnWidths,
    "atom grid column width",
  );
  const rowHeights = source.rowHeights.map((height) =>
    requiredDimension(height, "atom grid row height"),
  );
  const measurements = source.cells.map((cell, cellIndex) => {
    const rowSpan = positiveSpan(cell.rowSpan, "atom grid row span");
    const columnSpan = positiveSpan(cell.columnSpan, "atom grid column span");
    validateCellAddress(
      cell,
      rowSpan,
      columnSpan,
      rowHeights.length,
      source.columnWidths.length,
    );
    const width =
      columnOffsets[cell.column + columnSpan]! - columnOffsets[cell.column]!;
    const contentWidth = Math.max(0, width - padding * 2);
    const cellTextStyle = mergeTextStyles(source.textStyle, cell.textStyle);
    const textStyle = gridCellTextStyle(
      mergeParagraphTextStyle(defaults.textStyle, cellTextStyle),
      source.lineHeight,
    );
    const paragraphStyle = gridParagraphStyle(defaults.paragraphStyle);
    const built = buildParagraph(
      `${atomKey}:visual:${partIndex.toString()}:cell:${cellIndex.toString()}`,
      cell.text,
      contentWidth,
      textStyle,
      paragraphStyle,
      options,
    );
    return Object.freeze({
      source: cell,
      rowSpan,
      columnSpan,
      width,
      requiredHeight: padding * 2 + built.paragraph.height,
      paragraph: built.paragraph,
      paragraphResource: built.resource,
      textStyle,
      paragraphStyle,
    });
  });

  for (const measurement of measurements) {
    if (measurement.rowSpan === 1) {
      const row = measurement.source.row;
      rowHeights[row] = Math.max(rowHeights[row]!, measurement.requiredHeight);
    }
  }
  for (const measurement of [...measurements].sort(
    (left, right) => left.rowSpan - right.rowSpan,
  )) {
    if (measurement.rowSpan === 1) {
      continue;
    }
    const start = measurement.source.row;
    const end = start + measurement.rowSpan;
    const occupied = rowHeights
      .slice(start, end)
      .reduce((total, height) => total + height, 0);
    const deficit = measurement.requiredHeight - occupied;
    if (deficit <= 0) {
      continue;
    }
    const increment = deficit / measurement.rowSpan;
    for (let row = start; row < end; row += 1) {
      rowHeights[row] = rowHeights[row]! + increment;
    }
  }

  const rowOffsets = prefixOffsets(rowHeights, "atom grid row height");
  const cells = measurements.map((measurement) => {
    const sourceCell = measurement.source;
    const x = columnOffsets[sourceCell.column]!;
    const y = rowOffsets[sourceCell.row]!;
    const height =
      rowOffsets[sourceCell.row + measurement.rowSpan]! -
      rowOffsets[sourceCell.row]!;
    const contentRect = freezeRect(
      x + padding,
      y + padding,
      Math.max(0, measurement.width - padding * 2),
      Math.max(0, height - padding * 2),
    );
    const freeHeight = Math.max(
      0,
      contentRect.height - measurement.paragraph.height,
    );
    const paragraphY =
      sourceCell.verticalAlign === "center"
        ? contentRect.y + freeHeight / 2
        : sourceCell.verticalAlign === "end"
          ? contentRect.y + freeHeight
          : contentRect.y;
    return Object.freeze({
      source: sourceCell,
      rect: freezeRect(x, y, measurement.width, height),
      contentRect,
      paragraph: measurement.paragraph,
      paragraphOrigin: Object.freeze({ x: contentRect.x, y: paragraphY }),
      paragraphResource: measurement.paragraphResource,
      textStyle: measurement.textStyle,
      paragraphStyle: measurement.paragraphStyle,
    });
  });
  return Object.freeze({
    kind: "grid",
    source,
    width: columnOffsets.at(-1) ?? 0,
    height: rowOffsets.at(-1) ?? 0,
    columnOffsets,
    rowOffsets,
    cells: Object.freeze(cells),
  });
}

function buildParagraph(
  id: string,
  text: string,
  inlineSize: number,
  textStyle: TextStyleSpec,
  paragraphStyle: ParagraphStyleSpec,
  options: AtomVisualIntrinsicLayoutOptions,
  stabilizeLineMetrics = false,
): Readonly<{
  readonly paragraph: ParagraphIntrinsicLayout;
  readonly resource: ParagraphLayoutResource;
}> {
  const prepared = prepareParagraphIntrinsicLayout({
    id,
    sourceText: text,
    inlineSize: Math.max(MINIMUM_PARAGRAPH_INLINE_SIZE, inlineSize),
    baseStyle: textStyle,
    paragraphStyle,
    ...(stabilizeLineMetrics ? { stabilizeLineMetrics: true as const } : {}),
  });
  const key = `paragraph:${id}`;
  const fingerprint = paragraphResourceFingerprint(
    options.graphicsProvider,
    prepared.paragraphInput,
  );
  const artifact =
    options.paragraphArtifacts.reuse(key, fingerprint) ??
    options.paragraphArtifacts.create(key, fingerprint, () =>
      options.graphicsProvider.createParagraph(prepared.paragraphInput),
    );
  return Object.freeze({
    paragraph: createParagraphIntrinsicLayoutFromArtifact(
      options.graphicsProvider,
      prepared,
      artifact,
    ),
    resource: Object.freeze({ key, fingerprint, artifact }),
  });
}

function textParagraphStyle(
  base: ParagraphStyleSpec | undefined,
  alignment: CanvasAtomTextVisual["alignment"],
  constrained: boolean,
): ParagraphStyleSpec {
  const textAlign = constrained ? (alignment ?? "start") : ("left" as const);
  return Object.freeze({
    ...base,
    textAlign,
    maxLines: 1,
    ellipsis: base?.ellipsis ?? "…",
  });
}

function gridParagraphStyle(
  base: ParagraphStyleSpec | undefined,
): ParagraphStyleSpec {
  return Object.freeze({
    ...(base?.textDirection === undefined
      ? {}
      : { textDirection: base.textDirection }),
    ...(base?.replaceTabCharacters === undefined
      ? {}
      : { replaceTabCharacters: base.replaceTabCharacters }),
    textAlign: "left",
  });
}

function gridCellTextStyle(
  base: TextStyleSpec,
  lineHeight: number | undefined,
): TextStyleSpec {
  if (lineHeight === undefined) {
    return base;
  }
  const resolved = requiredDimension(lineHeight, "atom grid line height");
  return Object.freeze({
    ...base,
    heightMultiplier: Math.max(1, resolved / base.fontSize),
  });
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

function prefixOffsets(
  values: readonly number[],
  label: string,
): readonly number[] {
  const result = [0];
  for (const value of values) {
    const dimension = requiredDimension(value, label);
    const next = result.at(-1)! + dimension;
    if (!Number.isFinite(next)) {
      throw new RangeError(`${label} geometry must remain finite`);
    }
    result.push(next);
  }
  return Object.freeze(result);
}

function validateCellAddress(
  cell: CanvasAtomGridCellVisual,
  rowSpan: number,
  columnSpan: number,
  rowCount: number,
  columnCount: number,
): void {
  if (
    !Number.isInteger(cell.row) ||
    !Number.isInteger(cell.column) ||
    cell.row < 0 ||
    cell.column < 0 ||
    cell.row + rowSpan > rowCount ||
    cell.column + columnSpan > columnCount
  ) {
    throw new RangeError(
      `Canvas atom grid cell (${cell.row.toString()}, ${cell.column.toString()}) exceeds its tracks`,
    );
  }
}

function positiveSpan(value: number | undefined, label: string): number {
  const resolved = value ?? 1;
  if (!Number.isInteger(resolved) || resolved <= 0) {
    throw new RangeError(`${label} must be a positive integer`);
  }
  return resolved;
}

function requiredDimension(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be finite and non-negative`);
  }
  return value;
}

function optionalDimension(
  value: number | undefined,
  label: string,
): number | undefined {
  return value === undefined ? undefined : requiredDimension(value, label);
}

function mergeTextStyles(
  base: CanvasTextStyle | undefined,
  override: CanvasTextStyle | undefined,
): CanvasTextStyle | undefined {
  return mergeCanvasTextStyleLayers(base, override);
}

function freezeRect(
  x: number,
  y: number,
  width: number,
  height: number,
): LayoutRect {
  return Object.freeze({ x, y, width, height });
}

function translatePoint(
  point: Readonly<{ readonly x: number; readonly y: number }>,
  dx: number,
  dy: number,
): Readonly<{ readonly x: number; readonly y: number }> {
  return Object.freeze({ x: point.x + dx, y: point.y + dy });
}
