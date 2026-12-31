import { getExtensionDependencyFromEditor } from "@lexical/extension";
import type {
  AnyLexicalExtensionArgument,
  LexicalEditorWithDispose,
} from "@lexical/extension";
import {
  $getRoot,
  $isElementNode,
  type Klass,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";

import {
  createCanvasFlowArtifact,
  getCanvasFlowLayout,
  DEFAULT_CANVAS_BLOCK_GAP_LINE_FRACTION,
  createCanvasSceneModel,
  assertCanvasSceneInvariantsForTest,
  validateCanvasPlacementPlan,
} from "@soeditor/render-kernel";
import type {
  CanvasFlowArtifact,
  CanvasFlowDependencyMetadata,
  CanvasFlowSourceMetadata,
  LayoutRect,
  CanvasPlacementPlan,
  DocumentLayout,
  FlowLayoutArtifact,
  CanvasGraphicsProvider,
  ParagraphArtifact,
  ParagraphStyleSpec,
  TextStyleSpec,
} from "@soeditor/render-kernel";
import { createDeterministicCanvasGraphicsProvider } from "./testing/deterministic-graphics.js";
import { layoutEditorState } from "./testing/layout-editor-state.js";
import { applyCompositionDraft } from "./runtime/layout/draft-layout.js";
import type { Canvas2DContext } from "./runtime/context.js";
import {
  projectEditorState,
  type CanvasDocumentProjection,
} from "./runtime/projection/project-editor-state.js";
import type { CanvasNodeAdapter } from "./runtime/projection/types.js";
import { createEditor, type CreateEditorOptions } from "@soeditor/core";
import {
  CanvasSurfaceExtension,
  getCanvasSurfaceRegistry,
  type CanvasSurfaceRegistry,
} from "./extension/canvas-surface-extension.js";
import { attachCanvasSurface } from "./index.js";
import type { CanvasAttachOptions, CanvasSurface } from "./types.js";

/** Test-only authoring contracts intentionally excluded from the stable extension SPI. */
export { resolveInlineCaretActionAtOffset } from "@soeditor/render-kernel";
export type { CanvasAtom, CanvasProjectionNode } from "@soeditor/render-kernel";
export type { CanvasFlowRequest } from "./runtime/composition/types.js";
export type { CanvasFragmentainerSpec } from "@soeditor/render-kernel";

export interface TestLayoutOptions {
  readonly width?: number;
  readonly padding?: number;
  readonly lineHeight?: number;
  readonly blockGap?: number;
  readonly measureText?: (text: string, style: TextStyleSpec) => number;
}

export interface TestCompositionDraftInput {
  readonly blockKey: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly preedit: string;
  readonly paintStyle?: import("@soeditor/render-kernel").CanvasTextStyle;
}

export interface TestGraphicsLayoutOptions {
  readonly graphicsProvider: CanvasGraphicsProvider;
  readonly textStyle: TextStyleSpec;
  readonly paragraphStyle?: ParagraphStyleSpec;
  readonly width?: number;
  readonly padding?: number;
  readonly lineHeight?: number;
  readonly blockGap?: number;
}

export interface TestGraphicsCompositionOptions {
  readonly graphicsProvider: CanvasGraphicsProvider;
}

export interface DisposableTestGraphicsLayout {
  readonly layout: FlowLayoutArtifact;
  readonly disposed: boolean;
  dispose(): void;
  [Symbol.dispose](): void;
}

export interface TestCanvasFlowArtifactInput {
  readonly id: string;
  readonly storyId?: string;
  readonly rootKey?: string;
  readonly source?: CanvasFlowSourceMetadata;
  readonly dependencies?: CanvasFlowDependencyMetadata;
  readonly layout: FlowLayoutArtifact;
  /**
   * Optional stable flow-local visual extent for tests that exercise backing
   * target overflow. Defaults to the structural flow rect so fixtures testing
   * unrelated fail-closed layers do not need paint-complete visuals.
   */
  readonly visualBounds?: LayoutRect;
}

export {
  createDeterministicCanvasGraphicsProvider,
  type DeterministicCanvasGraphicsProviderOptions,
} from "./testing/deterministic-graphics.js";

export function createDeterministicCanvasAttachOptions(
  options: {
    readonly graphicsProvider?: CanvasGraphicsProvider;
    readonly unitWidth?: number;
    readonly widthByText?: Readonly<Record<string, number>>;
    readonly attach?: Omit<
      Partial<CanvasAttachOptions>,
      "graphicsProvider" | "textStyle"
    >;
    readonly textStyle?: Partial<CanvasAttachOptions["textStyle"]>;
  } = {},
): CanvasAttachOptions {
  const graphicsProvider =
    options.graphicsProvider ??
    createDeterministicCanvasGraphicsProvider({
      ...(options.unitWidth === undefined
        ? {}
        : { unitWidth: options.unitWidth }),
      ...(options.widthByText === undefined
        ? {}
        : { widthByText: options.widthByText }),
    });
  return Object.freeze({
    ...options.attach,
    graphicsProvider,
    textStyle: Object.freeze({
      fontFamilies: Object.freeze([
        ...(options.textStyle?.fontFamilies ?? ["Soeditor Test"]),
      ]),
      fontSize: options.textStyle?.fontSize ?? 16,
      heightMultiplier: options.textStyle?.heightMultiplier ?? 1.5,
      color: Object.freeze({
        red: options.textStyle?.color?.red ?? 17 / 255,
        green: options.textStyle?.color?.green ?? 24 / 255,
        blue: options.textStyle?.color?.blue ?? 39 / 255,
        alpha: options.textStyle?.color?.alpha ?? 1,
      }),
      ...(options.textStyle?.fontWeight === undefined
        ? {}
        : { fontWeight: options.textStyle.fontWeight }),
      ...(options.textStyle?.fontWidth === undefined
        ? {}
        : { fontWidth: options.textStyle.fontWidth }),
      ...(options.textStyle?.fontSlant === undefined
        ? {}
        : { fontSlant: options.textStyle.fontSlant }),
      ...(options.textStyle?.letterSpacing === undefined
        ? {}
        : { letterSpacing: options.textStyle.letterSpacing }),
      ...(options.textStyle?.wordSpacing === undefined
        ? {}
        : { wordSpacing: options.textStyle.wordSpacing }),
      ...(options.textStyle?.wordBreak === undefined
        ? {}
        : { wordBreak: options.textStyle.wordBreak }),
      ...(options.textStyle?.locale === undefined
        ? {}
        : { locale: options.textStyle.locale }),
    }),
  });
}

export interface TestCanvasAttachOptions {
  readonly graphicsProvider?: CanvasGraphicsProvider;
  readonly textStyle?: Partial<CanvasAttachOptions["textStyle"]>;
  readonly paragraphStyle?: CanvasAttachOptions["paragraphStyle"];
  readonly width?: number;
  readonly height?: number;
  readonly zoom?: number;
  readonly padding?: number;
  readonly blockGap?: number;
  readonly background?: string;
  readonly onError?: CanvasAttachOptions["onError"];
}

export interface TestCanvasAttachTarget {
  readonly mode: "canvas";
  readonly container: HTMLElement;
  readonly options?: TestCanvasAttachOptions;
}

/** Attach helper that injects the deterministic graphics backend in tests. */
export function attachTestSurface(
  editor: LexicalEditor,
  target: TestCanvasAttachTarget,
): CanvasSurface {
  const options = createDeterministicCanvasAttachOptions({
    ...(target.options?.graphicsProvider === undefined
      ? {}
      : { graphicsProvider: target.options.graphicsProvider }),
    attach: {
      ...(target.options?.width === undefined
        ? {}
        : { width: target.options.width }),
      ...(target.options?.height === undefined
        ? {}
        : { height: target.options.height }),
      ...(target.options?.zoom === undefined
        ? {}
        : { zoom: target.options.zoom }),
      ...(target.options?.padding === undefined
        ? {}
        : { padding: target.options.padding }),
      ...(target.options?.blockGap === undefined
        ? {}
        : { blockGap: target.options.blockGap }),
      ...(target.options?.background === undefined
        ? {}
        : { background: target.options.background }),
      ...(target.options?.paragraphStyle === undefined
        ? {}
        : { paragraphStyle: target.options.paragraphStyle }),
      ...(target.options?.onError === undefined
        ? {}
        : { onError: target.options.onError }),
    },
    ...(target.options?.textStyle === undefined
      ? {}
      : { textStyle: target.options.textStyle }),
  });
  return attachCanvasSurface(editor, {
    mode: "canvas",
    container: target.container,
    options,
  });
}

export type CanvasContextRecord =
  | {
      readonly kind: "setTransform";
      readonly values: readonly [
        number,
        number,
        number,
        number,
        number,
        number,
      ];
    }
  | {
      readonly kind: "clearRect" | "fillRect";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly fillStyle?: string;
      readonly globalAlpha?: number;
    }
  | {
      readonly kind: "save" | "restore" | "beginPath" | "closePath";
    }
  | {
      readonly kind: "moveTo" | "lineTo";
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly kind: "quadraticCurveTo";
      readonly cpx: number;
      readonly cpy: number;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly kind: "bezierCurveTo";
      readonly cp1x: number;
      readonly cp1y: number;
      readonly cp2x: number;
      readonly cp2y: number;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly kind: "ellipse";
      readonly x: number;
      readonly y: number;
      readonly radiusX: number;
      readonly radiusY: number;
      readonly rotation: number;
      readonly startAngle: number;
      readonly endAngle: number;
      readonly counterclockwise: boolean;
    }
  | {
      readonly kind: "rect";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly kind: "roundRect";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly radius: number | readonly number[];
    }
  | {
      readonly kind: "fill";
      readonly fillStyle: string;
      readonly globalAlpha: number;
    }
  | {
      readonly kind: "stroke";
      readonly strokeStyle: string;
      readonly lineWidth: number;
      readonly lineCap: CanvasLineCap;
      readonly lineJoin: CanvasLineJoin;
      readonly globalAlpha: number;
    }
  | {
      readonly kind: "clip";
      readonly fillRule?: CanvasFillRule;
    }
  | {
      readonly kind: "setLineDash";
      readonly segments: readonly number[];
    }
  | {
      readonly kind: "createLinearGradient";
      readonly id: number;
      readonly x0: number;
      readonly y0: number;
      readonly x1: number;
      readonly y1: number;
    }
  | {
      readonly kind: "addColorStop";
      readonly gradientId: number;
      readonly offset: number;
      readonly color: string;
    };

export interface CanvasContextRecorder {
  readonly context: Canvas2DContext;
  /** A frozen point-in-time copy; later reset/paint calls do not mutate it. */
  readonly records: readonly CanvasContextRecord[];
  reset(): void;
}

export interface CanvasContextRecorderOptions {}

/** Minimal Canvas2D recorder covering Core measurement and paint operations. */
export function createCanvasContextRecorder(
  _options: CanvasContextRecorderOptions = {},
): CanvasContextRecorder {
  const records: CanvasContextRecord[] = [];
  let fillStyle: string | CanvasGradient | CanvasPattern = "#000000";
  let strokeStyle: string | CanvasGradient | CanvasPattern = "#000000";
  let lineWidth = 1;
  let lineCap: CanvasLineCap = "butt";
  let lineJoin: CanvasLineJoin = "miter";
  let globalAlpha = 1;
  let shadowColor = "rgba(0, 0, 0, 0)";
  let shadowBlur = 0;
  let shadowOffsetX = 0;
  let shadowOffsetY = 0;
  let lineDash: readonly number[] = Object.freeze([]);
  let nextGradientId = 1;
  const gradientIds = new WeakMap<object, number>();
  const stateStack: Array<{
    readonly fillStyle: string | CanvasGradient | CanvasPattern;
    readonly strokeStyle: string | CanvasGradient | CanvasPattern;
    readonly lineWidth: number;
    readonly lineCap: CanvasLineCap;
    readonly lineJoin: CanvasLineJoin;
    readonly globalAlpha: number;
    readonly shadowColor: string;
    readonly shadowBlur: number;
    readonly shadowOffsetX: number;
    readonly shadowOffsetY: number;
    readonly lineDash: readonly number[];
  }> = [];

  const describePaintStyle = (
    value: string | CanvasGradient | CanvasPattern,
  ): string => {
    if (typeof value === "string") {
      return value;
    }
    const gradientId = gradientIds.get(value);
    return gradientId === undefined
      ? Object.prototype.toString.call(value)
      : `gradient:${gradientId}`;
  };

  const context = {
    get fillStyle(): string | CanvasGradient | CanvasPattern {
      return fillStyle;
    },
    set fillStyle(value: string | CanvasGradient | CanvasPattern) {
      fillStyle = value;
    },
    get strokeStyle(): string | CanvasGradient | CanvasPattern {
      return strokeStyle;
    },
    set strokeStyle(value: string | CanvasGradient | CanvasPattern) {
      strokeStyle = value;
    },
    get lineWidth(): number {
      return lineWidth;
    },
    set lineWidth(value: number) {
      lineWidth = value;
    },
    get lineCap(): CanvasLineCap {
      return lineCap;
    },
    set lineCap(value: CanvasLineCap) {
      lineCap = value;
    },
    get lineJoin(): CanvasLineJoin {
      return lineJoin;
    },
    set lineJoin(value: CanvasLineJoin) {
      lineJoin = value;
    },
    get globalAlpha(): number {
      return globalAlpha;
    },
    set globalAlpha(value: number) {
      globalAlpha = value;
    },
    get shadowColor(): string {
      return shadowColor;
    },
    set shadowColor(value: string) {
      shadowColor = value;
    },
    get shadowBlur(): number {
      return shadowBlur;
    },
    set shadowBlur(value: number) {
      shadowBlur = value;
    },
    get shadowOffsetX(): number {
      return shadowOffsetX;
    },
    set shadowOffsetX(value: number) {
      shadowOffsetX = value;
    },
    get shadowOffsetY(): number {
      return shadowOffsetY;
    },
    set shadowOffsetY(value: number) {
      shadowOffsetY = value;
    },
    setTransform(
      a: number,
      b: number,
      c: number,
      d: number,
      e: number,
      f: number,
    ): void {
      records.push(
        Object.freeze({
          kind: "setTransform",
          values: Object.freeze([a, b, c, d, e, f]) as readonly [
            number,
            number,
            number,
            number,
            number,
            number,
          ],
        }),
      );
    },
    clearRect(x: number, y: number, width: number, height: number): void {
      records.push(Object.freeze({ kind: "clearRect", x, y, width, height }));
    },
    fillRect(x: number, y: number, width: number, height: number): void {
      records.push(
        Object.freeze({
          kind: "fillRect",
          x,
          y,
          width,
          height,
          fillStyle: describePaintStyle(fillStyle),
          globalAlpha,
        }),
      );
    },
    save(): void {
      stateStack.push({
        fillStyle,
        strokeStyle,
        lineWidth,
        lineCap,
        lineJoin,
        globalAlpha,
        shadowColor,
        shadowBlur,
        shadowOffsetX,
        shadowOffsetY,
        lineDash,
      });
      records.push(Object.freeze({ kind: "save" }));
    },
    restore(): void {
      const state = stateStack.pop();
      if (state !== undefined) {
        fillStyle = state.fillStyle;
        strokeStyle = state.strokeStyle;
        lineWidth = state.lineWidth;
        lineCap = state.lineCap;
        lineJoin = state.lineJoin;
        globalAlpha = state.globalAlpha;
        shadowColor = state.shadowColor;
        shadowBlur = state.shadowBlur;
        shadowOffsetX = state.shadowOffsetX;
        shadowOffsetY = state.shadowOffsetY;
        lineDash = state.lineDash;
      }
      records.push(Object.freeze({ kind: "restore" }));
    },
    beginPath(): void {
      records.push(Object.freeze({ kind: "beginPath" }));
    },
    moveTo(x: number, y: number): void {
      records.push(Object.freeze({ kind: "moveTo", x, y }));
    },
    lineTo(x: number, y: number): void {
      records.push(Object.freeze({ kind: "lineTo", x, y }));
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
      records.push(Object.freeze({ kind: "quadraticCurveTo", cpx, cpy, x, y }));
    },
    bezierCurveTo(
      cp1x: number,
      cp1y: number,
      cp2x: number,
      cp2y: number,
      x: number,
      y: number,
    ): void {
      records.push(
        Object.freeze({
          kind: "bezierCurveTo",
          cp1x,
          cp1y,
          cp2x,
          cp2y,
          x,
          y,
        }),
      );
    },
    closePath(): void {
      records.push(Object.freeze({ kind: "closePath" }));
    },
    ellipse(
      x: number,
      y: number,
      radiusX: number,
      radiusY: number,
      rotation: number,
      startAngle: number,
      endAngle: number,
      counterclockwise = false,
    ): void {
      records.push(
        Object.freeze({
          kind: "ellipse",
          x,
          y,
          radiusX,
          radiusY,
          rotation,
          startAngle,
          endAngle,
          counterclockwise,
        }),
      );
    },
    rect(x: number, y: number, width: number, height: number): void {
      records.push(Object.freeze({ kind: "rect", x, y, width, height }));
    },
    roundRect(
      x: number,
      y: number,
      width: number,
      height: number,
      radius: number | number[],
    ): void {
      records.push(
        Object.freeze({
          kind: "roundRect",
          x,
          y,
          width,
          height,
          radius: Array.isArray(radius)
            ? Object.freeze([...radius])
            : (radius as number),
        }),
      );
    },
    fill(): void {
      records.push(
        Object.freeze({
          kind: "fill",
          fillStyle: describePaintStyle(fillStyle),
          globalAlpha,
        }),
      );
    },
    stroke(): void {
      records.push(
        Object.freeze({
          kind: "stroke",
          strokeStyle: describePaintStyle(strokeStyle),
          lineWidth,
          lineCap,
          lineJoin,
          globalAlpha,
        }),
      );
    },
    clip(fillRule?: CanvasFillRule): void {
      records.push(
        Object.freeze({
          kind: "clip",
          ...(fillRule === undefined ? {} : { fillRule }),
        }),
      );
    },
    setLineDash(segments: number[]): void {
      lineDash = Object.freeze([...segments]);
      records.push(Object.freeze({ kind: "setLineDash", segments: lineDash }));
    },
    createLinearGradient(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
    ): CanvasGradient {
      const id = nextGradientId;
      nextGradientId += 1;
      const gradient = {
        addColorStop(offset: number, color: string): void {
          records.push(
            Object.freeze({
              kind: "addColorStop",
              gradientId: id,
              offset,
              color,
            }),
          );
        },
      } as CanvasGradient;
      gradientIds.set(gradient, id);
      records.push(
        Object.freeze({
          kind: "createLinearGradient",
          id,
          x0,
          y0,
          x1,
          y1,
        }),
      );
      return gradient;
    },
    drawImage(_image: CanvasImageSource, ..._values: number[]): void {},
  } satisfies Canvas2DContext;

  return Object.freeze({
    context,
    get records(): readonly CanvasContextRecord[] {
      return Object.freeze([...records]);
    },
    reset(): void {
      records.length = 0;
    },
  });
}

export interface CanvasAdapterCoverage {
  readonly complete: boolean;
  readonly supportedNodeTypes: readonly string[];
  readonly unsupportedNodeTypes: readonly string[];
}

/** Report adapter coverage for node types present in the current EditorState. */
export function getCanvasAdapterCoverageForTest(
  editor: LexicalEditor,
): CanvasAdapterCoverage {
  const nodeTypes = editor.read("latest", () => {
    const result = new Set<string>();
    const visit = (node: LexicalNode): void => {
      result.add(node.getType());
      if ($isElementNode(node)) {
        for (const child of node.getChildren()) {
          visit(child);
        }
      }
    };
    for (const child of $getRoot().getChildren()) {
      visit(child);
    }
    return [...result].sort();
  });
  const canvas = requireCanvasRegistry(editor);
  const supportedNodeTypes: string[] = [];
  const unsupportedNodeTypes: string[] = [];
  for (const nodeType of nodeTypes) {
    (canvas.getNodeAdapter(nodeType) === undefined
      ? unsupportedNodeTypes
      : supportedNodeTypes
    ).push(nodeType);
  }
  return Object.freeze({
    complete: unsupportedNodeTypes.length === 0,
    supportedNodeTypes: Object.freeze(supportedNodeTypes),
    unsupportedNodeTypes: Object.freeze(unsupportedNodeTypes),
  });
}

export function createCanvasTestEditor(
  options: CreateEditorOptions = {},
): LexicalEditorWithDispose {
  const { extensions = [], ...editorOptions } = options;
  return createEditor({
    ...editorOptions,
    extensions: [CanvasSurfaceExtension, ...extensions],
  });
}

export function createTestEditor(
  ...extensions: readonly AnyLexicalExtensionArgument[]
): LexicalEditorWithDispose {
  return createCanvasTestEditor({ extensions });
}

export function getCanvasNodeAdapterForTest<TNode extends LexicalNode>(
  editor: LexicalEditor,
  node: Klass<TNode>,
): CanvasNodeAdapter<TNode> | undefined {
  return requireCanvasRegistry(editor).getNodeAdapter(node.getType()) as
    CanvasNodeAdapter<TNode> | undefined;
}

export function projectEditorStateForTest(
  editor: LexicalEditor,
): CanvasDocumentProjection {
  const canvas = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  );
  return projectEditorState(
    editor.getEditorState(),
    requireCanvasRegistry(editor),
    canvas.config.unsupportedNodePolicy,
  );
}

