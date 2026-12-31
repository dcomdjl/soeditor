import { pointInRect, unionRects } from "../shared/geometry.js";
import { TextIndexMap } from "../graphics/text-index-map.js";
import type {
  CaretAffinity,
  DirectedTextRect,
  GraphicsRect,
  ParagraphRange,
  RasterSurface,
  VisualCaretDirection,
} from "../graphics/types.js";
import {
  registerParagraphIntrinsicGeometryView,
  nativeParagraphSourceLineRects,
  type ParagraphInlineFormattingContext,
  type ParagraphFormattingContextAddress,
  type ParagraphIntrinsicCaret,
  type ParagraphIntrinsicHit,
  type ParagraphIntrinsicLayout,
  type ParagraphIntrinsicLine,
  type ParagraphIntrinsicSelection,
} from "./paragraph-intrinsic-layout.js";

/**
 * One source-preserving view over the outer and nested native paragraphs.
 * The outer SkParagraph owns flow placement; the inner SkParagraphs own every
 * glyph inside their placeholders. All public offsets stay in the original
 * concatenated source, so editable TextNode mappings never become atom maps.
 */
export function createInlineFormattingGeometry(
  outer: ParagraphIntrinsicLayout,
  contexts: readonly ParagraphInlineFormattingContext[],
): ParagraphIntrinsicLayout {
  if (contexts.length === 0) return outer;
  return new InlineFormattingGeometry(outer, contexts);
}

class InlineFormattingGeometry implements ParagraphIntrinsicLayout {
  readonly kind = "paragraph" as const;
  readonly inlineContexts: readonly ParagraphInlineFormattingContext[];
  readonly lines: readonly ParagraphIntrinsicLine[];
  readonly flowLines: ParagraphIntrinsicLayout["flowLines"];
  readonly placeholders: ParagraphIntrinsicLayout["placeholders"];
  readonly textRuns: ParagraphIntrinsicLayout["textRuns"];
  readonly paintBounds: GraphicsRect;
  readonly unresolvedCodepoints: readonly number[];
  readonly sourceGraphemeBoundaries: readonly number[];
  readonly #outer: ParagraphIntrinsicLayout;
  readonly #outerIndexMap: TextIndexMap;
  readonly #outerLines: readonly number[];
  readonly #contextLines = new Map<
    ParagraphInlineFormattingContext,
    readonly number[]
  >();

