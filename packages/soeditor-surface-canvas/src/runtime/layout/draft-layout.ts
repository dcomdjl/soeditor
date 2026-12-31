import {
  relayoutUnpositionedBlockGrid,
  stackBlocks,
  layoutBlockParagraph,
  intrinsicBlockContentHeight,
  resizeBlockBoxGeometry,
} from "@soeditor/render-kernel";
import type {
  BlockAtomRun,
  BlockInlineFormattingRun,
  DocumentLayout,
  FlowLayoutArtifact,
  BlockTextRun,
  LayoutOptions,
  ParagraphFormattingContextAddress,
  UnpositionedBlock,
  CanvasTextStyle,
} from "@soeditor/render-kernel";

/**
 * Paint-only draft input (no Lexical / composition module dependency).
 */
export interface CompositionDraftInput {
  readonly blockKey: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly preedit: string;
  /** Captured source identity disambiguates owner-content and surrounding-flow seams. */
  readonly sourceKey?: string;
  readonly formattingContext?: ParagraphFormattingContextAddress;
  readonly paintStyle?: CanvasTextStyle;
}

/**
 * Build a paint-only draft layout while IME preedit is active.
 * Does not mutate Lexical — only splices preedit into the hit block text.
 */
export function applyCompositionDraft(
  formal: FlowLayoutArtifact,
  draft: CompositionDraftInput,
  paragraphOptions: Pick<
    LayoutOptions,
    "graphicsProvider" | "paragraphArtifacts"
  >,
): FlowLayoutArtifact;
export function applyCompositionDraft(
  formal: DocumentLayout,
  draft: CompositionDraftInput,
  paragraphOptions: Pick<
    LayoutOptions,
    "graphicsProvider" | "paragraphArtifacts"
  >,
): DocumentLayout;
export function applyCompositionDraft(
  formal: DocumentLayout,
  draft: CompositionDraftInput,
  paragraphOptions: Pick<
    LayoutOptions,
    "graphicsProvider" | "paragraphArtifacts"
  >,
): DocumentLayout {
  if (draft.preedit.length === 0) {
    return formal;
  }

  const options: LayoutOptions = {
    contentWidth: formal.contentWidth,
    padding: formal.padding,
    lineHeight: formal.lineHeight,
    blockGap: formal.blockGap,
    graphicsProvider: paragraphOptions.graphicsProvider,
    paragraphArtifacts: paragraphOptions.paragraphArtifacts,
    textStyle: formal.textStyle,
    ...(formal.paragraphStyle === undefined
      ? {}
      : { paragraphStyle: formal.paragraphStyle }),
  };

  const unpositioned: UnpositionedBlock[] = formal.blocks.map((block) =>
    spliceBlockTree(block.intrinsic, draft, options),
  );

  return Object.freeze({
    ...formal,
    ...stackBlocks(unpositioned, options, { layout: formal }),
  });
}

function spliceBlockTree(
  block: UnpositionedBlock,
  draft: CompositionDraftInput,
  options: LayoutOptions,
): UnpositionedBlock {
  if (block.key === draft.blockKey) {
    return spliceBlock(
      block,
      draft.startOffset,
      draft.endOffset,
      draft.preedit,
      draft.paintStyle,
      options,
      draft.sourceKey,
      draft.formattingContext,
    );
  }
  const grid = block.grid;
  if (grid === undefined) {
    return block;
  }

  let changed = false;
  const cells = grid.cells.map((cell) => {
    // Nested paragraphs keep their formal box width; only the cell line
    // height feeds draft reshaping.
    const cellOptions = { ...options, lineHeight: grid.lineHeight };
    const intrinsicBlocks = cell.intrinsicBlocks.map((nested) => {
      const next = spliceBlockTree(nested, draft, cellOptions);
      changed ||= next !== nested;
      return next;
    });
    return Object.freeze({
      source: cell.source,
      intrinsicBlocks: Object.freeze(intrinsicBlocks),
    });
  });
  if (!changed) {
    return block;
  }

  const nextGrid = relayoutUnpositionedBlockGrid(grid, cells);
  const box = resizeBlockBoxGeometry(
    block.box,
    block.box.contentBox.width,
    Math.max(options.lineHeight, nextGrid.height),
  );
  return Object.freeze({
    ...block,
    box,
    grid: nextGrid,
  });
}

