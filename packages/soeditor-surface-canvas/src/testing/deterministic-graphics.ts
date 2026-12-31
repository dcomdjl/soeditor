import { TextIndexMap } from "@soeditor/render-kernel";
import type {
  CanvasGraphicsProvider,
  DirectedTextRect,
  GraphicsAffineTransform,
  GraphicsColor,
  GraphicsRect,
  ParagraphArtifact,
  ParagraphHit,
  ParagraphInput,
  ParagraphLineFragment,
  ParagraphPlaceholderRect,
  ParagraphRange,
  RasterCanvas,
  RasterSurface,
  TextStyleSpec,
  VisualCaretDirection,
} from "@soeditor/render-kernel";

export interface DeterministicCanvasGraphicsProviderOptions {
  /** Width assigned to each UTF-16 code unit when no exact override exists. */
  readonly unitWidth?: number;
  /** Exact text measurement overrides, useful for punctuation and marker fixtures. */
  readonly widthByText?: Readonly<Record<string, number>>;
  readonly fontRevision?: number;
  readonly measureText?: (text: string, style: TextStyleSpec) => number;
}

/**
 * Test-only backend with deterministic paragraph geometry.
 *
 * It implements the same paragraph/raster ownership contracts as CanvasKit
 * without loading WASM. Product code must use createCanvasKitGraphicsProvider.
 */
export function createDeterministicCanvasGraphicsProvider(
  options: DeterministicCanvasGraphicsProviderOptions = {},
): CanvasGraphicsProvider {
  const fontRevision = options.fontRevision ?? 1;
  if (!Number.isSafeInteger(fontRevision) || fontRevision < 0) {
    throw new RangeError(
      "Deterministic graphics fontRevision must be a non-negative safe integer",
    );
  }
  const unitWidth = options.unitWidth ?? 8;
  assertNonNegativeFinite(unitWidth, "unitWidth");
  const widthByText = Object.freeze({ ...(options.widthByText ?? {}) });
  const measureText = options.measureText;
  let disposed = false;
  const ownedParagraphs = new Set<DeterministicParagraphArtifact>();
  const ownedSurfaces = new Set<DeterministicRasterSurface>();

  const provider: CanvasGraphicsProvider = Object.freeze({
    fontRevision,
    get disposed(): boolean {
      return disposed;
    },
    createParagraph(input: ParagraphInput): ParagraphArtifact {
      if (disposed) {
        throw new Error("Deterministic CanvasGraphicsProvider is disposed");
      }
      const artifact = new DeterministicParagraphArtifact(
        input,
        fontRevision,
        unitWidth,
        widthByText,
        measureText,
        () => ownedParagraphs.delete(artifact),
      );
      ownedParagraphs.add(artifact);
      return artifact;
    },
    createRasterSurface(
      canvas: RasterCanvas,
      width: number,
      height: number,
    ): RasterSurface {
      if (disposed) {
        throw new Error("Deterministic CanvasGraphicsProvider is disposed");
      }
      const surface = new DeterministicRasterSurface(
        canvas,
        width,
        height,
        () => ownedSurfaces.delete(surface),
      );
      ownedSurfaces.add(surface);
      return surface;
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const paragraph of [...ownedParagraphs]) {
        paragraph.dispose();
      }
      for (const surface of [...ownedSurfaces]) {
        surface.dispose();
      }
    },
    [Symbol.dispose](): void {
      this.dispose();
    },
  });
  return provider;
}

function measuredTextWidth(
  measureText: ((text: string, style: TextStyleSpec) => number) | undefined,
  text: string,
  style: TextStyleSpec,
): number | undefined {
  if (measureText === undefined) {
    return undefined;
  }
  const width = measureText(text, style);
  assertNonNegativeFinite(width, "deterministic paragraph text width");
  return width;
}

