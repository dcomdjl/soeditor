import latin from "@fontsource/roboto/files/roboto-latin-400-normal.woff2?url";
import chinese from "@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2?url";
import wasm from "canvaskit-wasm/bin/canvaskit.wasm?url";
import { createCanvasKitGraphicsProvider } from "@soeditor/canvaskit";
import { attachCanvasSurface } from "@soeditor/surface-canvas";
import type { LexicalEditor } from "lexical";

async function font(
  family: string,
  url: string,
  signal: AbortSignal,
  weight = 400,
  slant: "upright" | "italic" = "upright",
) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`${family} HTTP ${response.status}`);
  return {
    id: [family, weight, slant].join("-"),
    family,
    bytes: await response.arrayBuffer(),
    style: { weight, width: "normal", slant } as const,
  };
}

export async function prepareCanvas(signal: AbortSignal, rich = false) {
  const extra = rich ? (await import("./rich-fonts.js")).richFonts : [];
  const fonts = await Promise.all([
    font("Roboto", latin, signal),
    font("Noto Sans SC", chinese, signal),
    ...extra.map(([family, url, weight, slant]) =>
      font(family, url, signal, weight, slant),
    ),
  ]);
  signal.throwIfAborted();
  const graphicsProvider = await createCanvasKitGraphicsProvider({
    locateFile: (file) => (file.endsWith(".wasm") ? wasm : file),
    fonts,
  });
  return {
    mount(editor: LexicalEditor, container: HTMLElement, onError: () => void) {
      return attachCanvasSurface(editor, {
        mode: "canvas",
        container,
        options: {
          graphicsProvider,
          onError,
          padding: 0,
          blockGap: 16,
          textStyle: {
            fontFamilies: [...new Set(fonts.map((face) => face.family))],
            fontSize: 17,
            fontWeight: 400,
            heightMultiplier: 1.8,
            color: { red: 0.125, green: 0.17, blue: 0.255, alpha: 1 },
          },
        },
      });
    },
    dispose: () => graphicsProvider.dispose(),
  };
}
