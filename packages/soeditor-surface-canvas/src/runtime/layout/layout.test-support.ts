import {
  layoutBlockParagraph,
  resolveParagraphTypography,
  canvasBlockHorizontalInsets,
  createBlockBoxGeometry,
  intrinsicBlockContentHeight,
  resolveCanvasBlockBoxStyle,
  stackBlocks,
  DEFAULT_CANVAS_BLOCK_GAP_LINE_FRACTION,
} from "@soeditor/render-kernel";
import type {
  CanvasGraphicsProvider,
  ParagraphArtifact,
  TextStyleSpec,
  BlockAtomRun,
  BlockLayout,
  BlockTextRun,
  LayoutOptions,
  UnpositionedBlock,
} from "@soeditor/render-kernel";
import { createDeterministicCanvasGraphicsProvider } from "../../testing.js";

export interface DeterministicLayoutOptions extends Partial<
  Omit<LayoutOptions, "graphicsProvider" | "paragraphArtifacts" | "textStyle">
> {
  readonly graphicsProvider?: CanvasGraphicsProvider;
  readonly textStyle?: TextStyleSpec;
  readonly unitWidth?: number;
  readonly measureText?: (text: string, style: TextStyleSpec) => number;
}

/**
 * Internal test fixture for the backend-neutral paragraph contract.
 *
 * It deliberately exposes the real LayoutOptions shape; tests cannot fall
 * back to the deleted Canvas2D wrap/advance model.
 */
export function createDeterministicLayoutOptions(
  overrides: DeterministicLayoutOptions = {},
): LayoutOptions & { readonly graphicsProvider: CanvasGraphicsProvider } {
  const lineHeight = overrides.lineHeight ?? 20;
  const graphicsProvider =
    overrides.graphicsProvider ??
    createDeterministicCanvasGraphicsProvider({
      unitWidth: overrides.unitWidth ?? 10,
      ...(overrides.measureText === undefined
        ? {}
        : { measureText: overrides.measureText }),
    });
  const textStyle: TextStyleSpec =
    overrides.textStyle ??
    Object.freeze({
      fontFamilies: Object.freeze(["Soeditor Test"]),
      fontSize: lineHeight,
      heightMultiplier: 1,
      color: Object.freeze({
        red: 17 / 255,
        green: 24 / 255,
        blue: 39 / 255,
        alpha: 1,
      }),
    });
  return Object.freeze({
    contentWidth: overrides.contentWidth ?? 50,
    padding: overrides.padding ?? 0,
    lineHeight,
    blockGap:
      overrides.blockGap ?? lineHeight * DEFAULT_CANVAS_BLOCK_GAP_LINE_FRACTION,
    graphicsProvider,
    paragraphArtifacts: Object.freeze({
      previousAccepted: null,
      reuse(): null {
        return null;
      },
      create(
        _key: string,
        _fingerprint: string,
        factory: () => ParagraphArtifact,
      ): ParagraphArtifact {
        return factory();
      },
    }),
    textStyle,
    ...(overrides.paragraphStyle === undefined
      ? {}
      : { paragraphStyle: overrides.paragraphStyle }),
  });
}

export function createDeterministicUnpositionedBlock(input: {
  readonly key: string;
  readonly text: string;
  readonly type?: string;
  readonly options: LayoutOptions;
  readonly textRuns?: readonly BlockTextRun[];
  readonly atomRuns?: readonly BlockAtomRun[];
  readonly marker?: UnpositionedBlock["marker"];
  readonly indent?: number;
  readonly boxStyle?: import("@soeditor/render-kernel").CanvasBoxStyle;
  readonly paragraphStyle?: import("@soeditor/render-kernel").CanvasBlockParagraphStyle;
}): UnpositionedBlock {
  const boxStyle = resolveCanvasBlockBoxStyle(input.boxStyle);
  const contentWidth = Math.max(
    0,
    input.options.contentWidth -
      (input.indent ?? 0) -
      canvasBlockHorizontalInsets(boxStyle),
  );
  const paragraph = layoutBlockParagraph(
    input.key,
    input.text,
    input.textRuns ?? Object.freeze([]),
    input.atomRuns ?? Object.freeze([]),
    input.options,
    contentWidth,
    input.paragraphStyle,
  );
  const paragraphTypography = resolveParagraphTypography({
    hostTextStyle: input.options.textStyle,
    ...(input.paragraphStyle === undefined
      ? input.options.paragraphStyle === undefined
        ? {}
        : { paragraphStyle: input.options.paragraphStyle }
      : {
          paragraphStyle: Object.freeze({
            ...input.options.paragraphStyle,
            ...input.paragraphStyle,
          }),
        }),
  });
  const box = createBlockBoxGeometry(
    boxStyle,
    contentWidth,
    intrinsicBlockContentHeight(
      { paragraph: paragraph.paragraph },
      input.options.lineHeight,
    ),
  );
  return Object.freeze({
    key: input.key,
    type: input.type ?? "paragraph",
    text: input.text,
    paragraph: paragraph.paragraph,
    paragraphResource: paragraph.resource,
    box,
    textNodeKeys: Object.freeze([]),
    textNodeRanges: Object.freeze([]),
    sourceRanges: Object.freeze([]),
    textRuns: input.textRuns ?? Object.freeze([]),
    atomRuns: input.atomRuns ?? Object.freeze([]),
    ...(input.marker === undefined ? {} : { marker: input.marker }),
    ...(input.indent === undefined ? {} : { indent: input.indent }),
    paragraphTypography,
  });
}

export function createDeterministicBlockMarker(input: {
  readonly blockKey: string;
  readonly text: string;
  readonly width: number;
  readonly gap: number;
  readonly options: LayoutOptions;
  readonly textStyle?: NonNullable<UnpositionedBlock["marker"]>["textStyle"];
  readonly visual?: NonNullable<UnpositionedBlock["marker"]>["visual"];
}): NonNullable<UnpositionedBlock["marker"]> {
  const marker = layoutBlockParagraph(
    `${input.blockKey}:marker`,
    input.text,
    input.textStyle === undefined || input.text.length === 0
      ? Object.freeze([])
      : Object.freeze([
          Object.freeze({
            key: `${input.blockKey}:marker`,
            start: 0,
            end: input.text.length,
            textStyleLayers: Object.freeze([input.textStyle]),
          }),
        ]),
    Object.freeze([]),
    input.options,
    input.options.contentWidth,
    undefined,
    false,
  );
  return Object.freeze({
    text: input.text,
    ...(input.textStyle === undefined ? {} : { textStyle: input.textStyle }),
    width: input.width,
    gap: input.gap,
    paragraph: marker.paragraph,
    paragraphResource: marker.resource,
    ...(input.visual === undefined ? {} : { visual: input.visual }),
  });
}

export function createDeterministicBlockLayout(input: {
  readonly key: string;
  readonly text: string;
  readonly type?: string;
  readonly options: LayoutOptions;
  readonly textRuns?: readonly BlockTextRun[];
  readonly atomRuns?: readonly BlockAtomRun[];
  readonly marker?: UnpositionedBlock["marker"];
  readonly indent?: number;
  readonly boxStyle?: import("@soeditor/render-kernel").CanvasBoxStyle;
}): BlockLayout {
  return stackBlocks(
    [createDeterministicUnpositionedBlock(input)],
    input.options,
  ).blocks[0]!;
}