/**
 * Test-only constructor for product fixtures that exercise public Core
 * composition helpers without exposing raw layout through the extension API.
 */
export function createCanvasFlowArtifactForTest(
  input: TestCanvasFlowArtifactInput,
): CanvasFlowArtifact {
  const rootKey = input.rootKey ?? `${input.id}:root`;
  const objectKeys = collectTestFlowObjectKeys(input.layout);
  const source =
    input.source ??
    Object.freeze({
      rootKey,
      units: Object.freeze([
        Object.freeze({
          key: rootKey,
          nodeType: "test-flow",
          sourceNodeKeys: Object.freeze([rootKey]),
          objectKeys,
        }),
      ]),
    });
  const dependencies = input.dependencies ?? createTestFlowDependencies(source);
  return createCanvasFlowArtifact({
    id: input.id,
    storyId: input.storyId ?? input.id,
    source,
    dependencies,
    layout: input.layout,
    visualExtents: Object.freeze({
      bounds:
        input.visualBounds ??
        Object.freeze({
          x: 0,
          y: 0,
          width: input.layout.width,
          height: input.layout.height,
        }),
    }),
  });
}

/**
 * Test-only Scene construction seam for product composer contract tests.
 *
 * Product tests should use this to exercise Render Kernel's complete placement and
 * source-coverage validation instead of asserting placement DTOs in isolation.
 */