interface DeterministicParagraphUnit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly width: number;
  readonly textAscent?: number;
  readonly textDescent?: number;
  readonly placeholderId?: string;
  readonly placeholderHeight?: number;
  readonly placeholderAlignment?:
    | "baseline"
    | "above-baseline"
    | "below-baseline"
    | "top"
    | "bottom"
    | "middle";
  readonly placeholderBaselineOffset?: number;
}

interface DeterministicParagraphLine {
  readonly fragment: ParagraphLineFragment;
  readonly units: readonly DeterministicParagraphUnit[];
}

class DeterministicParagraphArtifact implements ParagraphArtifact {
  readonly id: string;
  readonly text: string;
  readonly width: number;
  readonly height: number;
  readonly intrinsicWidths: Readonly<{
    readonly min: number;
    readonly max: number;
  }>;
  readonly fontRevision: number;
  readonly lines: readonly ParagraphLineFragment[];
  readonly unresolvedCodepoints = Object.freeze([] as number[]);
  readonly lineMetricResolution: ParagraphArtifact["lineMetricResolution"];
  readonly #layoutLines: readonly DeterministicParagraphLine[];
  readonly #placeholderRects: readonly ParagraphPlaceholderRect[];
  readonly #direction: "ltr" | "rtl";
  readonly #onDispose: () => void;
  #disposed = false;

