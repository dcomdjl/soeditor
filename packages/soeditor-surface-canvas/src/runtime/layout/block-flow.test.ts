import { describe, expect, it } from "vitest";

import { applyCompositionDraft } from "./draft-layout.js";
import { stackBlocks } from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "./layout.test-support.js";

describe("Canvas block gap", () => {
  it("preserves the historical line-height-relative gap when unconfigured", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 100,
      padding: 5,
      lineHeight: 20,
    });
    const first = createDeterministicUnpositionedBlock({
      key: "first",
      text: "first",
      options,
    });
    const second = createDeterministicUnpositionedBlock({
      key: "second",
      text: "second",
      options,
    });

    const layout = stackBlocks([first, second], options);

    expect(layout.blocks[0]!.box.marginBox.y).toBe(5);
    expect(layout.blocks[1]!.box.marginBox.y).toBe(32);
    expect(layout.height).toBe(57);
    expect(
      layout.blocks[1]!.box.marginBox.y +
        layout.blocks[1]!.box.marginBox.height +
        layout.padding,
    ).toBe(layout.height);
  });

  it("uses the resolved host gap between stacked blocks", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 100,
      padding: 0,
      lineHeight: 20,
      blockGap: 11,
    });
    const first = createDeterministicUnpositionedBlock({
      key: "first",
      text: "first",
      options,
    });
    const second = createDeterministicUnpositionedBlock({
      key: "second",
      text: "second",
      options,
    });

    const layout = stackBlocks([first, second], options);
    const positionedFirst = layout.blocks[0]!;
    const positionedSecond = layout.blocks[1]!;

    expect(positionedFirst.box.marginBox.y).toBe(0);
    expect(
      positionedSecond.box.marginBox.y -
        (positionedFirst.box.marginBox.y +
          positionedFirst.box.marginBox.height),
    ).toBe(11);
    expect(layout.blockGap).toBe(11);
    expect(
      positionedSecond.box.marginBox.y + positionedSecond.box.marginBox.height,
    ).toBe(layout.height);
  });

  it("retains the resolved host gap through an IME draft relayout", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 100,
      padding: 0,
      lineHeight: 20,
      blockGap: 13,
    });
    const first = createDeterministicUnpositionedBlock({
      key: "first",
      text: "first",
      options,
    });
    const second = createDeterministicUnpositionedBlock({
      key: "second",
      text: "second",
      options,
    });
    const formal = stackBlocks([first, second], options);

    const draft = applyCompositionDraft(
      formal,
      {
        blockKey: "first",
        startOffset: 5,
        endOffset: 5,
        preedit: "!",
      },
      {
        graphicsProvider: options.graphicsProvider,
        paragraphArtifacts: options.paragraphArtifacts,
      },
    );

    expect(draft.blockGap).toBe(13);
    expect(
      draft.blocks[1]!.box.marginBox.y -
        (draft.blocks[0]!.box.marginBox.y +
          draft.blocks[0]!.box.marginBox.height),
    ).toBe(13);
  });
});