export function validateCanvasPlacementPlanForTest(
  flows: readonly CanvasFlowArtifact[],
  plan: CanvasPlacementPlan,
): void {
  createCanvasSceneModelForTest(flows, plan);
}

/**
 * Build the accepted Scene so product tests can inspect fragment-local
 * geometry. Runs the SPI plan check and the Scene source-coverage invariants
 * that production construction trusts.
 */
export function createCanvasSceneModelForTest(
  flows: readonly CanvasFlowArtifact[],
  plan: CanvasPlacementPlan,
): ReturnType<typeof createCanvasSceneModel> {
  validateCanvasPlacementPlan(flows, plan);
  const scene = createCanvasSceneModel(flows, plan);
  assertCanvasSceneInvariantsForTest(scene);
  return scene;
}

/** Test-only raw layout accessor; product code must use flow metrics/helpers. */
export function getCanvasFlowLayoutForTest(
  flow: CanvasFlowArtifact,
): FlowLayoutArtifact {
  return getCanvasFlowLayout(flow);
}

export function layoutEditorStateForTest(
  editor: LexicalEditor,
  options: TestLayoutOptions = {},
): FlowLayoutArtifact {
  const canvas = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  );
  const lineHeight = options.lineHeight ?? 24;
  const fontSize = 16;
  const exactMeasureText = options.measureText;
  const graphicsProvider = createDeterministicCanvasGraphicsProvider({
    ...(exactMeasureText === undefined
      ? {}
      : {
          measureText: exactMeasureText,
        }),
  });
  const textStyle = Object.freeze({
    fontFamilies: Object.freeze(["Soeditor Test"]),
    fontSize,
    heightMultiplier: lineHeight / fontSize,
    color: Object.freeze({
      red: 17 / 255,
      green: 24 / 255,
      blue: 39 / 255,
      alpha: 1,
    }),
  });
  return layoutEditorState(
    editor.getEditorState(),
    {
      contentWidth: options.width ?? 640,
      padding: options.padding ?? 0,
      lineHeight,
      blockGap:
        options.blockGap ?? lineHeight * DEFAULT_CANVAS_BLOCK_GAP_LINE_FRACTION,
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
    },
    {
      registry: requireCanvasRegistry(editor),
      unsupportedNodePolicy: canvas.config.unsupportedNodePolicy,
    },
  );
}