  constructor(
    outer: ParagraphIntrinsicLayout,
    contexts: readonly ParagraphInlineFormattingContext[],
  ) {
    this.#outer = outer;
    this.#outerIndexMap = new TextIndexMap(outer.paragraphText);
    this.inlineContexts = Object.freeze([...contexts]);
    this.unresolvedCodepoints = Object.freeze([
      ...new Set([
        ...outer.unresolvedCodepoints,
        ...contexts.flatMap(
          (context) => context.paragraph.unresolvedCodepoints,
        ),
      ]),
    ]);
    this.sourceGraphemeBoundaries = Object.freeze(
      [
        ...new Set([
          ...outer.sourceGraphemeBoundaries!,
          ...contexts.flatMap((context) =>
            context.paragraph.sourceGraphemeBoundaries!.map(
              (offset) => context.start + offset,
            ),
          ),
        ]),
      ].sort((a, b) => a - b),
    );
    const lines: ParagraphIntrinsicLine[] = [];
    this.#outerLines = Object.freeze(
      outer.lines.map((line) => {
        const index = lines.length;
        lines.push(Object.freeze({ ...line, lineIndex: index }));
        return index;
      }),
    );
    for (const context of contexts) {
      const { x, y } = context.paragraphOrigin;
      this.#contextLines.set(
        context,
        Object.freeze(
          context.paragraph.lines.map((line) => {
            const index = lines.length;
            lines.push(
              Object.freeze({
                ...line,
                lineIndex: index,
                sourceStart: context.start + line.sourceStart,
                sourceEnd: context.start + line.sourceEnd,
                sourceEndExcludingWhitespace:
                  context.start + line.sourceEndExcludingWhitespace,
                sourceEndIncludingNewline:
                  context.start + line.sourceEndIncludingNewline,
                rect: translateRect(line.rect, x, y),
                baseline: line.baseline + y,
              }),
            );
            return index;
          }),
        ),
      );
    }
    this.lines = Object.freeze(lines);
    this.flowLines = Object.freeze(
      outer.flowLines.map((line) =>
        Object.freeze({
          ...line,
          lineIndex: this.#outerLines[line.lineIndex]!,
        }),
      ),
    );
    const contextKeys = new Set(contexts.map((context) => context.key));
    this.placeholders = Object.freeze([
      ...outer.placeholders.filter(
        (placeholder) => !contextKeys.has(placeholder.id),
      ),
      ...contexts.flatMap((context) =>
        context.paragraph.placeholders.map((placeholder) =>
          Object.freeze({
            ...placeholder,
            start: placeholder.start + context.start,
            end: placeholder.end + context.start,
            rect: translateRect(
              placeholder.rect,
              context.paragraphOrigin.x,
              context.paragraphOrigin.y,
            ),
          }),
        ),
      ),
    ]);
    this.textRuns = Object.freeze([
      ...outer.textRuns,
      ...contexts.flatMap((context) =>
        context.paragraph.textRuns.map((run) =>
          Object.freeze({
            ...run,
            start: run.start + context.start,
            end: run.end + context.start,
            rects: Object.freeze(
              run.rects.map((rect) =>
                translateRect(
                  rect,
                  context.paragraphOrigin.x,
                  context.paragraphOrigin.y,
                ),
              ),
            ),
          }),
        ),
      ),
    ]);
    this.paintBounds = contexts.reduce(
      (bounds, context) =>
        unionRects(
          bounds,
          translateRect(
            context.paragraph.paintBounds,
            context.paragraphOrigin.x,
            context.paragraphOrigin.y,
          ),
        ),
      outer.paintBounds,
    );
    registerParagraphIntrinsicGeometryView(this, outer);
  }

  get lineMetricMode() {
    return this.#outer.lineMetricMode;
  }
  get lineMetricEligibility() {
    return this.#outer.lineMetricEligibility;
  }
  get id() {
    return this.#outer.id;
  }
  get sourceText() {
    return this.#outer.sourceText;
  }
  get paragraphText() {
    return this.#outer.paragraphText;
  }
  get inlineSize() {
    return this.#outer.inlineSize;
  }
  get width() {
    return this.#outer.width;
  }
  get height() {
    return this.#outer.height;
  }
  get fontRevision() {
    return this.#outer.fontRevision;
  }
  get offsetMap() {
    return this.#outer.offsetMap;
  }
  get flowHeight() {
    return this.#outer.flowHeight;
  }
  get nativeOriginY() {
    return this.#outer.nativeOriginY;
  }
  get disposed() {
    return (
      this.#outer.disposed ||
      this.inlineContexts.some((context) => context.paragraph.disposed)
    );
  }

  hitTest(x: number, y: number): ParagraphIntrinsicHit {
    const context = [...this.inlineContexts]
      .reverse()
      .find(
        (candidate) =>
          pointInRect(x, y, candidate.rect) ||
          pointInRect(
            x,
            y,
            translateRect(
              candidate.paragraph.paintBounds,
              candidate.paragraphOrigin.x,
              candidate.paragraphOrigin.y,
            ),
          ),
      );
    if (context === undefined) return this.#outer.hitTest(x, y);
    const hit = context.paragraph.hitTest(
      x - context.paragraphOrigin.x,
      y - context.paragraphOrigin.y,
    );
    return this.#mapHit(context, hit);
  }

  caretRect(
    sourceOffset: number,
    affinity: CaretAffinity,
    formattingContext?: ParagraphFormattingContextAddress,
  ): ParagraphIntrinsicCaret {
    const context = this.#contextAtOffset(
      sourceOffset,
      affinity,
      formattingContext,
    );
    if (
      context === undefined ||
      (formattingContext?.key === context.key &&
        formattingContext.edge !== undefined)
    ) {
      const caret = this.#outer.caretRect(
        sourceOffset,
        affinity,
        formattingContext,
      );
      const textBox = this.#outerTextCaretBox(caret);
      return Object.freeze({
        ...caret,
        lineIndex: this.#outerLines[caret.lineIndex]!,
        ...(textBox === undefined
          ? {}
          : {
              rect: Object.freeze({
                ...caret.rect,
                y: textBox.y,
                height: textBox.height,
              }),
            }),
      });
    }
    const caret = context.paragraph.caretRect(
      sourceOffset - context.start,
      affinity,
      formattingContext?.key === context.key ? undefined : formattingContext,
    );
    return Object.freeze({
      ...caret,
      sourceOffset: caret.sourceOffset + context.start,
      paragraphOffset: this.offsetMap.sourceToParagraph(
        sourceOffset,
        affinity === "upstream" ? "floor" : "ceil",
      ),
      lineIndex: this.#contextLines.get(context)![caret.lineIndex]!,
      rect: translateRect(
        caret.rect,
        context.paragraphOrigin.x,
        context.paragraphOrigin.y,
      ),
      ...(formattingContext === undefined ? {} : { formattingContext }),
    });
  }

  visualCaretNeighbor(
    sourceOffset: number,
    affinity: CaretAffinity,
    direction: VisualCaretDirection,
    formattingContext?: ParagraphFormattingContextAddress,
  ): ParagraphIntrinsicHit | null {
    if (formattingContext !== undefined) {
      const context = this.#contextAtOffset(
        sourceOffset,
        affinity,
        formattingContext,
      )!;
      const localAddress =
        formattingContext.key === context.key ? undefined : formattingContext;
      if (localAddress !== undefined || formattingContext.edge === undefined) {
        const neighbor = context.paragraph.visualCaretNeighbor(
          sourceOffset - context.start,
          affinity,
          direction,
          localAddress,
        );
        if (neighbor !== null) return this.#mapHit(context, neighbor);
        return this.#contextBoundaryHit(context, direction);
      }
      const outward = this.#contextBoundaryHit(context, direction);
      if (outward.formattingContext!.edge !== formattingContext.edge)
        return this.#enterContext(context, direction);
      const neighbor = this.#outer.visualCaretNeighbor(
        sourceOffset,
        affinity,
        direction,
        formattingContext,
      );
      if (neighbor === null) return null;
      const crossed = this.inlineContexts.find(
        (candidate) =>
          candidate.key === neighbor.formattingContext?.key &&
          candidate !== context,
      );
      return crossed === undefined
        ? neighbor
        : this.#enterContext(crossed, direction);
    }
    const context = this.#contextAtOffset(sourceOffset, affinity);
    if (context !== undefined) {
      const neighbor = context.paragraph.visualCaretNeighbor(
        sourceOffset - context.start,
        affinity,
        direction,
      );
      if (neighbor !== null) return this.#mapHit(context, neighbor);
    }
    const neighbor = this.#outer.visualCaretNeighbor(
      sourceOffset,
      affinity,
      direction,
    );
    if (neighbor === null) return null;
    const crossed = this.inlineContexts.find(
      (candidate) =>
        candidate !== context &&
        Math.min(sourceOffset, neighbor.sourceOffset) <= candidate.start &&
        Math.max(sourceOffset, neighbor.sourceOffset) >= candidate.end &&
        (sourceOffset !== neighbor.sourceOffset ||
          candidate.start === candidate.end),
    );
    if (crossed === undefined) return neighbor;
    const first = crossed.paragraph.caretRect(0, "downstream");
    const last = crossed.paragraph.caretRect(
      crossed.end - crossed.start,
      "upstream",
    );
    const enterFirst =
      direction === "right"
        ? first.rect.x <= last.rect.x
        : first.rect.x >= last.rect.x;
    return this.#mapHit(
      crossed,
      enterFirst
        ? { sourceOffset: 0, paragraphOffset: 0, affinity: "downstream" }
        : {
            sourceOffset: crossed.end - crossed.start,
            paragraphOffset: crossed.paragraph.paragraphText.length,
            affinity: "upstream",
          },
    );
  }

  selectionRects(sourceRange: ParagraphRange): ParagraphIntrinsicSelection {
    const { start, end } = sourceRange;
    this.#validateSourceRange(sourceRange);
    const rects: DirectedTextRect[] = [];
    let cursor = start;
    for (const context of this.inlineContexts) {
      if (context.end <= start || context.start >= end) continue;
      if (cursor < context.start)
        rects.push(
          ...this.#outer.selectionRects({
            start: cursor,
            end: Math.min(end, context.start),
          }).rects,
        );
      const selection = context.paragraph.selectionRects({
        start: Math.max(start, context.start) - context.start,
        end: Math.min(end, context.end) - context.start,
      });
      rects.push(
        ...selection.rects.map((rect) =>
          translateRect(
            rect,
            context.paragraphOrigin.x,
            context.paragraphOrigin.y,
          ),
        ),
      );
      cursor = Math.max(cursor, context.end);
    }
    if (cursor < end)
      rects.push(...this.#outer.selectionRects({ start: cursor, end }).rects);
    return Object.freeze({
      sourceRange: Object.freeze({ start, end }),
      paragraphRange: Object.freeze({
        start: this.offsetMap.sourceToParagraph(start, "floor"),
        end: this.offsetMap.sourceToParagraph(end, "ceil"),
      }),
      rects: Object.freeze(rects),
    });
  }

  selectionLineRects(sourceRange: ParagraphRange): readonly DirectedTextRect[] {
    const { start, end } = sourceRange;
    this.#validateSourceRange(sourceRange);
    const rects: DirectedTextRect[] = [];
    let cursor = start;
    const appendOuter = (lo: number, hi: number): void => {
      if (lo < hi)
        rects.push(
          ...nativeParagraphSourceLineRects(this.#outer, {
            start: this.offsetMap.sourceToParagraph(lo, "floor"),
            end: this.offsetMap.sourceToParagraph(hi, "ceil"),
          }),
        );
    };
    for (const context of this.inlineContexts) {
      if (context.end <= start || context.start >= end) continue;
      appendOuter(cursor, Math.min(end, context.start));
      const range = {
        start: Math.max(start, context.start) - context.start,
        end: Math.min(end, context.end) - context.start,
      };
      const child =
        context.paragraph.selectionLineRects?.(range) ??
        nativeParagraphSourceLineRects(context.paragraph, {
          start: context.paragraph.offsetMap.sourceToParagraph(
            range.start,
            "floor",
          ),
          end: context.paragraph.offsetMap.sourceToParagraph(range.end, "ceil"),
        });
      rects.push(
        ...child.map((rect) =>
          translateRect(
            rect,
            context.paragraphOrigin.x,
            context.paragraphOrigin.y,
          ),
        ),
      );
      cursor = Math.max(cursor, context.end);
    }
    appendOuter(cursor, end);
    return Object.freeze(rects);
  }

  paint(surface: RasterSurface, x: number, y: number): void {
    this.#outer.paint(surface, x, y);
    for (const context of this.inlineContexts)
      context.paragraph.paint(
        surface,
        x + context.paragraphOrigin.x,
        y + context.paragraphOrigin.y,
      );
  }

  dispose(): void {
    this.#outer.dispose();
  }
  [Symbol.dispose](): void {
    this.dispose();
  }

  #validateSourceRange({ start, end }: ParagraphRange): void {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end > this.sourceText.length
    ) {
      throw new RangeError(
        "Invalid source range for inline formatting selection",
      );
    }
  }

  #outerTextCaretBox(caret: ParagraphIntrinsicCaret): GraphicsRect | undefined {
    const boundaries = this.#outerIndexMap.graphemeBoundaries;
    const index = boundaries.indexOf(caret.paragraphOffset);
    if (index < 0) return undefined;
    const previous = boundaries[index - 1],
      next = boundaries[index + 1];
    const before =
      previous === undefined
        ? undefined
        : { start: previous, end: caret.paragraphOffset };
    const after =
      next === undefined
        ? undefined
        : { start: caret.paragraphOffset, end: next };
    for (const range of caret.affinity === "upstream"
      ? [before, after]
      : [after, before]) {
      if (
        range === undefined ||
        this.#outer.placeholders.some((p) => p.paragraphOffset === range.start)
      )
        continue;
      const rect = nativeParagraphSourceLineRects(this.#outer, range).find(
        (rect) =>
          rect.y < caret.rect.y + caret.rect.height &&
          rect.y + rect.height > caret.rect.y,
      );
      if (rect !== undefined) return rect;
    }
    return undefined;
  }

  #contextAtOffset(
    offset: number,
    affinity: CaretAffinity,
    address?: ParagraphFormattingContextAddress,
  ): ParagraphInlineFormattingContext | undefined {
    if (address !== undefined) {
      const context = this.inlineContexts.find(
        (candidate) =>
          candidate.key === address.key ||
          paragraphContainsContext(candidate.paragraph, address.key),
      );
      if (
        context === undefined ||
        offset < context.start ||
        offset > context.end
      ) {
        throw new RangeError(
          "Caret query does not address a current inline formatting context",
        );
      }
      return context;
    }
    return this.inlineContexts.find(
      (context) =>
        (offset > context.start && offset < context.end) ||
        (offset === context.start && affinity === "downstream") ||
        (offset === context.end && affinity === "upstream"),
    );
  }

  #mapHit(
    context: ParagraphInlineFormattingContext,
    hit: ParagraphIntrinsicHit,
  ): ParagraphIntrinsicHit {
    const sourceOffset = context.start + hit.sourceOffset;
    return Object.freeze({
      sourceOffset,
      affinity: hit.affinity,
      paragraphOffset: this.offsetMap.sourceToParagraph(
        sourceOffset,
        hit.affinity === "upstream" ? "floor" : "ceil",
      ),
      formattingContext:
        hit.formattingContext ?? Object.freeze({ key: context.key }),
    });
  }

  #contextBoundaryHit(
    context: ParagraphInlineFormattingContext,
    direction: VisualCaretDirection,
  ): ParagraphIntrinsicHit {
    const before = this.#outer.caretRect(context.start, "downstream", {
      key: context.key,
      edge: "before",
    });
    const after = this.#outer.caretRect(context.end, "upstream", {
      key: context.key,
      edge: "after",
    });
    const forward =
      after.rect.x === before.rect.x
        ? before.direction === "ltr"
        : after.rect.x > before.rect.x;
    const edge =
      (direction === "right") === forward
        ? ("after" as const)
        : ("before" as const);
    const caret = edge === "before" ? before : after;
    return Object.freeze({
      sourceOffset: caret.sourceOffset,
      paragraphOffset: caret.paragraphOffset,
      affinity: caret.affinity,
      formattingContext: Object.freeze({ key: context.key, edge }),
    });
  }

  #enterContext(
    context: ParagraphInlineFormattingContext,
    direction: VisualCaretDirection,
  ): ParagraphIntrinsicHit {
    const first = context.paragraph.caretRect(0, "downstream");
    const last = context.paragraph.caretRect(
      context.end - context.start,
      "upstream",
    );
    const enterFirst =
      direction === "right"
        ? first.rect.x <= last.rect.x
        : first.rect.x >= last.rect.x;
    return this.#mapHit(
      context,
      enterFirst
        ? { sourceOffset: 0, paragraphOffset: 0, affinity: "downstream" }
        : {
            sourceOffset: context.end - context.start,
            paragraphOffset: context.paragraph.paragraphText.length,
            affinity: "upstream",
          },
    );
  }
}

