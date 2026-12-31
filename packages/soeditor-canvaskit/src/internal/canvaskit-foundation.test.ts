import type { CanvasKit } from "canvaskit-wasm";
import { describe, expect, it } from "vitest";

import {
  FontRegistrationError,
  ParagraphLayoutError,
} from "@soeditor/render-kernel";
import { createFontRegistry } from "./font-registry.js";
import { CanvasKitRasterSurface } from "./raster-surface.js";

describe("CanvasKit graphics foundation", () => {
  it("releases the native font domain on failed registration and dispose", () => {
    const fake = createFakeCanvasKit();
    expect(() =>
      createFontRegistry(fake.module, [
        { id: "broken", family: "Broken", bytes: new Uint8Array([0]) },
      ]),
    ).toThrow(FontRegistrationError);
    expect(fake.deletedProviders).toBe(1);
    expect(fake.deletedCollections).toBe(1);

    const registry = createFontRegistry(fake.module, [
      { id: "body-regular", family: "Body", bytes: new Uint8Array([1, 2, 3]) },
    ]);
    expect(registry.revision).toBe(1);
    registry.dispose();
    expect(registry.disposed).toBe(true);
    expect(fake.deletedProviders).toBe(2);
    expect(fake.deletedCollections).toBe(2);
  });

  it("rolls back the provider when font collection construction fails", () => {
    const fake = createFakeCanvasKit();
    const fonts = [
      { id: "body", family: "Body", bytes: new Uint8Array([1]) },
    ] as const;
    fake.failCollectionCreation = true;

    expect(() => createFontRegistry(fake.module, fonts)).toThrow(
      "CanvasKit font domain initialization failed",
    );
    expect(fake.deletedProviders).toBe(1);

    fake.failCollectionCreation = false;
    const registry = createFontRegistry(fake.module, fonts);
    registry.dispose();
  });

  it("registers font bytes that share a pooled backing store", () => {
    const fake = createFakeCanvasKit();
    // Node Buffers and pooled views expose a larger ArrayBuffer through
    // `buffer`; registration must decode only the exact view or the backend
    // reads unrelated leading/trailing bytes.
    const pool = Buffer.alloc(8, 0);
    pool.set([1, 2, 3], 2);
    const registry = createFontRegistry(fake.module, [
      { id: "pooled", family: "Pooled", bytes: pool.subarray(2, 5) },
    ]);
    registry.dispose();
  });

  it("continues releasing the font domain after paragraph cleanup fails", () => {
    const fake = createFakeCanvasKit();
    const registry = createFontRegistry(fake.module, [
      { id: "body", family: "Body", bytes: new Uint8Array([1]) },
    ]);
    const paragraphCleanupFailure = new Error("paragraph delete failed");
    fake.nextParagraph = { deleteFailure: paragraphCleanupFailure };
    const artifact = registry.createParagraph({
      id: "cleanup-fixture",
      text: "x",
      width: 20,
      baseStyle: { fontFamilies: ["Body"], fontSize: 16 },
    });

    expect(() => registry.dispose()).toThrow(
      "CanvasKit font registry resources could not be fully disposed",
    );
    expect(artifact.disposed).toBe(true);
    expect(fake.deletedProviders).toBe(1);
    expect(fake.deletedCollections).toBe(1);
  });

  it("releases a built paragraph when builder cleanup fails", async () => {
    const fake = createFakeCanvasKit();
    const registry = createFontRegistry(fake.module, [
      {
        id: "body",
        family: "Body",
        bytes: new Uint8Array([1]),
      },
    ]);
    const builderCleanupFailure = new Error("paragraph builder delete failed");
    fake.nextBuilderDeleteFailure = builderCleanupFailure;

    let thrown: unknown;
    try {
      registry.createParagraph({
        id: "builder-cleanup-fixture",
        text: "x",
        width: 20,
        baseStyle: { fontFamilies: ["Body"], fontSize: 16 },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ParagraphLayoutError);
    expect((thrown as Error).cause).toBe(builderCleanupFailure);
    expect(fake.deletedParagraphs).toBe(1);

    registry.dispose();
  });

  it("aggregates builder and built-paragraph cleanup failures", async () => {
    const fake = createFakeCanvasKit();
    const registry = createFontRegistry(fake.module, [
      {
        id: "body",
        family: "Body",
        bytes: new Uint8Array([1]),
      },
    ]);
    const builderCleanupFailure = new Error("paragraph builder delete failed");
    const paragraphCleanupFailure = new Error("built paragraph delete failed");
    fake.nextBuilderDeleteFailure = builderCleanupFailure;
    fake.nextParagraph = { deleteFailure: paragraphCleanupFailure };

    let thrown: unknown;
    try {
      registry.createParagraph({
        id: "builder-cleanup-aggregation-fixture",
        text: "x",
        width: 20,
        baseStyle: { fontFamilies: ["Body"], fontSize: 16 },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ParagraphLayoutError);
    expect((thrown as Error).cause).toBeInstanceOf(AggregateError);
    expect(((thrown as Error).cause as AggregateError).errors).toEqual([
      builderCleanupFailure,
      paragraphCleanupFailure,
    ]);
    expect(fake.deletedParagraphs).toBe(1);

    registry.dispose();
  });

  it("validates CanvasKit UTF-16 line metrics and editing geometry", async () => {
    const fake = createFakeCanvasKit();
    const registry = createFontRegistry(fake.module, [
      {
        id: "body",
        family: "Body",
        bytes: new Uint8Array([1]),
      },
    ]);

    fake.nextParagraph = {
      lineMetrics: [
        { ...lineMetrics(0, 2, 0, 10), height: 12 },
        lineMetrics(2, 4, 1, 20),
      ],
      hit: {
        pos: 3,
        affinity: fake.module.Affinity.Upstream,
      },
      rangeRects: [
        {
          rect: new Float32Array([2, 3, 12, 15]),
          dir: fake.module.TextDirection.RTL,
        },
      ],
    };
    const artifact = registry.createParagraph({
      id: "mixed",
      text: "A中😀",
      width: 120,
      baseStyle: {
        fontFamilies: ["Body"],
        fontSize: 16,
      },
    });

    expect(
      artifact.lines.map((line) => [line.startOffset, line.endOffset]),
    ).toEqual([
      [0, 2],
      [2, 4],
    ]);
    expect(artifact.lines[1]).toMatchObject({
      paragraphId: "mixed",
      fontRevision: 1,
      y: 12,
      baseline: 20,
      ascent: 8,
      descent: 2,
    });
    expect(artifact.lines[0]?.height).toBe(10);
    expect(artifact.hitTest(8, 20)).toEqual({
      offset: 2,
      affinity: "upstream",
    });
    expect(artifact.rangeRects({ start: 1, end: 4 })).toEqual([
      {
        x: 2,
        y: 3,
        width: 10,
        height: 12,
        direction: "rtl",
      },
    ]);

    artifact.dispose();
    expect(artifact.disposed).toBe(true);
    expect(fake.deletedParagraphs).toBe(1);
  });

  it("derives affinity-aware visual caret adjacency across shaped runs and lines", async () => {
    const fake = createFakeCanvasKit();
    const registry = createFontRegistry(fake.module, [
      {
        id: "body",
        family: "Body",
        bytes: new Uint8Array([1]),
      },
    ]);

    fake.nextParagraph = {
      lineMetrics: [lineMetrics(0, 2, 0, 10), lineMetrics(2, 4, 1, 20)],
      rangeRectsForRange(start, end) {
        const line = start < 2 ? 0 : 1;
        const localStart = start - line * 2;
        const localEnd = end - line * 2;
        return [
          {
            rect: new Float32Array([
              localStart * 25,
              line * 10,
              localEnd * 25,
              line * 10 + 10,
            ]),
            dir: fake.module.TextDirection.LTR,
          },
        ];
      },
    };
    const artifact = registry.createParagraph({
      id: "wrapped",
      text: "abcd",
      width: 50,
      baseStyle: {
        fontFamilies: ["Body"],
        fontSize: 16,
      },
    });

    expect(artifact.visualCaretNeighbor(0, "downstream", "left")).toBeNull();
    expect(artifact.visualCaretNeighbor(0, "downstream", "right")).toEqual({
      offset: 1,
      affinity: "upstream",
    });
    expect(artifact.visualCaretNeighbor(2, "upstream", "right")).toEqual({
      offset: 2,
      affinity: "downstream",
    });
    expect(artifact.visualCaretNeighbor(2, "downstream", "left")).toEqual({
      offset: 2,
      affinity: "upstream",
    });
    expect(artifact.visualCaretNeighbor(4, "upstream", "right")).toBeNull();

    artifact.dispose();
    fake.nextParagraph = {
      lineMetrics: [lineMetrics(0, 2, 0, 10)],
      rangeRectsForRange(start) {
        return start === 0
          ? [
              {
                rect: new Float32Array([0, 0, 10, 10]),
                dir: fake.module.TextDirection.LTR,
              },
            ]
          : [
              {
                rect: new Float32Array([20, 0, 30, 10]),
                dir: fake.module.TextDirection.RTL,
              },
            ];
      },
    };
    const bidi = registry.createParagraph({
      id: "bidi",
      text: "ab",
      width: 50,
      baseStyle: {
        fontFamilies: ["Body"],
        fontSize: 16,
      },
    });
    expect(bidi.visualCaretNeighbor(1, "upstream", "right")).toEqual({
      offset: 2,
      affinity: "upstream",
    });
    expect(bidi.visualCaretNeighbor(1, "downstream", "left")).toEqual({
      offset: 2,
      affinity: "upstream",
    });
    expect(bidi.visualCaretNeighbor(1, "downstream", "right")).toBeNull();
    bidi.dispose();

    fake.nextParagraph = {
      // Models a maxLines/ellipsis paragraph: CanvasKit lays out only the
      // visible prefix and returns no range geometry for the hidden suffix.
      lineMetrics: [lineMetrics(0, 2, 0, 10)],
      rangeRectsForRange(start, end) {
        return start < 2
          ? [
              {
                rect: new Float32Array([start * 10, 0, end * 10, 10]),
                dir: fake.module.TextDirection.LTR,
              },
            ]
          : [];
      },
    };
    const truncated = registry.createParagraph({
      id: "truncated",
      text: "abcdef",
      width: 20,
      baseStyle: {
        fontFamilies: ["Body"],
        fontSize: 16,
      },
      paragraphStyle: {
        maxLines: 1,
        ellipsis: "…",
      },
    });
    expect(truncated.visualCaretNeighbor(6, "upstream", "left")).toEqual({
      offset: 1,
      affinity: "upstream",
    });
    expect(truncated.visualCaretNeighbor(6, "upstream", "right")).toBeNull();
    truncated.dispose();
  });

  it("rejects incomplete graphics colors before crossing the native boundary", async () => {
    const fake = createFakeCanvasKit();
    const registry = createFontRegistry(fake.module, [
      {
        id: "body",
        family: "Body",
        bytes: new Uint8Array([1]),
      },
    ]);

    expect(() =>
      registry.createParagraph({
        id: "invalid-color",
        text: "x",
        width: 50,
        baseStyle: {
          fontFamilies: ["Body"],
          fontSize: 16,
          color: { red: 0, green: 0, blue: 0 } as never,
        },
      }),
    ).toThrow(/alpha/i);

    const surface = new CanvasKitRasterSurface(
      fake.module,
      { width: 0, height: 0 } as OffscreenCanvas,
      10,
      10,
    );
    expect(() => surface.clear({ red: 0, green: 0, blue: 0 } as never)).toThrow(
      /alpha/i,
    );
    surface.dispose();
  });

  it("makes a failed software-surface resize a disposed terminal state", async () => {
    const fake = createFakeCanvasKit();
    const canvas = { width: 0, height: 0 } as OffscreenCanvas;
    const surface = new CanvasKitRasterSurface(fake.module, canvas, 10, 20);

    fake.failSurfaceCreation = true;
    expect(() => surface.resize(30, 40)).toThrow(
      "CanvasKit failed to create a 30x40 software surface",
    );
    expect(surface.disposed).toBe(true);
    expect(() => surface.flush()).toThrow();
  });

  it("makes a throwing software-surface retirement a disposed terminal state", async () => {
    const fake = createFakeCanvasKit();
    const canvas = { width: 0, height: 0 } as OffscreenCanvas;
    const surface = new CanvasKitRasterSurface(fake.module, canvas, 10, 20);

    fake.failSurfaceDisposal = true;
    expect(() => surface.resize(30, 40)).toThrow(
      "injected software surface disposal failure",
    );
    expect(surface.disposed).toBe(true);
    expect(() => surface.flush()).toThrow();
  });

  it("keeps placeholder source identity aligned with U+FFFC geometry", async () => {
    const fake = createFakeCanvasKit();
    const registry = createFontRegistry(fake.module, [
      {
        id: "body",
        family: "Body",
        bytes: new Uint8Array([1]),
      },
    ]);

    fake.nextParagraph = {
      lineMetrics: [lineMetrics(0, 3, 0, 10)],
      placeholderRects: [
        {
          rect: new Float32Array([10, 2, 30, 18]),
          dir: fake.module.TextDirection.LTR,
        },
      ],
    };
    const artifact = registry.createParagraph({
      id: "atom",
      text: "A\uFFFC中",
      width: 100,
      baseStyle: {
        fontFamilies: ["Body"],
        fontSize: 16,
      },
      placeholders: [
        {
          id: "image-1",
          offset: 1,
          width: 20,
          height: 16,
        },
      ],
    });

    expect(fake.lastBuiltText).toBe("A\uFFFC中");
    expect(artifact.placeholderRects()).toEqual([
      {
        id: "image-1",
        offset: 1,
        x: 10,
        y: 2,
        width: 20,
        height: 16,
        direction: "ltr",
      },
    ]);

    registry.dispose();
    expect(artifact.disposed).toBe(true);
  });
});

interface FakeParagraphOptions {
  readonly lineMetrics?: readonly ReturnType<typeof lineMetrics>[];
  readonly hit?: {
    readonly pos: number;
    readonly affinity: FakeEnum;
  };
  readonly rangeRects?: readonly FakeDirectedRect[];
  readonly rangeRectsForRange?: (
    start: number,
    end: number,
  ) => readonly FakeDirectedRect[];
  readonly placeholderRects?: readonly FakeDirectedRect[];
  readonly unresolvedCodepoints?: readonly number[];
  readonly deleteFailure?: Error;
}

interface FakeDirectedRect {
  readonly rect: Float32Array;
  readonly dir: FakeEnum;
}

interface FakeEnum {
  readonly value: number;
}

function createFakeCanvasKit() {
  let deletedProviders = 0;
  let deletedCollections = 0;
  let deletedParagraphs = 0;
  let nextParagraph: FakeParagraphOptions = {};
  let lastBuiltText = "";
  let failSurfaceCreation = false;
  let failSurfaceDisposal = false;
  let failCollectionCreation = false;
  let nextBuilderDeleteFailure: Error | undefined;

  const enumValue = (value: number): FakeEnum => Object.freeze({ value });
  const enums = {
    Affinity: {
      Upstream: enumValue(0),
      Downstream: enumValue(1),
    },
    TextDirection: {
      RTL: enumValue(0),
      LTR: enumValue(1),
    },
    TextAlign: enumObject([
      "Left",
      "Right",
      "Center",
      "Justify",
      "Start",
      "End",
    ]),
    TextBaseline: enumObject(["Alphabetic", "Ideographic"]),
    PlaceholderAlignment: enumObject([
      "Baseline",
      "AboveBaseline",
      "BelowBaseline",
      "Top",
      "Bottom",
      "Middle",
    ]),
    RectHeightStyle: enumObject([
      "Tight",
      "Max",
      "IncludeLineSpacingMiddle",
      "IncludeLineSpacingTop",
      "IncludeLineSpacingBottom",
      "Strut",
    ]),
    RectWidthStyle: enumObject(["Tight", "Max"]),
    DecorationStyle: enumObject([
      "Solid",
      "Double",
      "Dotted",
      "Dashed",
      "Wavy",
    ]),
    FontSlant: enumObject(["Upright", "Italic", "Oblique"]),
    FontWeight: enumObject([
      "Invisible",
      "Thin",
      "ExtraLight",
      "Light",
      "Normal",
      "Medium",
      "SemiBold",
      "Bold",
      "ExtraBold",
      "Black",
      "ExtraBlack",
    ]),
    FontWidth: enumObject([
      "UltraCondensed",
      "ExtraCondensed",
      "Condensed",
      "SemiCondensed",
      "Normal",
      "SemiExpanded",
      "Expanded",
      "ExtraExpanded",
      "UltraExpanded",
    ]),
  };

  class FakeEmbind {
    #deleted = false;

    delete(): void {
      this.#deleted = true;
    }

    deleteLater(): void {
      this.delete();
    }

    isAliasOf(other: unknown): boolean {
      return other === this;
    }

    isDeleted(): boolean {
      return this.#deleted;
    }
  }

  class FakeProvider extends FakeEmbind {
    readonly #families = new Set<string>();

    countFamilies(): number {
      return this.#families.size;
    }

    registerFont(_bytes: ArrayBuffer | Uint8Array, family: string): void {
      this.#families.add(family);
    }

    matchFamilyStyle(family: string): FakeEmbind | null {
      return this.#families.has(family) ? new FakeEmbind() : null;
    }

    override delete(): void {
      if (!this.isDeleted()) {
        deletedProviders += 1;
      }
      super.delete();
    }
  }

  class FakeCollection extends FakeEmbind {
    setDefaultFontManager(_provider: FakeProvider | null): void {}
    enableFontFallback(): void {}

    override delete(): void {
      if (!this.isDeleted()) {
        deletedCollections += 1;
      }
      super.delete();
    }
  }

  class FakeParagraph extends FakeEmbind {
    readonly #options: FakeParagraphOptions;

    constructor(options: FakeParagraphOptions) {
      super();
      this.#options = options;
    }

    layout(_width: number): void {}
    unresolvedCodepoints(): number[] {
      return [...(this.#options.unresolvedCodepoints ?? [])];
    }
    getLineMetrics() {
      return [...(this.#options.lineMetrics ?? [])];
    }
    getRectsForPlaceholders() {
      return [...(this.#options.placeholderRects ?? [])];
    }
    getRectsForRange(start: number, end: number) {
      return [
        ...(this.#options.rangeRectsForRange?.(start, end) ??
          this.#options.rangeRects ??
          []),
      ];
    }
    getGlyphPositionAtCoordinate() {
      return (
        this.#options.hit ?? {
          pos: 0,
          affinity: enums.Affinity.Downstream,
        }
      );
    }
    getMaxWidth(): number {
      return 120;
    }
    getHeight(): number {
      return (this.#options.lineMetrics?.length ?? 0) * 10;
    }

    override delete(): void {
      if (!this.isDeleted()) {
        deletedParagraphs += 1;
      }
      super.delete();
      if (this.#options.deleteFailure !== undefined) {
        throw this.#options.deleteFailure;
      }
    }
  }

  class FakeBuilder extends FakeEmbind {
    #text = "";

    pushStyle(_style: unknown): void {}
    pop(): void {}
    addText(text: string): void {
      this.#text += text;
    }
    addPlaceholder(): void {
      this.#text += "\uFFFC";
    }
    build(): FakeParagraph {
      lastBuiltText = this.#text;
      return new FakeParagraph(nextParagraph);
    }

    override delete(): void {
      super.delete();
      const failure = nextBuilderDeleteFailure;
      nextBuilderDeleteFailure = undefined;
      if (failure !== undefined) {
        throw failure;
      }
    }
  }

  class FakeValueStyle {
    constructor(input: object) {
      Object.assign(this, input);
    }
  }

  const module = {
    ...enums,
    ParagraphStyle: FakeValueStyle,
    TextStyle: FakeValueStyle,
    Color4f: (red: number, green: number, blue: number, alpha: number) =>
      new Float32Array([red, green, blue, alpha]),
    NoDecoration: 0,
    UnderlineDecoration: 1,
    OverlineDecoration: 2,
    LineThroughDecoration: 4,
    ParagraphBuilder: {
      MakeFromFontCollection: () => new FakeBuilder(),
    },
    TypefaceFontProvider: {
      Make: () => new FakeProvider(),
    },
    FontCollection: {
      Make: () => {
        if (failCollectionCreation) {
          throw new Error("injected font collection construction failure");
        }
        return new FakeCollection();
      },
    },
    Typeface: {
      MakeTypefaceFromData: (bytes: ArrayBuffer) =>
        new Uint8Array(bytes)[0] === 0 ? null : new FakeEmbind(),
    },
    MakeSWCanvasSurface: () =>
      failSurfaceCreation
        ? null
        : {
            dispose: () => {
              if (failSurfaceDisposal) {
                failSurfaceDisposal = false;
                throw new Error("injected software surface disposal failure");
              }
            },
            flush: () => {},
            getCanvas: () => ({
              drawParagraph: () => {},
            }),
          },
  } as unknown as CanvasKit;

  return {
    module,
    get deletedProviders() {
      return deletedProviders;
    },
    get deletedCollections() {
      return deletedCollections;
    },
    get deletedParagraphs() {
      return deletedParagraphs;
    },
    get nextParagraph() {
      return nextParagraph;
    },
    set nextParagraph(value: FakeParagraphOptions) {
      nextParagraph = value;
    },
    get lastBuiltText() {
      return lastBuiltText;
    },
    set failSurfaceCreation(value: boolean) {
      failSurfaceCreation = value;
    },
    set failSurfaceDisposal(value: boolean) {
      failSurfaceDisposal = value;
    },
    set failCollectionCreation(value: boolean) {
      failCollectionCreation = value;
    },
    set nextBuilderDeleteFailure(value: Error | undefined) {
      nextBuilderDeleteFailure = value;
    },
  };
}

function enumObject(names: readonly string[]): Record<string, FakeEnum> {
  return Object.fromEntries(
    names.map((name, index) => [name, Object.freeze({ value: index })]),
  );
}

function lineMetrics(
  startIndex: number,
  endIndex: number,
  lineNumber: number,
  baseline: number,
) {
  return {
    startIndex,
    endIndex,
    endExcludingWhitespaces: endIndex,
    endIncludingNewline: endIndex,
    isHardBreak: false,
    ascent: 8,
    descent: 2,
    height: 10,
    width: 50,
    left: 0,
    baseline,
    lineNumber,
  };
}
