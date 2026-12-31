import notoSansScFontUrl from "@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff?url";
// Cross-backend line-metric conformance is owned by @soeditor/testing.
import robotoFontUrl from "@fontsource/roboto/files/roboto-latin-400-normal.woff?url";
import canvasKitWasmUrl from "canvaskit-wasm/bin/canvaskit.wasm?url";
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { createCanvasKitGraphicsProvider } from "@soeditor/canvaskit";
import { createEditor } from "@soeditor/core";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import { attachDomSurface } from "@soeditor/surface-dom";
import {
  CANVAS_PARITY_ENVIRONMENT,
  CANVAS_PARITY_MIXED_SCRIPT_FONT,
  assertCanvasParityBrowserEnvironmentForTest,
  createCanvasParityBrowserFixtureForTest,
  layoutEditorStateWithGraphicsForTest,
  sha256Hex,
} from "../index.js";

const cleanups: Array<() => void> = [];

afterEach(() => {
  const errors: unknown[] = [];
  while (cleanups.length > 0) {
    try {
      cleanups.pop()?.();
    } catch (error) {
      errors.push(error);
    }
  }
  document.body.replaceChildren();
  if (errors.length > 0) {
    throw new AggregateError(
      errors,
      "Mixed-script browser fixture cleanup failed",
    );
  }
});