function spliceBlock(
  block: UnpositionedBlock,
  startOffset: number,
  endOffset: number,
  preedit: string,
  compositionStyle: CanvasTextStyle | undefined,
  options: LayoutOptions,
  sourceKey?: string,
  formattingContext?: ParagraphFormattingContextAddress,
): UnpositionedBlock {
  if (
    formattingContext !== undefined &&
    !block.inlineFormattingRuns?.some(
      (run) =>
        run.key === formattingContext.key &&
        startOffset >= run.start &&
        endOffset <= run.end,
    )
  )
    return block;
  const paragraphTypography = block.paragraphTypography;
  const blockOptions: LayoutOptions =
    paragraphTypography === undefined
      ? options
      : {
          ...withoutParagraphStyle(options),
          textStyle: paragraphTypography.textStyle,
          ...(paragraphTypography.paragraphStyle === undefined
            ? {}
            : { paragraphStyle: paragraphTypography.paragraphStyle }),
        };
  const clampedStart = Math.max(0, Math.min(startOffset, block.text.length));
  const clampedEnd = Math.max(
    clampedStart,
    Math.min(endOffset, block.text.length),
  );
  const text =
    block.text.slice(0, clampedStart) + preedit + block.text.slice(clampedEnd);
  const textRuns = spliceTextRuns(
    block.textRuns ?? [],
    clampedStart,
    clampedEnd,
    preedit.length,
    compositionStyle,
    sourceKey,
  );
  const atomRuns = spliceAtomRuns(
    block.atomRuns ?? [],
    clampedStart,
    clampedEnd,
    preedit.length,
  );
  const inlineFormattingRuns = spliceInlineFormattingRuns(
    block,
    clampedStart,
    clampedEnd,
    preedit.length,
    sourceKey,
    formattingContext,
  );
  const paragraph = layoutBlockParagraph(
    block.key,
    text,
    textRuns,
    atomRuns,
    blockOptions,
    block.box.contentBox.width,
    undefined,
    block.paragraph?.lineMetricEligibility === "stable-candidate" ||
      block.paragraph?.lineMetricEligibility === "deferred-empty",
    inlineFormattingRuns,
  );
  const box = resizeBlockBoxGeometry(
    block.box,
    block.box.contentBox.width,
    block.explicitContentHeight ??
      intrinsicBlockContentHeight(
        { paragraph: paragraph.paragraph },
        blockOptions.lineHeight,
      ),
  );
  // Formal text-node maps are intentionally omitted for the draft block:
  // preedit is paint-only; hit-test/selection always use formal layout.
  return Object.freeze({
    key: block.key,
    type: block.type,
    text,
    paragraph: paragraph.paragraph,
    paragraphResource: paragraph.resource,
    box,
    ...(block.explicitContentHeight === undefined
      ? {}
      : { explicitContentHeight: block.explicitContentHeight }),
    inlineFormattingRuns,
    ...(paragraphTypography === undefined ? {} : { paragraphTypography }),
    textNodeKeys: Object.freeze([] as string[]),
    textNodeRanges: Object.freeze(
      [] as { readonly start: number; readonly end: number }[],
    ),
    sourceRanges: Object.freeze([]),
    textRuns,
    atomRuns,
    ...(block.flowUnitKey === undefined
      ? {}
      : { flowUnitKey: block.flowUnitKey }),
    ...(block.containerPath === undefined
      ? {}
      : { containerPath: block.containerPath }),
    ...(block.indent === undefined ? {} : { indent: block.indent }),
    ...(block.marker === undefined ? {} : { marker: block.marker }),
    ...(block.grid === undefined ? {} : { grid: block.grid }),
  });
}

function spliceAtomRuns(
  atoms: readonly BlockAtomRun[],
  start: number,
  end: number,
  insertedLength: number,
): readonly BlockAtomRun[] {
  const delta = insertedLength - (end - start);
  return Object.freeze(
    atoms.flatMap((atom) => {
      if (atom.end <= start) {
        return [atom];
      }
      if (atom.start >= end) {
        return [
          Object.freeze({
            ...atom,
            start: atom.start + delta,
            end: atom.end + delta,
          }),
        ];
      }
      return [];
    }),
  );
}