/**
 * Test-only real-provider composition seam.
 *
 * The returned lease owns only paragraph wrappers/artifacts created for the
 * draft. Formal layout resources and the caller-owned graphics provider remain
 * authoritative and must outlive this lease.
 */
export function applyCompositionDraftWithGraphicsForTest(
  formal: FlowLayoutArtifact,
  draft: TestCompositionDraftInput,
  options: TestGraphicsCompositionOptions,
): DisposableTestGraphicsLayout {
  const formalParagraphs = collectTestLayoutParagraphs(formal);
  const ownedArtifacts = new Set<ParagraphArtifact>();
  let layout: FlowLayoutArtifact;
  try {
    layout = applyCompositionDraft(formal, draft, {
      graphicsProvider: options.graphicsProvider,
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
          const artifact = factory();
          ownedArtifacts.add(artifact);
          return artifact;
        },
      }),
    });
  } catch (error) {
    for (const artifact of ownedArtifacts) artifact.dispose();
    throw error;
  }
  const ownedParagraphs = new Set(
    [...collectTestLayoutParagraphs(layout)].filter(
      (paragraph) => !formalParagraphs.has(paragraph),
    ),
  );
  let disposed = false;
  return Object.freeze({
    layout,
    get disposed(): boolean {
      return disposed;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      const errors: unknown[] = [];
      for (const paragraph of ownedParagraphs) {
        try {
          paragraph.dispose();
        } catch (error) {
          errors.push(error);
        }
      }
      ownedParagraphs.clear();
      for (const artifact of ownedArtifacts) {
        try {
          artifact.dispose();
        } catch (error) {
          errors.push(error);
        }
      }
      ownedArtifacts.clear();
      if (errors.length > 0) {
        throw new AggregateError(
          errors,
          "Canvas graphics draft test lease cleanup failed",
        );
      }
    },
    [Symbol.dispose](): void {
      this.dispose();
    },
  });
}