  constructor(
    input: ParagraphInput,
    fontRevision: number,
    unitWidth: number,
    widthByText: Readonly<Record<string, number>>,
    measureText: ((text: string, style: TextStyleSpec) => number) | undefined,
    onDispose: () => void,
  ) {
    if (!Number.isFinite(input.width) || input.width < 0) {
      throw new RangeError(
        "Deterministic paragraph width must be a non-negative finite number",
      );
    }
    this.id = input.id;
    this.text = input.text;
    this.width = input.width;
    this.fontRevision = fontRevision;
    this.#direction = input.paragraphStyle?.textDirection ?? "ltr";
    this.#onDispose = onDispose;

    const lineMetricStyle = deterministicResolvedLineMetricStyle(input);
    this.lineMetricResolution =
      lineMetricStyle === undefined
        ? Object.freeze({ mode: "natural" as const })
        : Object.freeze({
            mode:
              (input.placeholders?.length ?? 0) === 0
                ? ("stable-primary" as const)
                : ("stable-placeholder" as const),
            style: lineMetricStyle,
          });
    const lineHeight = lineMetricStyle
      ? lineMetricStyle.fontSize * lineMetricStyle.heightMultiplier
      : input.baseStyle.fontSize * (input.baseStyle.heightMultiplier ?? 1);
    const ascent = lineHeight * 0.8;
    const descent = lineHeight - ascent;
    const placeholders = new Map(
      (input.placeholders ?? []).map((placeholder) => [
        placeholder.offset,
        placeholder,
      ]),
    );
    const runs = input.runs ?? [];
    const indexMap = new TextIndexMap(input.text);
    const boundaries = indexMap.graphemeBoundaries;
    const totalOverride =
      placeholders.size === 0 ? widthByText[input.text] : undefined;
    const totalUnits = Math.max(1, input.text.length);
    const units: DeterministicParagraphUnit[] = [];
    for (let index = 0; index < boundaries.length - 1; index += 1) {
      const start = boundaries[index]!;
      const end = boundaries[index + 1]!;
      const text = input.text.slice(start, end);
      const placeholder = placeholders.get(start);
      if (placeholder !== undefined) {
        units.push(
          Object.freeze({
            start,
            end,
            text,
            width: placeholder.width,
            placeholderId: placeholder.id,
            placeholderHeight: placeholder.height,
            placeholderAlignment: placeholder.alignment ?? "middle",
            ...(placeholder.baselineOffset === undefined
              ? {}
              : { placeholderBaselineOffset: placeholder.baselineOffset }),
          }),
        );
        continue;
      }
      const style =
        runs.find((run) => start >= run.start && start < run.end)?.style ??
        input.baseStyle;
      const fontScale = style.fontSize / input.baseStyle.fontSize;
      const measured =
        totalOverride === undefined
          ? (widthByText[text] ??
            measuredTextWidth(measureText, text, style) ??
            text.length * unitWidth * fontScale)
          : (totalOverride * (end - start)) / totalUnits;
      const spacing =
        text === "\n"
          ? 0
          : (style.letterSpacing ?? 0) +
            (text === " " ? (style.wordSpacing ?? 0) : 0);
      const styleHeight = style.fontSize * (style.heightMultiplier ?? 1);
      units.push(
        Object.freeze({
          start,
          end,
          text,
          width: text === "\n" ? 0 : Math.max(0, measured + spacing),
          textAscent: styleHeight * 0.8,
          textDescent: styleHeight * 0.2,
        }),
      );
    }

    let intrinsicLineWidth = 0;
    let maxIntrinsicWidth = 0;
    let minIntrinsicWidth = 0;
    for (const unit of units) {
      if (unit.text === "\n") {
        maxIntrinsicWidth = Math.max(maxIntrinsicWidth, intrinsicLineWidth);
        intrinsicLineWidth = 0;
      } else {
        intrinsicLineWidth += unit.width;
        minIntrinsicWidth = Math.max(minIntrinsicWidth, unit.width);
      }
    }
    this.intrinsicWidths = Object.freeze({
      min: minIntrinsicWidth,
      max: Math.max(maxIntrinsicWidth, intrinsicLineWidth),
    });
    const layoutLines: DeterministicParagraphLine[] = [];
    let cursor = 0;
    let lineIndex = 0;
    let lineY = 0;
    while (cursor < units.length || (units.length === 0 && lineIndex === 0)) {
      const lineUnits: DeterministicParagraphUnit[] = [];
      const startOffset = units[cursor]?.start ?? 0;
      let lineWidth = 0;
      let hardBreak = false;
      let consumedEnd = startOffset;
      while (cursor < units.length) {
        const unit = units[cursor]!;
        if (unit.text === "\n") {
          hardBreak = true;
          consumedEnd = unit.end;
          cursor += 1;
          break;
        }
        if (
          lineUnits.length > 0 &&
          lineWidth + unit.width > input.width + 0.0001
        ) {
          break;
        }
        lineUnits.push(unit);
        lineWidth += unit.width;
        consumedEnd = unit.end;
        cursor += 1;
      }
      const endOffset = lineUnits.at(-1)?.end ?? startOffset;
      const lineText = input.text.slice(startOffset, endOffset);
      const trimmedText = lineText.replace(/\s+$/u, "");
      const endExcludingWhitespace = startOffset + trimmedText.length;
      const vertical =
        lineMetricStyle === undefined
          ? deterministicLineVerticalMetrics(
              lineUnits,
              lineHeight,
              ascent,
              descent,
            )
          : Object.freeze({ height: lineHeight, ascent, descent });
      const fragment = Object.freeze({
        paragraphId: input.id,
        fontRevision,
        lineIndex,
        startOffset,
        endOffset,
        endExcludingWhitespace,
        endIncludingNewline: hardBreak ? consumedEnd : endOffset,
        hardBreak,
        x: 0,
        y: lineY,
        width: lineWidth,
        height: vertical.height,
        ascent: vertical.ascent,
        descent: vertical.descent,
        baseline: lineY + vertical.ascent,
      }) satisfies ParagraphLineFragment;
      layoutLines.push(
        Object.freeze({
          fragment,
          units: Object.freeze(lineUnits),
        }),
      );
      lineY += vertical.height;
      lineIndex += 1;
      if (cursor >= units.length && hardBreak) {
        const empty = Object.freeze({
          paragraphId: input.id,
          fontRevision,
          lineIndex,
          startOffset: consumedEnd,
          endOffset: consumedEnd,
          endExcludingWhitespace: consumedEnd,
          endIncludingNewline: consumedEnd,
          hardBreak: false,
          x: 0,
          y: lineY,
          width: 0,
          height: lineHeight,
          ascent,
          descent,
          baseline: lineY + ascent,
        }) satisfies ParagraphLineFragment;
        layoutLines.push(
          Object.freeze({ fragment: empty, units: Object.freeze([]) }),
        );
        lineY += lineHeight;
        lineIndex += 1;
      }
    }
    this.#layoutLines = Object.freeze(layoutLines);
    this.lines = Object.freeze(layoutLines.map((line) => line.fragment));
    this.height = lineY;
    this.#placeholderRects = Object.freeze(
      layoutLines.flatMap((line) => {
        let x = 0;
        const values: ParagraphPlaceholderRect[] = [];
        for (const unit of line.units) {
          if (
            unit.placeholderId !== undefined &&
            unit.placeholderHeight !== undefined
          ) {
            const y = placeholderY(
              line.fragment,
              unit.placeholderHeight,
              unit.placeholderAlignment ?? "middle",
              unit.placeholderBaselineOffset,
            );
            values.push(
              Object.freeze({
                id: unit.placeholderId,
                offset: unit.start,
                x:
                  line.fragment.x +
                  (this.#direction === "rtl"
                    ? line.fragment.width - x - unit.width
                    : x),
                y,
                width: unit.width,
                height: unit.placeholderHeight,
                direction: this.#direction,
              }),
            );
          }
          x += unit.width;
        }
        return values;
      }),
    );
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  hitTest(x: number, y: number): ParagraphHit {
    this.#assertActive();
    const line =
      this.#layoutLines.find(
        (candidate) =>
          y >= candidate.fragment.y &&
          y < candidate.fragment.y + candidate.fragment.height,
      ) ?? (y < 0 ? this.#layoutLines[0] : this.#layoutLines.at(-1))!;
    if (line.units.length === 0) {
      return Object.freeze({
        offset: line.fragment.startOffset,
        affinity: "downstream",
      });
    }
    const localX = x - line.fragment.x;
    let cursorX = 0;
    const physicalUnits =
      this.#direction === "rtl" ? [...line.units].reverse() : line.units;
    for (const unit of physicalUnits) {
      const midpoint = cursorX + unit.width / 2;
      if (localX <= midpoint) {
        return Object.freeze({
          offset: this.#direction === "rtl" ? unit.end : unit.start,
          affinity: this.#direction === "rtl" ? "upstream" : "downstream",
        });
      }
      if (localX <= cursorX + unit.width) {
        return Object.freeze({
          offset: this.#direction === "rtl" ? unit.start : unit.end,
          affinity: this.#direction === "rtl" ? "downstream" : "upstream",
        });
      }
      cursorX += unit.width;
    }
    return Object.freeze({
      offset:
        this.#direction === "rtl"
          ? line.fragment.startOffset
          : line.fragment.endOffset,
      affinity: this.#direction === "rtl" ? "downstream" : "upstream",
    });
  }