function withoutParagraphStyle({
  paragraphStyle: _paragraphStyle,
  ...options
}: LayoutOptions): Omit<LayoutOptions, "paragraphStyle"> {
  return options;
}

function spliceTextRuns(
  runs: readonly BlockTextRun[],
  start: number,
  end: number,
  insertedLength: number,
  compositionStyle: CanvasTextStyle | undefined,
  sourceKey: string | undefined,
): readonly BlockTextRun[] {
  const delta = insertedLength - (end - start);
  const contextualTextStyleLayers = draftContextualTextStyleLayers(
    runs,
    start,
    end,
    sourceKey,
  );
  const insertionChromeStyle = contextualChromeStyle(runs, start);
  const insertionChromeGeometry = contextualChromeGeometry(runs, start);
  const insertionTextStyleLayers =
    compositionStyle === undefined
      ? contextualTextStyleLayers
      : Object.freeze([
          ...(contextualTextStyleLayers ?? []),
          compositionTextStyleWithoutMetrics(compositionStyle),
        ]);
  const result: BlockTextRun[] = [];

  for (const run of runs) {
    if (run.start < start) {
      const beforeEnd = Math.min(run.end, start);
      if (run.start < beforeEnd) {
        result.push(
          beforeEnd === run.end
            ? run
            : Object.freeze({ ...run, end: beforeEnd }),
        );
      }
    }
  }

  if (insertedLength > 0) {
    result.push(
      Object.freeze({
        key: "@soeditor/core/composition-draft",
        start,
        end: start + insertedLength,
        ...(insertionTextStyleLayers === undefined
          ? {}
          : { textStyleLayers: insertionTextStyleLayers }),
        ...(insertionChromeStyle === undefined
          ? {}
          : { chromeStyle: insertionChromeStyle }),
        ...(insertionChromeGeometry === undefined
          ? {}
          : { chromeGeometry: insertionChromeGeometry }),
      }),
    );
  }

  for (const run of runs) {
    if (run.end > end) {
      const sourceStart = Math.max(run.start, end);
      if (sourceStart < run.end) {
        result.push(
          Object.freeze({
            ...run,
            start: sourceStart + delta,
            end: run.end + delta,
          }),
        );
      }
    }
  }

  return Object.freeze(result);
}

function draftContextualTextStyleLayers(
  runs: readonly BlockTextRun[],
  start: number,
  end: number,
  sourceKey: string | undefined,
): BlockTextRun["textStyleLayers"] {
  if (start < end) {
    const replacedStartRun = runs.find(
      (run) => run.start <= start && start < run.end,
    );
    if (replacedStartRun !== undefined) {
      // Replacement preedit inherits the real committed run it replaces.
      // Do not fall through merely because that run has no explicit layers;
      // undefined here means the paragraph base, not the upstream run.
      return replacedStartRun.textStyleLayers;
    }
  }
  if (sourceKey !== undefined && start === end) {
    const sourceRun = runs.find(
      (run) => run.key === sourceKey && run.start <= start && start <= run.end,
    );
    if (sourceRun !== undefined) {
      // At a seam, the captured source identifies the insertion owner. This
      // also preserves an empty source run beside its anchored placeholder.
      return sourceRun.textStyleLayers;
    }
  }
  return (
    runs.find((run) => run.start < start && start <= run.end)
      ?.textStyleLayers ??
    runs.find((run) => run.start <= start && start < run.end)
      ?.textStyleLayers ??
    runs.find((run) => run.start === start && run.end === start)
      ?.textStyleLayers
  );
}

/**
 * Preedit paint style must never change paragraph metric resolution. Font
 * family/size, height multiplier and half-leading are committed-content
 * properties; the draft shares the surrounding run's resolved typography so
 * it keeps the same stable line-metric recipe (or the same native metrics)
 * as the formal layout. Everything else (color, weight, decorations) still
 * previews on the preedit.
 */
function compositionTextStyleWithoutMetrics(
  style: CanvasTextStyle,
): CanvasTextStyle {
  const {
    fontFamily: _fontFamily,
    fontSize: _fontSize,
    fontSizeScale: _fontSizeScale,
    heightMultiplier: _heightMultiplier,
    halfLeading: _halfLeading,
    ...remaining
  } = style;
  return Object.freeze(remaining);
}

