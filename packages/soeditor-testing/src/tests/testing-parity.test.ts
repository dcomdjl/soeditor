import { loadDeterministicTestFont } from "@soeditor/canvaskit/testing";
import { afterEach, describe, expect, it } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  createCommand,
  type LexicalEditor,
} from "lexical";
import type { CanvasDocumentProjection } from "@soeditor/surface-canvas/testing";

import {
  CANVAS_PARITY_ENVIRONMENT,
  CANVAS_PARITY_SCREENSHOT_OPTIONS,
  assertCanvasParityBrowserEnvironmentForTest,
  compareCanvasParityRegionPixelsForTest,
  createCanvasKitParityGraphicsProviderForTest,
  createCanvasParitySnapshotForTest,
  createTestEditor,
  layoutEditorStateForTest,
  measureCanvasParityRegionRasterDiagnosticsForTest,
  measureCanvasSurfaceRasterDiagnosticsForTest,
  projectEditorStateForTest,
  parseCanvasParityOpaqueHexBackgroundForTest,
  snapshotCanvasDisplayListForParityTest,
  snapshotCanvasProjectionForParityTest,
} from "../index.js";

describe("Render Kernel parity testing harness", () => {
  const editors: Array<LexicalEditor & { dispose(): void }> = [];

  afterEach(() => {
    while (editors.length > 0) {
      editors.pop()?.dispose();
    }
  });

  it("pins the normative CanvasKit, font, viewport, DPR, theme and screenshot threshold", () => {
    expect(CANVAS_PARITY_ENVIRONMENT).toMatchObject({
      profileId: "soeditor-render-kernel-parity-v1",
      canvasKitVersion: "0.42.0",
      font: {
        family: "Soeditor Roboto Fixture",
        sha256:
          "6cff12116b83321230347db75d0721e70c27c6ec69eccca93ca4b1556eaaf67f",
      },
      viewport: { width: 800, height: 600 },
      surface: { width: 640, height: 360, padding: 16 },
      dpr: 1,
      zoom: 1,
      rasterDiagnostics: {
        channelDelta: 25,
        inkThreshold: 8,
        neighborhoodRadius: 2,
      },
      theme: {
        background: "#ffffff",
        textColor: "#111827",
        fontSize: 16,
        lineHeight: 24,
      },
    });
    expect(CANVAS_PARITY_SCREENSHOT_OPTIONS).toEqual(
      CANVAS_PARITY_ENVIRONMENT.screenshot,
    );
    expect(CANVAS_PARITY_SCREENSHOT_OPTIONS.comparatorOptions).toEqual({
      allowedMismatchedPixelRatio: 0.005,
      threshold: 0.1,
      includeAA: false,
    });
    expect(Object.isFrozen(CANVAS_PARITY_ENVIRONMENT)).toBe(true);
    expect(Object.isFrozen(CANVAS_PARITY_ENVIRONMENT.theme.cssVariables)).toBe(
      true,
    );
    const drifted = {
      ...CANVAS_PARITY_ENVIRONMENT,
      surface: { ...CANVAS_PARITY_ENVIRONMENT.surface, width: 641 },
    } as unknown as typeof CANVAS_PARITY_ENVIRONMENT;
    expect(() =>
      assertCanvasParityBrowserEnvironmentForTest(window, drifted),
    ).toThrow(/viewport geometry/i);
  });

  it("canonicalizes volatile Lexical identities across equivalent editors", () => {
    const first = keep(createTestEditor());
    seed(first);
    const second = keep(createTestEditor());
    seed(second);

    const firstProjection = projectEditorStateForTest(first);
    const secondProjection = projectEditorStateForTest(second);
    expect(firstProjection.children[0]?.key).not.toBe(
      secondProjection.children[0]?.key,
    );

    const firstSnapshot = createCanvasParitySnapshotForTest({
      editorState: first.getEditorState(),
      projection: firstProjection,
      layout: layoutEditorStateForTest(first, {
        width: 608,
        padding: 16,
        lineHeight: 24,
      }),
    });
    const secondSnapshot = createCanvasParitySnapshotForTest({
      editorState: second.getEditorState(),
      projection: secondProjection,
      layout: layoutEditorStateForTest(second, {
        width: 608,
        padding: 16,
        lineHeight: 24,
      }),
    });

    expect(firstSnapshot).toEqual(secondSnapshot);
    expect(firstSnapshot.projection).toMatchObject({
      children: [{ key: "key-1", children: [{ key: "key-2" }] }],
    });
  });

  it("snapshots the authoritative four-pass display list without live methods", () => {
    const editor = keep(createTestEditor());
    seed(editor);
    const projection = projectEditorStateForTest(editor);
    const layout = layoutEditorStateForTest(editor, {
      width: 608,
      padding: 16,
      lineHeight: 24,
    });

    const snapshot = snapshotCanvasDisplayListForParityTest(layout, {
      projection,
    });
    const record = snapshot as Readonly<Record<string, unknown>>;
    const commands = record.commands as readonly Readonly<
      Record<string, unknown>
    >[];

    expect(commands.map((command) => command.pass)).toEqual([
      "background",
      "background",
      "content",
      "foreground",
      "overlay",
    ]);
    expect(commands.map((command) => command.zOrder)).toEqual([0, 1, 2, 3, 4]);
    const serialized = JSON.stringify(snapshot);
    expect(serialized).toContain('"kind":"paragraph-artifact"');
    expect(serialized).not.toContain("function");
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(commands)).toBe(true);
  });

  it("snapshots Lexical command identity opaquely without hiding data payload types", () => {
    const command = createCommand<{ readonly type: string }>(
      "fixture/PARITY_COMMAND",
    );
    const projection: CanvasDocumentProjection = {
      children: [
        {
          kind: "atom",
          key: "atom-key",
          text: "fixture",
          interaction: {
            type: "dispatch-command",
            command,
            payload: { type: "payload-type" },
            targetKey: "atom-key",
            targetType: "fixture-atom",
          },
        },
      ],
      capabilities: {
        editing: "editable",
        ime: "unsupported",
        readonlyNodeTypes: [],
        imeUnsupportedNodeTypes: ["fixture-atom"],
      },
      readonlyNodeKeys: [],
      imeUnsupportedNodeKeys: ["atom-key"],
      unsupportedNodes: [],
    };

    expect(snapshotCanvasProjectionForParityTest(projection)).toMatchObject({
      children: [
        {
          interaction: {
            command: "[LexicalCommand]",
            payload: { type: "payload-type" },
          },
        },
      ],
    });
  });

  it("rejects a drifted fixed-font fixture before initializing CanvasKit", async () => {
    await expect(
      createCanvasKitParityGraphicsProviderForTest({
        fontBytes: new Uint8Array([1, 2, 3]),
        canvasKitWasmUrl: "/assets/canvaskit.wasm",
      }),
    ).rejects.toThrow(/font mismatch/i);
  });

  it("rejects a drifted optional CJK fixture before initializing CanvasKit", async () => {
    await expect(
      createCanvasKitParityGraphicsProviderForTest({
        fontBytes: await loadDeterministicTestFont(),
        mixedScriptFontBytes: new Uint8Array([1, 2, 3]),
        canvasKitWasmUrl: "/assets/canvaskit.wasm",
      }),
    ).rejects.toThrow(/mixed-script font mismatch/i);
  });

  it("measures decoded DOM and Canvas pixels without a global acceptance result", () => {
    const pixels = {
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([17, 24, 39, 255, 255, 255, 255, 255]),
    };
    const diagnostics = measureCanvasSurfaceRasterDiagnosticsForTest(
      pixels,
      pixels,
    );
    expect(diagnostics).toEqual({
      domInk: { x: 0, y: 0, width: 1, height: 1 },
      canvasInk: { x: 0, y: 0, width: 1, height: 1 },
      mismatchedPixelRatio: 0,
      weightedInkMassDelta: 0,
      binaryPixelCountDelta: 0,
      weightedCentroidDelta: 0,
      weightedSpreadDelta: 0,
      inkPositionDelta: 0,
      inkSizeDelta: 0,
      inkShapeMismatch: 0,
      exactActivePixelMismatch: 0,
      neighborhoodActivePixelMismatch: 0,
    });
    expect(diagnostics).not.toHaveProperty("comparable");
    expect(
      measureCanvasSurfaceRasterDiagnosticsForTest(
        {
          width: 1,
          height: 1,
          data: new Uint8ClampedArray([0, 0, 0, 0]),
        },
        {
          width: 1,
          height: 1,
          data: new Uint8ClampedArray([255, 0, 0, 0]),
        },
      ).mismatchedPixelRatio,
    ).toBe(0);
    expect(() =>
      measureCanvasSurfaceRasterDiagnosticsForTest(pixels, {
        width: 1,
        height: 1,
        data: new Uint8ClampedArray([255, 255, 255, 255]),
      }),
    ).toThrow(/dimensions/i);
  });

  it("reports raster differences without selecting an acceptance profile", () => {
    const fullInk = metricPixels(
      10,
      Array.from({ length: 10 }, (_, x) => [x, 0, 0, 0, 0, 255] as const),
    );
    const eightyPercentInk = metricPixels(
      10,
      [0, 1, 2, 3, 6, 7, 8, 9].map((x) => [x, 0, 0, 0, 0, 255] as const),
    );

    const diagnostics = measureCanvasSurfaceRasterDiagnosticsForTest(
      fullInk,
      eightyPercentInk,
    );

    expect(diagnostics).toMatchObject({
      inkShapeMismatch: 0,
      neighborhoodActivePixelMismatch: 0,
    });
    expect(diagnostics.weightedInkMassDelta).toBeCloseTo(0.2, 10);
    expect(diagnostics).not.toHaveProperty("profile");
    expect(diagnostics).not.toHaveProperty("comparable");
  });

  it("uses composited weighted mass and neighborhood color as independent gates", () => {
    const background = parseCanvasParityOpaqueHexBackgroundForTest("#ffffff");
    const baseOptions = {
      region: { x: 0, y: 0, width: 5, height: 1 },
      background,
      inkThreshold: 8,
      thresholds: {
        position: 2,
        size: 2,
        inkCoverage: 0.18,
        inkShape: 0.08,
        activePixels: 0.34,
        channelDelta: 25,
      },
    } as const;
    const alphaBlack = metricPixels(5, [[1, 0, 0, 0, 0, 128]]);
    const opaqueGray = metricPixels(5, [[1, 0, 127, 127, 127, 255]]);
    const sameColorShifted = metricPixels(5, [[2, 0, 0, 0, 0, 128]]);
    const sameColorTwoPixelsShifted = metricPixels(5, [[3, 0, 0, 0, 0, 128]]);
    const wrongHue = metricPixels(5, [[1, 0, 220, 24, 24, 255]]);

    const composited = compareCanvasParityRegionPixelsForTest(
      alphaBlack,
      opaqueGray,
      baseOptions,
    );
    expect(composited.inkCoverageDelta).toBeCloseTo(0, 10);
    expect(composited.neighborhoodActivePixelMismatch).toBe(0);
    expect(composited.comparable).toBe(true);

    const regionDiagnostics = measureCanvasParityRegionRasterDiagnosticsForTest(
      alphaBlack,
      opaqueGray,
      {
        region: baseOptions.region,
        background,
        inkThreshold: baseOptions.inkThreshold,
        neighborhoodRadius: baseOptions.thresholds.position,
        channelDelta: baseOptions.thresholds.channelDelta,
      },
    );
    expect(regionDiagnostics.inkCoverageDelta).toBeCloseTo(0, 10);
    expect(regionDiagnostics).not.toHaveProperty("comparable");

    const shifted = compareCanvasParityRegionPixelsForTest(
      alphaBlack,
      sameColorShifted,
      baseOptions,
    );
    expect(shifted.exactActivePixelMismatch).toBeGreaterThan(0);
    expect(shifted.neighborhoodActivePixelMismatch).toBe(0);
    expect(shifted.comparable).toBe(true);

    const twoPixelsShifted = compareCanvasParityRegionPixelsForTest(
      alphaBlack,
      sameColorTwoPixelsShifted,
      baseOptions,
    );
    expect(twoPixelsShifted.positionDelta).toBe(2);
    expect(twoPixelsShifted.inkShapeMismatch).toBe(1);
    expect(twoPixelsShifted.comparable).toBe(false);

    const recolored = compareCanvasParityRegionPixelsForTest(
      alphaBlack,
      wrongHue,
      baseOptions,
    );
    expect(recolored.neighborhoodActivePixelMismatch).toBe(1);
    expect(recolored.comparable).toBe(false);
  });

  function keep<T extends LexicalEditor & { dispose(): void }>(editor: T): T {
    editors.push(editor);
    return editor;
  }
});

function seed(editor: LexicalEditor): void {
  editor.update(
    () => {
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(
            $createTextNode("office AV — Render Kernel parity"),
          ),
        );
    },
    { discrete: true },
  );
}

function metricPixels(
  width: number,
  entries: readonly (readonly [
    x: number,
    y: number,
    red: number,
    green: number,
    blue: number,
    alpha: number,
  ])[],
): {
  readonly width: number;
  readonly height: 1;
  readonly data: Uint8ClampedArray;
} {
  const data = new Uint8ClampedArray(width * 4);
  data.fill(255);
  for (const [x, , red, green, blue, alpha] of entries) {
    const offset = x * 4;
    data[offset] = red;
    data[offset + 1] = green;
    data[offset + 2] = blue;
    data[offset + 3] = alpha;
  }
  return Object.freeze({ width, height: 1 as const, data });
}