  visualCaretNeighbor(
    offset: number,
    affinity: ParagraphHit["affinity"],
    direction: VisualCaretDirection,
  ): ParagraphHit | null {
    this.#assertActive();
    if (affinity !== "upstream" && affinity !== "downstream") {
      throw new RangeError("Deterministic caret affinity is invalid");
    }
    if (direction !== "left" && direction !== "right") {
      throw new RangeError("Deterministic visual caret direction is invalid");
    }
    const boundariesForLine = (
      line: DeterministicParagraphLine,
    ): readonly number[] => {
      const offsets = [
        line.fragment.startOffset,
        ...line.units.map((unit) => unit.end),
      ];
      return this.#direction === "rtl"
        ? Object.freeze(offsets.reverse())
        : Object.freeze(offsets);
    };
    const containing = this.#layoutLines.filter((line) =>
      boundariesForLine(line).includes(offset),
    );
    const current =
      containing.find((line) =>
        affinity === "upstream"
          ? line.fragment.endOffset === offset
          : line.fragment.startOffset === offset,
      ) ?? containing[0];
    if (current === undefined) {
      throw new RangeError(
        `Deterministic paragraph has no caret boundary at ${offset}`,
      );
    }
    const currentLineOrder = this.#layoutLines.indexOf(current);
    const currentOffsets = boundariesForLine(current);
    const currentIndex = currentOffsets.indexOf(offset);
    const adjacent =
      currentOffsets[currentIndex + (direction === "left" ? -1 : 1)];
    if (adjacent !== undefined) {
      return deterministicCaretHit(current, adjacent);
    }