function contextualChromeStyle(
  runs: readonly BlockTextRun[],
  offset: number,
): BlockTextRun["chromeStyle"] {
  return (
    runs.find((run) => run.start < offset && offset <= run.end)?.chromeStyle ??
    runs.find((run) => run.start <= offset && offset < run.end)?.chromeStyle ??
    runs.find((run) => run.start === offset && run.end === offset)?.chromeStyle
  );
}

function contextualChromeGeometry(
  runs: readonly BlockTextRun[],
  offset: number,
): BlockTextRun["chromeGeometry"] {
  return (
    runs.find((run) => run.start < offset && offset <= run.end)
      ?.chromeGeometry ??
    runs.find((run) => run.start <= offset && offset < run.end)
      ?.chromeGeometry ??
    runs.find((run) => run.start === offset && run.end === offset)
      ?.chromeGeometry
  );
}

/** Caret offset (block-local) at the end of active preedit for painting. */
export function compositionCaretOffset(draft: CompositionDraftInput): number {
  return draft.startOffset + draft.preedit.length;
}

function spliceInlineFormattingRuns(
  block: UnpositionedBlock,
  start: number,
  end: number,
  insertedLength: number,
  sourceKey: string | undefined,
  formattingContext: ParagraphFormattingContextAddress | undefined,
): readonly BlockInlineFormattingRun[] {
  const delta = insertedLength - (end - start);
  const originals = block.inlineFormattingRuns ?? [];
  const targetIndex =
    formattingContext === undefined
      ? -1
      : originals.findIndex((run) => run.key === formattingContext.key);
  const parents = new Map(originals.map((run) => [run.key, run.parentKey]));
  const isWithin = (key: string, ancestor: string): boolean => {
    let current: string | undefined = key;
    while (current !== undefined) {
      if (current === ancestor) return true;
      current = parents.get(current);
    }
    return false;
  };
  const changed = originals.flatMap(
    (run, index): BlockInlineFormattingRun[] => {
      if (formattingContext !== undefined && start === end) {
        const target = originals[targetIndex]!;
        const ownsInsertion =
          isWithin(target.key, run.key) &&
          (run.key !== target.key || formattingContext.edge === undefined);
        if (ownsInsertion)
          return [Object.freeze({ ...run, end: run.end + delta })];
        if (run.end === start && run.start === start) {
          const followsInsertion = isWithin(run.key, target.key)
            ? formattingContext.edge === "before"
            : index > targetIndex;
          return [
            followsInsertion
              ? Object.freeze({
                  ...run,
                  start: run.start + delta,
                  end: run.end + delta,
                })
              : run,
          ];
        }
      }
      const ownsSource =
        formattingContext !== undefined
          ? formattingContext.edge === undefined &&
            isWithin(formattingContext.key, run.key)
          : sourceKey !== undefined &&
            block.sourceRanges?.some(
              (range) =>
                range.key === sourceKey &&
                range.mapping !== "node-boundary" &&
                range.start >= run.start &&
                range.end <= run.end,
            ) === true;
      if (
        start >= run.start &&
        end <= run.end &&
        (ownsSource || (start > run.start && end < run.end))
      )
        return [Object.freeze({ ...run, end: run.end + delta })];
      if (run.end <= start) return [run];
      if (run.start >= end)
        return [
          Object.freeze({
            ...run,
            start: run.start + delta,
            end: run.end + delta,
          }),
        ];
      if (run.start >= start && run.end <= end) return [];
      return [
        Object.freeze({
          ...run,
          start: run.start < start ? run.start : start + insertedLength,
          end: run.end > end ? run.end + delta : start,
        }),
      ];
    },
  );
  const surviving = new Set(changed.map((run) => run.key));
  return Object.freeze(
    changed.map((run) => {
      let parentKey = run.parentKey;
      while (parentKey !== undefined && !surviving.has(parentKey))
        parentKey = parents.get(parentKey);
      const { parentKey: _previous, ...rest } = run;
      return Object.freeze({
        ...rest,
        ...(parentKey === undefined ? {} : { parentKey }),
      });
    }),
  );
}
