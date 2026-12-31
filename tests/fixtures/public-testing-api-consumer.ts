import type { EditorState } from "lexical";

import {
  CANVAS_PARITY_CANVASKIT_VERSION,
  CANVAS_PARITY_ENVIRONMENT,
  CANVAS_PARITY_FONT_FAMILY,
  CANVAS_PARITY_SCREENSHOT_OPTIONS,
  assertCanvasParityBrowserEnvironmentForTest,
  compareCanvasParityRegionPixelsForTest,
  createCanvasKitParityGraphicsProviderForTest,
  createCanvasParityBrowserFixtureForTest,
  createCanvasParitySnapshotForTest,
  executeCanvasDisplayListForTest,
  fragmentCanvasFlow,
  measureCanvasParityRegionRasterDiagnosticsForTest,
  measureCanvasSurfaceRasterDiagnosticsForTest,
  parseCanvasParityOpaqueHexBackgroundForTest,
  resolveInlineCaretActionAtOffset,
  snapshotCanvasDisplayListForParityTest,
  snapshotCanvasLayoutForParityTest,
  snapshotCanvasProjectionForParityTest,
  snapshotLexicalEditorStateForParityTest,
  type CanvasAtom,
  type CanvasFlowRequest,
  type CanvasFragmentainerSpec,
  type CanvasKitParityGraphicsProviderInput,
  type CanvasParityBrowserFixture,
  type CanvasParityEnvironment,
  type CanvasParityInkBounds,
  type CanvasParityRegionComparison,
  type CanvasParityRegionRasterDiagnostics,
  type CanvasProjectionNode,
  type CanvasParityPixelData,
  type CanvasParityScreenshotOptions,
  type CanvasParitySnapshot,
  type CanvasParitySnapshotInput,
  type CanvasParitySnapshotValue,
  type CanvasSurfaceRasterDiagnostics,
  type CanvasDocumentProjection,
  type CreateCanvasParityBrowserFixtureOptions,
  type FlowLayoutArtifact,
  type ExecuteCanvasDisplayListForTestOptions,
} from "@soeditor/testing";
import type { CanvasGraphicsProvider } from "@soeditor/testing";

declare const editorState: EditorState;
declare const projection: CanvasDocumentProjection;
declare const layout: FlowLayoutArtifact;
declare const fontBytes: ArrayBuffer;
declare const ownerWindow: Window;
declare const ownerDocument: Document;
declare const executeOptions: ExecuteCanvasDisplayListForTestOptions;
declare const testAtom: CanvasAtom;
declare const testFlowRequest: CanvasFlowRequest;
declare const testFragmentainer: CanvasFragmentainerSpec;
declare const testProjectionNode: CanvasProjectionNode;

const environment: CanvasParityEnvironment = CANVAS_PARITY_ENVIRONMENT;
const screenshotOptions: CanvasParityScreenshotOptions =
  CANVAS_PARITY_SCREENSHOT_OPTIONS;
const input: CanvasParitySnapshotInput = {
  editorState,
  projection,
  layout,
  environment,
};
const snapshot: CanvasParitySnapshot = createCanvasParitySnapshotForTest(input);
const semantic: CanvasParitySnapshotValue =
  snapshotLexicalEditorStateForParityTest(editorState);
const projectionSnapshot: CanvasParitySnapshotValue =
  snapshotCanvasProjectionForParityTest(projection);
const layoutSnapshot: CanvasParitySnapshotValue =
  snapshotCanvasLayoutForParityTest(layout, { projection });
const displayListSnapshot: CanvasParitySnapshotValue =
  snapshotCanvasDisplayListForParityTest(layout, { projection });

const providerInput: CanvasKitParityGraphicsProviderInput = {
  fontBytes,
  canvasKitWasmUrl: "/assets/canvaskit.wasm",
};
const graphicsProvider: Promise<CanvasGraphicsProvider> =
  createCanvasKitParityGraphicsProviderForTest(providerInput);
const browserOptions: CreateCanvasParityBrowserFixtureOptions = {
  ownerDocument,
  kind: "canvas",
  fontUrl: "/assets/roboto.woff",
};
const fixture: Promise<CanvasParityBrowserFixture> =
  createCanvasParityBrowserFixtureForTest(browserOptions);
const pixels: CanvasParityPixelData = {
  width: 1,
  height: 1,
  data: new Uint8ClampedArray([255, 255, 255, 255]),
};
const diagnostics: CanvasSurfaceRasterDiagnostics =
  measureCanvasSurfaceRasterDiagnosticsForTest(pixels, pixels);
const regionComparison: CanvasParityRegionComparison =
  compareCanvasParityRegionPixelsForTest(pixels, pixels, {
    region: { x: 0, y: 0, width: 1, height: 1 },
    background: parseCanvasParityOpaqueHexBackgroundForTest("#ffffff"),
    inkThreshold: 8,
    thresholds: {
      position: 2,
      size: 2,
      inkCoverage: 0.18,
      inkShape: 0.08,
      activePixels: 0.34,
      channelDelta: 25,
    },
  });
const regionDiagnostics: CanvasParityRegionRasterDiagnostics =
  measureCanvasParityRegionRasterDiagnosticsForTest(pixels, pixels, {
    region: { x: 0, y: 0, width: 1, height: 1 },
    background: parseCanvasParityOpaqueHexBackgroundForTest("#ffffff"),
    inkThreshold: 8,
    neighborhoodRadius: 2,
    channelDelta: 25,
  });
const ink: CanvasParityInkBounds | null = diagnostics.domInk;
const displayListExecutor: typeof executeCanvasDisplayListForTest =
  executeCanvasDisplayListForTest;
const genericFragmenter: typeof fragmentCanvasFlow = fragmentCanvasFlow;
const inlineCaretResolver: typeof resolveInlineCaretActionAtOffset =
  resolveInlineCaretActionAtOffset;

assertCanvasParityBrowserEnvironmentForTest(ownerWindow);
const version: "0.42.0" = CANVAS_PARITY_CANVASKIT_VERSION;
const family: "Soeditor Roboto Fixture" = CANVAS_PARITY_FONT_FAMILY;
void [
  environment,
  screenshotOptions,
  snapshot,
  semantic,
  projectionSnapshot,
  layoutSnapshot,
  displayListSnapshot,
  graphicsProvider,
  fixture,
  diagnostics,
  regionComparison,
  regionDiagnostics,
  ink,
  version,
  family,
  displayListExecutor,
  genericFragmenter,
  inlineCaretResolver,
  executeOptions,
  testAtom,
  testFlowRequest,
  testFragmentainer,
  testProjectionNode,
];

// @ts-expect-error Parity helpers are test-only and must not enter the Core production entry.
import { CANVAS_PARITY_ENVIRONMENT as ForbiddenParityEnvironment } from "@soeditor/core";
void ForbiddenParityEnvironment;