    const nextLineOrder =
      direction === "left"
        ? this.#direction === "ltr"
          ? currentLineOrder - 1
          : currentLineOrder + 1
        : this.#direction === "ltr"
          ? currentLineOrder + 1
          : currentLineOrder - 1;
    const nextLine = this.#layoutLines[nextLineOrder];
    if (nextLine === undefined) {
      return null;
    }
    const nextOffsets = boundariesForLine(nextLine);
    const nextOffset =
      direction === "left" ? nextOffsets.at(-1)! : nextOffsets[0]!;
    return deterministicCaretHit(nextLine, nextOffset);
  }

  rangeRects(range: ParagraphRange): readonly DirectedTextRect[] {
    this.#assertActive();
    if (
      !Number.isSafeInteger(range.start) ||
      !Number.isSafeInteger(range.end) ||
      range.start < 0 ||
      range.end < range.start ||
      range.end > this.text.length
    ) {
      throw new RangeError("Deterministic paragraph range is invalid");
    }
    if (range.start === range.end) {
      return Object.freeze([]);
    }
    return Object.freeze(
      this.#layoutLines.flatMap((line) => {
        const start = Math.max(range.start, line.fragment.startOffset);
        const end = Math.min(range.end, line.fragment.endOffset);
        if (end <= start) {
          return [];
        }
        const startX = physicalLineXForOffset(line, start, this.#direction);
        const endX = physicalLineXForOffset(line, end, this.#direction);
        return [
          Object.freeze({
            x: Math.min(startX, endX),
            y: line.fragment.y,
            width: Math.abs(endX - startX),
            height: line.fragment.height,
            direction: this.#direction,
          }),
        ];
      }),
    );
  }

  sourceLineRects(range: ParagraphRange): readonly DirectedTextRect[] {
    this.rangeRects(range);
    return Object.freeze(
      this.#layoutLines.flatMap((line) => {
        const units = line.units.filter(
          (unit) => unit.start < range.end && unit.end > range.start,
        );
        if (units.length === 0) return [];
        let top = Infinity,
          bottom = -Infinity;
        for (const unit of units) {
          const placeholder =
            unit.placeholderId === undefined
              ? undefined
              : this.#placeholderRects.find(
                  (rect) => rect.id === unit.placeholderId,
                );
          top = Math.min(
            top,
            placeholder?.y ??
              line.fragment.baseline -
                (unit.textAscent ?? line.fragment.ascent),
          );
          bottom = Math.max(
            bottom,
            placeholder === undefined
              ? line.fragment.baseline +
                  (unit.textDescent ?? line.fragment.descent)
              : placeholder.y + placeholder.height,
          );
        }
        const x1 = physicalLineXForOffset(
            line,
            units[0]!.start,
            this.#direction,
          ),
          x2 = physicalLineXForOffset(line, units.at(-1)!.end, this.#direction);
        return [
          Object.freeze({
            x: Math.min(x1, x2),
            y: top,
            width: Math.abs(x2 - x1),
            height: bottom - top,
            direction: this.#direction,
          }),
        ];
      }),
    );
  }

  placeholderRects(): readonly ParagraphPlaceholderRect[] {
    this.#assertActive();
    return this.#placeholderRects;
  }

  paint(surface: RasterSurface, _x: number, _y: number): void {
    this.#assertActive();
    if (surface.disposed) {
      throw new Error("Deterministic paragraph paint surface is disposed");
    }
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#onDispose();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  #assertActive(): void {
    if (this.#disposed) {
      throw new Error("Deterministic paragraph artifact is disposed");
    }
  }
}