/**
 * Test-only formal layout using a caller-owned graphics provider.
 *
 * The returned lease owns only ParagraphArtifacts created for this layout;
 * disposing it never disposes the injected provider or its shared runtime.
 */
export function layoutEditorStateWithGraphicsForTest(
  editor: LexicalEditor,
  options: TestGraphicsLayoutOptions,
): DisposableTestGraphicsLayout {
  const canvas = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  );
  const lineHeight =
    options.lineHeight ??
    options.textStyle.fontSize * (options.textStyle.heightMultiplier ?? 1);
  const ownedParagraphs = new Set<ParagraphArtifact>();
  let disposed = false;
  let layout: FlowLayoutArtifact;
  try {
    layout = layoutEditorState(
      editor.getEditorState(),
      {
        contentWidth: options.width ?? 640,
        padding: options.padding ?? 0,
        lineHeight,
        blockGap:
          options.blockGap ??
          lineHeight * DEFAULT_CANVAS_BLOCK_GAP_LINE_FRACTION,
        graphicsProvider: options.graphicsProvider,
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
            const artifact = factory();
            ownedParagraphs.add(artifact);
            return artifact;
          },
        }),
        textStyle: options.textStyle,
        ...(options.paragraphStyle === undefined
          ? {}
          : { paragraphStyle: options.paragraphStyle }),
      },
      {
        registry: requireCanvasRegistry(editor),
        unsupportedNodePolicy: canvas.config.unsupportedNodePolicy,
      },
    );
  } catch (error) {
    for (const artifact of ownedParagraphs) {
      artifact.dispose();
    }
    throw error;
  }

  return Object.freeze({
    layout,
    get disposed(): boolean {
      return disposed;
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const artifact of ownedParagraphs) {
        artifact.dispose();
      }
      ownedParagraphs.clear();
    },
    [Symbol.dispose](): void {
      this.dispose();
    },
  });
}

