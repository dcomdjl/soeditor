import { describe, expect, it } from "vitest";

import {
  layoutAtomVisualIntrinsic,
  layoutBlockParagraph,
} from "@soeditor/render-kernel";
import type {
  CanvasChromeStyle,
  CanvasTextStyle,
} from "@soeditor/render-kernel";
import { createDeterministicLayoutOptions } from "./layout.test-support.js";

const chrome = (color: string): CanvasChromeStyle =>
  Object.freeze({
    background: Object.freeze({ kind: "solid", color }),
  });

describe("Canvas atom style ownership", () => {
  it("excludes chrome from paragraph fingerprints but includes text resources", () => {
    const options = createDeterministicLayoutOptions();
    const layout = (
      textStyle: CanvasTextStyle,
      paintStyle: CanvasChromeStyle,
    ) =>
      layoutAtomVisualIntrinsic(
        "atom",
        Object.freeze([
          Object.freeze({
            kind: "text" as const,
            text: "value",
            textStyle,
            paintStyle,
          }),
        ]),
        options,
      );

    const first = layout(
      Object.freeze({ color: "#0f172a" }),
      chrome("#f8fafc"),
    );
    const chromeOnlyChange = layout(
      Object.freeze({ color: "#0f172a" }),
      chrome("#e2e8f0"),
    );
    const textResourceChange = layout(
      Object.freeze({ color: "#2563eb" }),
      chrome("#e2e8f0"),
    );

    const firstPart = first.parts[0];
    const chromeOnlyPart = chromeOnlyChange.parts[0];
    const textResourcePart = textResourceChange.parts[0];
    if (
      firstPart?.kind !== "text" ||
      chromeOnlyPart?.kind !== "text" ||
      textResourcePart?.kind !== "text"
    ) {
      throw new Error("expected text atom visual layouts");
    }

    expect(chromeOnlyPart.paragraphResource.fingerprint).toBe(
      firstPart.paragraphResource.fingerprint,
    );
    expect(textResourcePart.paragraphResource.fingerprint).not.toBe(
      firstPart.paragraphResource.fingerprint,
    );
    expect(firstPart.paragraphResource.fingerprint).not.toContain("#f8fafc");
    expect(chromeOnlyPart.paragraphResource.fingerprint).not.toContain(
      "#e2e8f0",
    );

    for (const part of [firstPart, chromeOnlyPart, textResourcePart]) {
      part.paragraph.dispose();
      part.paragraphResource.artifact.dispose();
    }
  });

  it("excludes inherited inline chrome from document paragraph fingerprints", () => {
    const options = createDeterministicLayoutOptions();
    const layout = (
      textStyle: CanvasTextStyle,
      chromeStyle: CanvasChromeStyle,
    ) =>
      layoutBlockParagraph(
        "inline-style-ownership",
        "value",
        Object.freeze([
          Object.freeze({
            key: "text",
            start: 0,
            end: 5,
            textStyleLayers: Object.freeze([textStyle]),
            chromeStyle,
          }),
        ]),
        Object.freeze([]),
        options,
        200,
      );

    const first = layout(
      Object.freeze({ color: "#0f172a" }),
      chrome("#f8fafc"),
    );
    const chromeOnlyChange = layout(
      Object.freeze({ color: "#0f172a" }),
      chrome("#e2e8f0"),
    );
    const textResourceChange = layout(
      Object.freeze({ color: "#2563eb" }),
      chrome("#e2e8f0"),
    );

    expect(chromeOnlyChange.resource.fingerprint).toBe(
      first.resource.fingerprint,
    );
    expect(textResourceChange.resource.fingerprint).not.toBe(
      first.resource.fingerprint,
    );
    expect(first.resource.fingerprint).not.toContain("#f8fafc");
    expect(chromeOnlyChange.resource.fingerprint).not.toContain("#e2e8f0");

    for (const paragraph of [first, chromeOnlyChange, textResourceChange]) {
      paragraph.paragraph.dispose();
      paragraph.resource.artifact.dispose();
    }
  });
});