function deterministicCaretHit(
  line: DeterministicParagraphLine,
  offset: number,
): ParagraphHit {
  return Object.freeze({
    offset,
    affinity: offset === line.fragment.startOffset ? "downstream" : "upstream",
  });
}

function deterministicLineVerticalMetrics(
  units: readonly DeterministicParagraphUnit[],
  baseHeight: number,
  baseAscent: number,
  baseDescent: number,
): Readonly<{
  readonly height: number;
  readonly ascent: number;
  readonly descent: number;
}> {
  let resolvedAscent = baseAscent;
  let resolvedDescent = baseDescent;
  let minimumHeight = baseHeight;
  let hasTopAlignedPlaceholder = false;
  let hasBottomAlignedPlaceholder = false;
  for (const unit of units) {
    resolvedAscent = Math.max(resolvedAscent, unit.textAscent ?? 0);
    resolvedDescent = Math.max(resolvedDescent, unit.textDescent ?? 0);
    const height = unit.placeholderHeight;
    if (height === undefined) {
      continue;
    }
    const alignment = unit.placeholderAlignment ?? "middle";
    if (alignment === "baseline") {
      const placeholderAscent = Math.min(
        height,
        Math.max(0, unit.placeholderBaselineOffset ?? height),
      );
      resolvedAscent = Math.max(resolvedAscent, placeholderAscent);
      resolvedDescent = Math.max(resolvedDescent, height - placeholderAscent);
    } else if (alignment === "above-baseline") {
      resolvedAscent = Math.max(resolvedAscent, height);
    } else if (alignment === "below-baseline") {
      resolvedDescent = Math.max(resolvedDescent, height);
    } else {
      minimumHeight = Math.max(minimumHeight, height);
      hasTopAlignedPlaceholder ||= alignment === "top";
      hasBottomAlignedPlaceholder ||= alignment === "bottom";
    }
  }
  const constrainedHeight = resolvedAscent + resolvedDescent;
  const extra = Math.max(0, minimumHeight - constrainedHeight);
  if (hasTopAlignedPlaceholder && !hasBottomAlignedPlaceholder) {
    resolvedDescent += extra;
  } else if (hasBottomAlignedPlaceholder && !hasTopAlignedPlaceholder) {
    resolvedAscent += extra;
  } else {
    resolvedAscent += extra / 2;
    resolvedDescent += extra / 2;
  }
  return Object.freeze({
    height: resolvedAscent + resolvedDescent,
    ascent: resolvedAscent,
    descent: resolvedDescent,
  });
}

function placeholderY(
  line: ParagraphLineFragment,
  height: number,
  alignment: NonNullable<DeterministicParagraphUnit["placeholderAlignment"]>,
  baselineOffset: number | undefined,
): number {
  switch (alignment) {
    case "baseline":
      return line.baseline - (baselineOffset ?? height);
    case "above-baseline":
      return line.baseline - height;
    case "below-baseline":
      return line.baseline;
    case "top":
      return line.y;
    case "bottom":
      return line.y + line.height - height;
    case "middle":
      return line.y + (line.height - height) / 2;
  }
}

function lineXForOffset(
  line: DeterministicParagraphLine,
  offset: number,
): number {
  let x = 0;
  for (const unit of line.units) {
    if (offset <= unit.start) {
      return x;
    }
    x += unit.width;
    if (offset <= unit.end) {
      return x;
    }
  }
  return x;
}