function collectTestLayoutParagraphs(
  layout: FlowLayoutArtifact,
): ReadonlySet<NonNullable<FlowLayoutArtifact["blocks"][number]["paragraph"]>> {
  const paragraphs = new Set<
    NonNullable<FlowLayoutArtifact["blocks"][number]["paragraph"]>
  >();
  const addParagraph = (
    paragraph: NonNullable<FlowLayoutArtifact["blocks"][number]["paragraph"]>,
  ): void => {
    paragraphs.add(paragraph);
    for (const band of paragraph.bands ?? []) addParagraph(band.paragraph);
    for (const context of paragraph.inlineContexts ?? [])
      addParagraph(context.paragraph);
  };
  const visit = (block: FlowLayoutArtifact["blocks"][number]): void => {
    if (block.paragraph !== undefined) addParagraph(block.paragraph);
    if (block.marker !== undefined) paragraphs.add(block.marker.paragraph);
    for (const cell of block.grid?.cells ?? []) cell.blocks.forEach(visit);
  };
  layout.blocks.forEach(visit);
  return paragraphs;
}

function collectTestFlowObjectKeys(
  layout: FlowLayoutArtifact,
): readonly string[] {
  const keys: string[] = [];
  const visit = (block: FlowLayoutArtifact["blocks"][number]): void => {
    keys.push(block.key);
    for (const cell of block.grid?.cells ?? []) {
      cell.blocks.forEach(visit);
    }
  };
  layout.blocks.forEach(visit);
  return Object.freeze(keys);
}

