import { describe, expect, it, vi } from "vitest";
import type {
  CanvasGraphicsProvider,
  FontAssetInput,
  ParagraphArtifact,
  ParagraphInput,
  RasterCanvas,
  RasterSurface,
} from "@soeditor/render-kernel";
import { createOnDemandFontLoader } from "./on-demand-font-loader.js";

class MockAppendProvider implements CanvasGraphicsProvider {
  fontRevision = 1;
  disposed = false;
  readonly appendedBatches: readonly (readonly FontAssetInput[])[] = [];
  readonly #batches: (readonly FontAssetInput[])[] = [];

  appendFonts(fonts: readonly FontAssetInput[]): number {
    this.#batches.push(fonts);
    (this.appendedBatches as (readonly FontAssetInput[])[]).push(fonts);
    this.fontRevision += 1;
    return this.fontRevision;
  }

  createParagraph(_input: ParagraphInput): ParagraphArtifact {
    throw new Error("not used");
  }

  createRasterSurface(
    _canvas: RasterCanvas,
    _width: number,
    _height: number,
  ): RasterSurface {
    throw new Error("not used");
  }

  dispose(): void {
    this.disposed = true;
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}

describe("createOnDemandFontLoader", () => {
  it("loads only chunks matching missing paragraph code points and returns targeted invalidated keys", async () => {
    const provider = new MockAppendProvider();
    const loadRare = vi.fn(async () => new Uint8Array([1, 2, 3]));
    const loadEmoji = vi.fn(async () => new Uint8Array([4, 5, 6]));

    const loader = createOnDemandFontLoader({
      provider,
      initiallyLoadedIds: new Set(["cjk-common"]),
      chunks: [
        {
          id: "cjk-common",
          family: "NotoSansSC",
          unicodeRanges: [[0x4e00, 0x4fff]],
          loadBytes: vi.fn(async () => new Uint8Array([9])),
        },
        {
          id: "cjk-rare",
          family: "NotoSansSC",
          unicodeRanges: [[0x9000, 0x9fff]],
          loadBytes: loadRare,
        },
        {
          id: "emoji-chunk",
          family: "NotoColorEmoji",
          unicodeRanges: [[0x1f600, 0x1f64f]],
          loadBytes: loadEmoji,
        },
      ],
    });

    const result = await loader.ensureFontsForParagraphs([
      { key: "p-latin", families: ["NotoSansSC"], text: "Hello world" },
      { key: "p-common", families: ["NotoSansSC"], text: "\u4e00\u4e01" },
      { key: "p-rare", families: ["NotoSansSC"], text: "\u9001\u9002" },
    ]);

    expect(loadRare).toHaveBeenCalledTimes(1);
    expect(loadEmoji).not.toHaveBeenCalled();
    expect(result.fontRevision).toBe(2);
    expect(result.loadedChunkIds).toEqual(["cjk-rare"]);
    expect([...result.invalidatedKeys]).toEqual(["p-rare"]);

    // Second call with the same paragraphs is a no-op.
    const second = await loader.ensureFontsForParagraphs([
      { key: "p-rare", families: ["NotoSansSC"], text: "\u9001\u9002" },
    ]);
    expect(loadRare).toHaveBeenCalledTimes(1);
    expect(second.fontRevision).toBe(2);
    expect(second.loadedChunkIds).toEqual([]);
    expect(second.invalidatedKeys.size).toBe(0);
  });

  it("rejects a required subset before fetching when the provider cannot append", async () => {
    const provider = new MockAppendProvider();
    Object.defineProperty(provider, "appendFonts", { value: undefined });
    const loadBytes = vi.fn(async () => new Uint8Array([1]));
    const loader = createOnDemandFontLoader({
      provider,
      chunks: [
        {
          id: "cjk",
          family: "Body",
          unicodeRanges: [[0x4e00, 0x9fff]],
          loadBytes,
        },
      ],
    });
    await expect(
      loader.ensureFontsForParagraphs([
        { key: "p", families: ["Body"], text: "中" },
      ]),
    ).rejects.toThrow("provider.appendFonts");
    expect(loadBytes).not.toHaveBeenCalled();
  });

  it("deduplicates concurrent in-flight chunk downloads", async () => {
    const provider = new MockAppendProvider();
    let resolveBytes!: (bytes: Uint8Array) => void;
    const loadChunk = vi.fn(
      () =>
        new Promise<Uint8Array>((resolve) => {
          resolveBytes = resolve;
        }),
    );

    const loader = createOnDemandFontLoader({
      provider,
      chunks: [
        {
          id: "chunk-1",
          family: "NotoSansSC",
          unicodeRanges: [[0x9000, 0x9fff]],
          loadBytes: loadChunk,
        },
      ],
    });

    const p1 = loader.ensureFontsForParagraphs([
      { key: "p1", families: ["NotoSansSC"], text: "\u9001" },
    ]);
    const p2 = loader.ensureFontsForParagraphs([
      { key: "p2", families: ["NotoSansSC"], text: "\u9002" },
    ]);

    expect(loadChunk).toHaveBeenCalledTimes(1);
    resolveBytes(new Uint8Array([7, 8]));

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(provider.fontRevision).toBe(2);
    expect(r1.loadedChunkIds.length + r2.loadedChunkIds.length).toBe(1);
    expect([...r1.invalidatedKeys]).toEqual(["p1"]);
    expect([...r2.invalidatedKeys]).toEqual(["p2"]);
  });
});
