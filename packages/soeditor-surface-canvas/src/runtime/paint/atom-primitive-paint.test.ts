import { describe, expect, it } from "vitest";

import {
  layoutAtomVisualIntrinsic,
  stackBlocks,
} from "@soeditor/render-kernel";
import type { BlockAtomRun } from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import type { Canvas2DContext } from "../context.js";
import {
  createCanvasContextRecorder,
  executeCanvasDisplayListForTest,
} from "../../testing.js";

describe("atom Canvas2D primitive paint", () => {
  it("paints only image/chrome and reports a loaded image draw failure", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 100,
      lineHeight: 20,
      unitWidth: 10,
    });
    const visual = Object.freeze([
      Object.freeze({
        kind: "image" as const,
        src: "/broken.png",
        alt: "ALT",
        width: 40,
        height: 30,
        paintStyle: Object.freeze({
          background: Object.freeze({ kind: "solid", color: "#f8fafc" }),
          border: Object.freeze({
            paint: Object.freeze({ kind: "solid", color: "#94a3b8" }),
            width: 1,
            style: "solid",
          }),
        }),
      }),
    ]);
    const visualLayout = layoutAtomVisualIntrinsic(
      "image-atom",
      visual,
      options,
    );
    const atom = Object.freeze({
      key: "image-atom",
      start: 0,
      end: 3,
      visual,
      visualLayout,
    }) satisfies BlockAtomRun;
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "image-block",
          text: "ALT",
          atomRuns: [atom],
          options,
        }),
      ],
      options,
    );
    const recorder = createCanvasContextRecorder();
    const context = Object.assign(recorder.context, {
      drawImage(): void {
        throw new Error("decode surface rejected source");
      },
    }) satisfies Canvas2DContext;
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;
    const failures: string[] = [];
    const shared = {
      layout,
      cssWidth: layout.width,
      cssHeight: layout.height,
      dpr: 1,
      zoom: 1,
      color: "#0f172a",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
      imageResolver: () => ({
        source: {} as CanvasImageSource,
        naturalWidth: 40,
        naturalHeight: 30,
      }),
      onImagePaintFailure: (key: string) => failures.push(key),
    } as const;

    executeCanvasDisplayListForTest(context, canvas, shared);

    expect(failures).toEqual(["image-atom:visual:0:image-alt"]);
    expect(
      recorder.records.some(
        (record) =>
          record.kind === "fillRect" && record.fillStyle === "#f8fafc",
      ),
    ).toBe(true);
    expect(
      recorder.records.filter(
        (record) =>
          record.kind === "stroke" && record.strokeStyle === "#94a3b8",
      ).length,
    ).toBeGreaterThan(0);
  });
});