function createTestFlowDependencies(
  source: CanvasFlowSourceMetadata,
): CanvasFlowDependencyMetadata {
  const sourceNodeKeys = new Set<string>([source.rootKey]);
  const objectKeys = new Set<string>();
  const unitKeyByObjectKey = new Map<string, string>();
  for (const unit of source.units) {
    unit.sourceNodeKeys.forEach((key) => sourceNodeKeys.add(key));
    for (const key of unit.objectKeys) {
      objectKeys.add(key);
      unitKeyByObjectKey.set(key, unit.key);
    }
  }
  return Object.freeze({
    sourceNodeKeys,
    objectKeys,
    unitKeyByObjectKey,
  });
}

export type { CanvasDocumentProjection, DocumentLayout, FlowLayoutArtifact };
export type { CanvasFlowArtifact };
export type { Canvas2DContext };
export type {
  CanvasGraphicsProvider,
  GraphicsColor,
  RasterSurface,
} from "@soeditor/render-kernel";
export type { ParagraphRasterHost } from "./runtime/graphics/paragraph-raster-host.js";
export type { CanvasImageResolver } from "./runtime/image-cache.js";
export { executeCanvasTargetDisplayList } from "./runtime/paint/display-list.js";
export {
  executeCanvasDisplayListForTest,
  type ExecuteCanvasDisplayListForTestOptions,
} from "./testing/display-list.js";
export {
  fragmentCanvasFlow,
  fragmentCanvasLinearFlow,
} from "@soeditor/render-kernel";

function requireCanvasRegistry(editor: LexicalEditor): CanvasSurfaceRegistry {
  const registry = getCanvasSurfaceRegistry(editor);
  if (registry === undefined) {
    throw new Error("Editor is not configured with CanvasSurfaceExtension");
  }
  return registry;
}
