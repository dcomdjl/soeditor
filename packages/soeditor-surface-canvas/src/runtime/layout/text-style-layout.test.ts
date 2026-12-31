import { describe, expect, it } from "vitest";

import { stackBlocks } from "@soeditor/render-kernel";
import type { BlockTextRun } from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "./layout.test-support.js";

const fontAwareMeasureText = (
  text: string,
  style: Readonly<{ fontSize: number }>,
): number => (text.length * style.fontSize) / 2;

describe("Canvas text style line boxes", () => {
  it("expands a visual line for fontSize without overlapping following content", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 24,
      padding: 0,
      lineHeight: 24,
      measureText: fontAwareMeasureText,
    });
    const textRuns: readonly BlockTextRun[] = [
      {
        key: "large-text",
        start: 0,
        end: 1,
        textStyleLayers: Object.freeze([{ fontSize: 48 }]),
      },
    ];
    const layout = stackBlocks(
      [
        Object.freeze({
          ...createDeterministicUnpositionedBlock({
            key: "first-block",
            text: "AB",
            options,
            textRuns,
          }),
          key: "first-block",
          textNodeKeys: ["large-text"],
          textNodeRanges: [{ start: 0, end: 2 }],
        }),
        Object.freeze({
          ...createDeterministicUnpositionedBlock({
            key: "second-block",
            text: "C",
            options,
          }),
          key: "second-block",
          textNodeKeys: ["second-text"],
          textNodeRanges: [{ start: 0, end: 1 }],
        }),
      ],
      options,
    );
    const firstBlock = layout.blocks[0]!;
    const secondBlock = layout.blocks[1]!;

    expect(firstBlock.paragraph?.textRuns[0]?.style.fontSize).toBe(48);
    expect(secondBlock.box.marginBox.y).toBeGreaterThanOrEqual(
      firstBlock.box.marginBox.y + firstBlock.box.marginBox.height,
    );
  });
});