describe("stable line metrics across scripts in real browsers", () => {
  it("keeps Canvas line boxes identical when CJK enters a Latin paragraph", async () => {
    assertCanvasParityBrowserEnvironmentForTest(window);

    const [robotoResponse, notoResponse] = await Promise.all([
      fetch(robotoFontUrl),
      fetch(notoSansScFontUrl),
    ]);
    expect(robotoResponse.ok).toBe(true);
    expect(notoResponse.ok).toBe(true);
    const robotoBytes = new Uint8Array(await robotoResponse.arrayBuffer());
    const notoBytes = new Uint8Array(await notoResponse.arrayBuffer());
    expect(await sha256Hex(notoBytes)).toBe(
      CANVAS_PARITY_MIXED_SCRIPT_FONT.sha256,
    );

    const graphicsProvider = await createCanvasKitGraphicsProvider({
      locateFile(file) {
        return file.endsWith(".wasm") ? canvasKitWasmUrl : file;
      },
      fonts: Object.freeze([
        Object.freeze({
          id: CANVAS_PARITY_ENVIRONMENT.font.id,
          family: CANVAS_PARITY_ENVIRONMENT.font.family,
          bytes: robotoBytes,
          style: Object.freeze({ weight: 400 }),
        }),
        Object.freeze({
          id: CANVAS_PARITY_MIXED_SCRIPT_FONT.id,
          family: CANVAS_PARITY_MIXED_SCRIPT_FONT.family,
          bytes: notoBytes,
          style: Object.freeze({ weight: 400 }),
        }),
      ]),
    });
    cleanups.push(() => graphicsProvider.dispose());

    const editor = createEditor({ extensions: [CanvasSurfaceExtension] });
    cleanups.push(() => editor.dispose());

    const textStyle = Object.freeze({
      fontFamilies: Object.freeze([
        CANVAS_PARITY_ENVIRONMENT.font.family,
        CANVAS_PARITY_MIXED_SCRIPT_FONT.family,
      ]),
      fontSize: CANVAS_PARITY_ENVIRONMENT.theme.fontSize,
      fontWeight: 400,
      heightMultiplier:
        CANVAS_PARITY_ENVIRONMENT.theme.lineHeight /
        CANVAS_PARITY_ENVIRONMENT.theme.fontSize,
      halfLeading: true,
      color: Object.freeze({
        red: 17 / 255,
        green: 24 / 255,
        blue: 39 / 255,
        alpha: 1,
      }),
    });

    const measure = (
      text: string,
      options: { readonly leadingHardBreak?: boolean } = {},
    ) => {
      editor.update(
        () => {
          const paragraph = $createParagraphNode();
          if (options.leadingHardBreak === true) {
            paragraph.append($createLineBreakNode());
          }
          paragraph.append($createTextNode(text));
          $getRoot().clear().append(paragraph);
        },
        { discrete: true },
      );
      const lease = layoutEditorStateWithGraphicsForTest(editor, {
        width: 640,
        graphicsProvider,
        textStyle,
      });
      try {
        const block = lease.layout.blocks[0]!;
        return Object.freeze({
          unresolved: Object.freeze([...block.paragraph!.unresolvedCodepoints]),
          native: Object.freeze(
            block.lines.map((line) =>
              Object.freeze({
                // Horizontal extent legitimately follows the text content;
                // the stable line-metric contract owns the vertical box.
                y: line.nativeRect.y,
                height: line.nativeRect.height,
                ascent: line.nativeAscent,
                descent: line.nativeDescent,
                baseline: line.nativeBaseline,
              }),
            ),
          ),
          flow: Object.freeze(
            block.lines.map((line) =>
              Object.freeze({
                y: line.y,
                height: line.height,
              }),
            ),
          ),
        });
      } finally {
        lease.dispose();
      }
    };

    const latin = measure("English 123 test");
    const mixed = measure("English 中文 test");
    const cjk = measure("中文测试 123");

    expect(latin.unresolved).toEqual([]);
    expect(mixed.unresolved).toEqual([]);
    expect(cjk.unresolved).toEqual([]);
    expect(mixed).toEqual(latin);
    expect(cjk).toEqual(latin);
    expect(latin.flow).toEqual([
      Object.freeze({
        y: 0,
        height: CANVAS_PARITY_ENVIRONMENT.theme.lineHeight,
      }),
    ]);

    const leadingLatin = measure("English test", {
      leadingHardBreak: true,
    });
    const leadingMixed = measure("English 中文 test", {
      leadingHardBreak: true,
    });
    const leadingCjk = measure("中文测试", { leadingHardBreak: true });
    expect(leadingMixed).toEqual(leadingLatin);
    expect(leadingCjk).toEqual(leadingLatin);
    expect(leadingLatin.flow).toEqual([
      Object.freeze({
        y: 0,
        height: CANVAS_PARITY_ENVIRONMENT.theme.lineHeight,
      }),
      Object.freeze({
        y: CANVAS_PARITY_ENVIRONMENT.theme.lineHeight,
        height: CANVAS_PARITY_ENVIRONMENT.theme.lineHeight,
      }),
    ]);
  });

  it("keeps DOM line boxes script-independent under the same CSS line-height", async () => {
    assertCanvasParityBrowserEnvironmentForTest(window);

    const [robotoFace, notoFace] = await Promise.all([
      new FontFace(
        CANVAS_PARITY_ENVIRONMENT.font.family,
        `url(${JSON.stringify(robotoFontUrl)})`,
      ).load(),
      new FontFace(
        CANVAS_PARITY_MIXED_SCRIPT_FONT.family,
        `url(${JSON.stringify(notoSansScFontUrl)})`,
      ).load(),
    ]);
    document.fonts.add(robotoFace);
    document.fonts.add(notoFace);
    cleanups.push(() => {
      document.fonts.delete(robotoFace);
      document.fonts.delete(notoFace);
    });

    const fixture = await createCanvasParityBrowserFixtureForTest({
      ownerDocument: document,
      kind: "dom",
    });
    cleanups.push(() => fixture.dispose());
    fixture.stage.style.fontFamily = JSON.stringify(
      [
        CANVAS_PARITY_ENVIRONMENT.font.family,
        CANVAS_PARITY_MIXED_SCRIPT_FONT.family,
      ].join(", "),
    );

    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const surface = attachDomSurface(editor, {
      mode: "dom",
      root: fixture.host,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const measureDomHeight = (text: string) => {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode(text)));
        },
        { discrete: true },
      );
      const paragraph = fixture.host.querySelector("p");
      expect(paragraph).not.toBeNull();
      return paragraph!.getBoundingClientRect().height;
    };

    expect(measureDomHeight("English 123 test")).toBe(
      CANVAS_PARITY_ENVIRONMENT.theme.lineHeight,
    );
    expect(measureDomHeight("English 中文 test")).toBe(
      CANVAS_PARITY_ENVIRONMENT.theme.lineHeight,
    );
  });
});
