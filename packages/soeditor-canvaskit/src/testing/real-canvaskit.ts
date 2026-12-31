/// <reference types="node" />

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import type { FontAssetInput } from "@soeditor/render-kernel";

export const TEST_FONT_FAMILY = "Soeditor Roboto Fixture";
export const TEST_FONT_ID = "fontsource-roboto-latin-400";

const FONT_ASSET = "@fontsource/roboto/files/roboto-latin-400-normal.woff";
const FONT_SHA256 =
  "6cff12116b83321230347db75d0721e70c27c6ec69eccca93ca4b1556eaaf67f";

export const TEST_CJK_FONT_FAMILY = "Soeditor Noto Sans SC Fixture";

const MIXED_FONT_ASSETS = Object.freeze([
  Object.freeze({
    id: "roboto-latin-400-normal",
    family: TEST_FONT_FAMILY,
    asset: "@fontsource/roboto/files/roboto-latin-400-normal.woff",
    sha256: FONT_SHA256,
    style: Object.freeze({
      weight: 400,
      width: "normal" as const,
      slant: "upright" as const,
    }),
  }),
  Object.freeze({
    id: "roboto-latin-400-italic",
    family: TEST_FONT_FAMILY,
    asset: "@fontsource/roboto/files/roboto-latin-400-italic.woff2",
    sha256: "5d0e978b6560631da2504e1612e91ee1ff959c04adae245eb320ac90cad2ba2f",
    style: Object.freeze({
      weight: 400,
      width: "normal" as const,
      slant: "italic" as const,
    }),
  }),
  Object.freeze({
    id: "roboto-latin-700-normal",
    family: TEST_FONT_FAMILY,
    asset: "@fontsource/roboto/files/roboto-latin-700-normal.woff2",
    sha256: "b9d66d1708156f765ada51939bc24ed259dafa69eb631b36e443680fe9e15879",
    style: Object.freeze({
      weight: 700,
      width: "normal" as const,
      slant: "upright" as const,
    }),
  }),
  Object.freeze({
    id: "roboto-latin-700-italic",
    family: TEST_FONT_FAMILY,
    asset: "@fontsource/roboto/files/roboto-latin-700-italic.woff2",
    sha256: "cc04783263e416f8ee2a218fde6ffd532d6b81636d3187d30e39e4ad05736d5e",
    style: Object.freeze({
      weight: 700,
      width: "normal" as const,
      slant: "italic" as const,
    }),
  }),
  Object.freeze({
    id: "noto-sans-sc-chinese-simplified-400-normal",
    family: TEST_CJK_FONT_FAMILY,
    asset:
      "@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2",
    sha256: "95e3633b6a98f764ba3adfb54504a0cd4799328c009adf9081d6c1850f9c4c78",
    style: Object.freeze({
      weight: 400,
      width: "normal" as const,
      slant: "upright" as const,
    }),
  }),
  Object.freeze({
    id: "noto-sans-sc-chinese-simplified-700-normal",
    family: TEST_CJK_FONT_FAMILY,
    asset:
      "@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-700-normal.woff2",
    sha256: "e1df51edc00bce27b58044e829fb8ec6accc8a5daece475413de90d52818845c",
    style: Object.freeze({
      weight: 700,
      width: "normal" as const,
      slant: "upright" as const,
    }),
  }),
]);

export function resolveCanvasKitWasmPath(): string {
  return fileURLToPath(
    import.meta.resolve("canvaskit-wasm/bin/canvaskit.wasm"),
  );
}

export async function loadDeterministicTestFont(): Promise<Uint8Array> {
  return loadVerifiedFont(FONT_ASSET, FONT_SHA256);
}

export async function loadDeterministicMixedTextFonts(): Promise<
  readonly FontAssetInput[]
> {
  return Object.freeze(
    await Promise.all(
      MIXED_FONT_ASSETS.map(async (font) =>
        Object.freeze({
          id: font.id,
          family: font.family,
          bytes: await loadVerifiedFont(font.asset, font.sha256),
          style: font.style,
        }),
      ),
    ),
  );
}

async function loadVerifiedFont(
  asset: string,
  expectedSha256: string,
): Promise<Uint8Array> {
  const bytes = new Uint8Array(
    await readFile(fileURLToPath(import.meta.resolve(asset))),
  );
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expectedSha256) {
    throw new Error(
      `Unexpected ${asset} bytes: expected sha256 ${expectedSha256}, received ${actual}`,
    );
  }
  return bytes;
}

export function createSoftwareSurfaceCanvas(): {
  readonly canvas: HTMLCanvasElement;
  readonly flushedImages: ImageData[];
  restoreImageData(): void;
} {
  const previousImageData = Object.getOwnPropertyDescriptor(
    globalThis,
    "ImageData",
  );
  if (typeof globalThis.ImageData === "undefined") {
    Object.defineProperty(globalThis, "ImageData", {
      configurable: true,
      value: TestImageData,
    });
  }
  const canvas = document.createElement("canvas");
  const flushedImages: ImageData[] = [];
  Object.defineProperty(canvas, "getContext", {
    configurable: true,
    value: (kind: string) =>
      kind === "2d"
        ? {
            putImageData(image: ImageData) {
              flushedImages.push(image);
            },
          }
        : null,
  });
  return {
    canvas,
    flushedImages,
    restoreImageData() {
      if (previousImageData === undefined) {
        Reflect.deleteProperty(globalThis, "ImageData");
      } else {
        Object.defineProperty(globalThis, "ImageData", previousImageData);
      }
    },
  };
}

class TestImageData {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly colorSpace = "srgb";

  constructor(data: Uint8ClampedArray, width: number, height: number) {
    this.data = data;
    this.width = width;
    this.height = height;
  }
}