function paragraphContainsContext(
  paragraph: ParagraphIntrinsicLayout,
  key: string,
): boolean {
  return (
    paragraph.inlineContexts?.some(
      (context) =>
        context.key === key || paragraphContainsContext(context.paragraph, key),
    ) === true
  );
}

function translateRect<T extends GraphicsRect>(
  rect: T,
  x: number,
  y: number,
): T {
  return Object.freeze({ ...rect, x: rect.x + x, y: rect.y + y });
}

/** Native box geometry for a source-empty independent paragraph. */
export function emptyParagraphFormattingContextRect(
  paragraph: ParagraphIntrinsicLayout,
  key: string,
  originX: number,
  originY: number,
): GraphicsRect | null {
  for (const context of paragraph.inlineContexts ?? []) {
    if (context.key === key) {
      return context.start === context.end &&
        context.rect.width > 0 &&
        context.rect.height > 0
        ? Object.freeze({
            ...context.rect,
            x: originX + context.rect.x,
            y: originY + context.rect.y,
          })
        : null;
    }
    const nested = emptyParagraphFormattingContextRect(
      context.paragraph,
      key,
      originX + context.paragraphOrigin.x,
      originY + context.paragraphOrigin.y,
    );
    if (nested !== null) return nested;
  }
  return null;
}