function physicalLineXForOffset(
  line: DeterministicParagraphLine,
  offset: number,
  direction: "ltr" | "rtl",
): number {
  const logicalX = lineXForOffset(line, offset);
  return (
    line.fragment.x +
    (direction === "rtl" ? line.fragment.width - logicalX : logicalX)
  );
}

function deterministicResolvedLineMetricStyle(
  input: ParagraphInput,
): ParagraphInput["lineMetricStyle"] {
  const tuple = input.lineMetricStyle;
  if (tuple === undefined) return undefined;
  // Mirror the CanvasKit backend: the forced strut is the larger of the run
  // tuple and the block (base style) strut. Deterministic boxes share one
  // ascent/descent ratio, so the taller recipe always contains the other.
  const base = input.baseStyle;
  if (base.heightMultiplier === undefined) return undefined;
  const baseHeight = base.fontSize * base.heightMultiplier;
  const style =
    baseHeight > tuple.fontSize * tuple.heightMultiplier
      ? Object.freeze({
          fontFamily: base.fontFamilies[0]!,
          fontSize: base.fontSize,
          ...(base.fontWeight === undefined
            ? {}
            : { fontWeight: base.fontWeight }),
          ...(base.fontWidth === undefined
            ? {}
            : { fontWidth: base.fontWidth }),
          ...(base.fontSlant === undefined
            ? {}
            : { fontSlant: base.fontSlant }),
          heightMultiplier: base.heightMultiplier,
          ...(base.halfLeading === undefined
            ? {}
            : { halfLeading: base.halfLeading }),
        })
      : tuple;
  const lineHeight = style.fontSize * style.heightMultiplier;
  const ascent = lineHeight * 0.8;
  const descent = lineHeight - ascent;
  const fits = (input.placeholders ?? []).every((placeholder) => {
    const baselineOffset = placeholder.baselineOffset;
    return (
      placeholder.alignment === "baseline" &&
      placeholder.baseline !== "ideographic" &&
      baselineOffset !== undefined &&
      baselineOffset <= ascent + 0.0001 &&
      placeholder.height - baselineOffset <= descent + 0.0001
    );
  });
  return fits ? style : undefined;
}

class DeterministicRasterSurface implements RasterSurface {
  readonly backend = "software" as const;
  readonly canvas: RasterCanvas;
  readonly #onDispose: () => void;
  #width: number;
  #height: number;
  #disposed = false;
  #saveDepth = 0;

  constructor(
    canvas: RasterCanvas,
    width: number,
    height: number,
    onDispose: () => void,
  ) {
    this.canvas = canvas;
    this.#width = positiveSafeInteger(width, "raster width");
    this.#height = positiveSafeInteger(height, "raster height");
    this.#onDispose = onDispose;
    this.canvas.width = width;
    this.canvas.height = height;
  }

  get width(): number {
    return this.#width;
  }

  get height(): number {
    return this.#height;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  clear(_color: GraphicsColor): void {
    this.#assertActive();
  }

  save(): void {
    this.#assertActive();
    this.#saveDepth += 1;
  }

  restore(): void {
    this.#assertActive();
    if (this.#saveDepth === 0) {
      throw new Error("Deterministic raster restore requires save");
    }
    this.#saveDepth -= 1;
  }

  concat(_transform: GraphicsAffineTransform): void {
    this.#assertActive();
  }

  clipRect(_rect: GraphicsRect): void {
    this.#assertActive();
  }

  resize(width: number, height: number): void {
    this.#assertActive();
    this.#width = positiveSafeInteger(width, "raster width");
    this.#height = positiveSafeInteger(height, "raster height");
    this.canvas.width = width;
    this.canvas.height = height;
  }

  flush(): void {
    this.#assertActive();
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#saveDepth = 0;
    this.#onDispose();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  #assertActive(): void {
    if (this.#disposed) {
      throw new Error("Deterministic raster surface is disposed");
    }
  }
}

function positiveSafeInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
  return value;
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative finite number`);
  }
}
