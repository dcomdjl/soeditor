import type { CanvasKit } from "canvaskit-wasm";
import { describe, expect, it, vi } from "vitest";

import {
  FontRegistrationError,
  GraphicsDisposedError,
} from "@soeditor/render-kernel";
import { createCanvasKitGraphicsProviderFromModule } from "./fixed-provider.js";
import { createFontRegistry } from "./font-registry.js";
import { createCanvasKitGraphicsProvider } from "./provider.js";

describe("CanvasKit graphics provider", () => {
  it("fixes one font revision and leaves raster surfaces usable after dispose", () => {
    const fake = createProviderCanvasKit();
    const provider = createCanvasKitGraphicsProviderFromModule(fake.module, [
      {
        id: "body-regular",
        family: "Body",
        bytes: new Uint8Array([1, 2, 3]),
      },
    ]);

    expect(provider.fontRevision).toBe(1);
    expect(provider.disposed).toBe(false);

    const canvas = { width: 0, height: 0 } as OffscreenCanvas;
    const raster = provider.createRasterSurface(canvas, 16, 24);
    provider.dispose();

    expect(provider.disposed).toBe(true);
    expect(fake.deletedProviders).toBe(1);
    expect(fake.deletedCollections).toBe(1);
    expect(() =>
      provider.createParagraph({
        id: "after-dispose",
        text: "x",
        width: 100,
        baseStyle: { fontFamilies: ["Body"], fontSize: 16 },
      }),
    ).toThrow(GraphicsDisposedError);
    expect(() => provider.createRasterSurface(canvas, 8, 8)).toThrow(
      GraphicsDisposedError,
    );

    // Raster resources belong to the Surface that created them. Provider
    // cleanup releases only its font registry.
    expect(() => raster.flush()).not.toThrow();
    raster.dispose();
  });

  it("releases native font resources when registration fails", () => {
    const fake = createProviderCanvasKit();

    expect(() =>
      createCanvasKitGraphicsProviderFromModule(fake.module, [
        {
          id: "broken",
          family: "Broken",
          bytes: new Uint8Array([0]),
        },
      ]),
    ).toThrow(FontRegistrationError);
    expect(fake.deletedProviders).toBe(1);
    expect(fake.deletedCollections).toBe(1);
  });

  it("rejects an empty font domain before loading CanvasKit", async () => {
    await expect(
      createCanvasKitGraphicsProvider({ fonts: [] }),
    ).rejects.toThrow("requires at least one fixed font asset");
  });

  it("rejects duplicate face descriptors while allowing distinct family faces", () => {
    const fake = createProviderCanvasKit();

    expect(() =>
      createCanvasKitGraphicsProviderFromModule(fake.module, [
        {
          id: "body-regular-a",
          family: "Body",
          bytes: new Uint8Array([1]),
          style: { weight: 400 },
        },
        {
          id: "body-regular-b",
          family: "Body",
          bytes: new Uint8Array([2]),
          style: { weight: 400, width: "normal", slant: "upright" },
        },
      ]),
    ).toThrow(/declare the same face Body\(400, normal, upright\)/);

    const provider = createCanvasKitGraphicsProviderFromModule(fake.module, [
      {
        id: "body-regular",
        family: "Body",
        bytes: new Uint8Array([1]),
        style: { weight: 400 },
      },
      {
        id: "body-bold",
        family: "Body",
        bytes: new Uint8Array([2]),
        style: { weight: 700 },
      },
    ]);
    provider.dispose();
  });

  it("validates every font descriptor before returning the fixed domain", () => {
    const fake = createProviderCanvasKit();

    let thrown: unknown;
    try {
      createCanvasKitGraphicsProviderFromModule(fake.module, [
        {
          id: "body-regular",
          family: "Body",
          bytes: new Uint8Array([1]),
          style: { weight: 400 },
        },
        {
          id: "body-invalid",
          family: "Body",
          bytes: new Uint8Array([2]),
          style: { weight: Number.NaN },
        },
      ]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      name: "FontRegistrationError",
      fontId: "body-invalid",
    });
    expect(fake.deletedProviders).toBe(1);
  });

  it("atomically appends font chunks, increments fontRevision, and rolls back invalid batches", () => {
    const fake = createProviderCanvasKit();
    const provider = createCanvasKitGraphicsProviderFromModule(fake.module, [
      {
        id: "body-latin",
        family: "Body",
        bytes: new Uint8Array([1, 2, 3]),
        style: { weight: 400 },
      },
    ]);

    try {
      expect(provider.fontRevision).toBe(1);
      // Empty append is a no-op
      expect(provider.appendFonts?.([])).toBe(1);
      expect(provider.fontRevision).toBe(1);

      // Appending a subset chunk for an existing family + a new family succeeds
      const rev2 = provider.appendFonts?.([
        {
          id: "body-cjk-chunk-1",
          family: "Body",
          bytes: new Uint8Array([4, 5, 6]),
          style: { weight: 400 },
        },
        {
          id: "mono-regular",
          family: "Mono",
          bytes: new Uint8Array([7, 8, 9]),
        },
      ]);
      expect(rev2).toBe(2);
      expect(provider.fontRevision).toBe(2);

      // Duplicate asset id is rejected without changing fontRevision
      expect(() =>
        provider.appendFonts?.([
          {
            id: "body-cjk-chunk-1",
            family: "Body",
            bytes: new Uint8Array([4, 5, 6]),
          },
        ]),
      ).toThrow(FontRegistrationError);
      expect(provider.fontRevision).toBe(2);

      // Invalid byte chunk rolls back the entire batch atomically
      expect(() =>
        provider.appendFonts?.([
          {
            id: "good-chunk",
            family: "Serif",
            bytes: new Uint8Array([10, 11]),
          },
          {
            id: "bad-chunk",
            family: "Broken",
            bytes: new Uint8Array([0]),
          },
        ]),
      ).toThrow(FontRegistrationError);
      expect(provider.fontRevision).toBe(2);
      // Verify "good-chunk" was not registered during the failed batch
      const rev3 = provider.appendFonts?.([
        {
          id: "good-chunk",
          family: "Serif",
          bytes: new Uint8Array([10, 11]),
        },
      ]);
      expect(rev3).toBe(3);
      expect(provider.fontRevision).toBe(3);
    } finally {
      provider.dispose();
    }
  });

  it("does not publish a partly registered font batch when the native provider throws", () => {
    let rejectLast = true;
    const fake = createProviderCanvasKit({
      onRegister(family) {
        if (family === "Last" && rejectLast)
          throw new Error("failed native registration");
      },
    });
    const registry = createFontRegistry(fake.module, [
      { id: "body", family: "Body", bytes: new Uint8Array([1]) },
    ]);
    const batch = [
      { id: "first", family: "First", bytes: new Uint8Array([2]) },
      { id: "last", family: "Last", bytes: new Uint8Array([3]) },
    ];
    try {
      const previous = registry.fontCollection;
      expect(() => registry.appendFonts(batch)).toThrow(FontRegistrationError);
      expect(registry.fontCollection).toBe(previous);
      expect(registry.revision).toBe(1);
      expect(() => registry.assertFamiliesRegistered(["Body"])).not.toThrow();
      expect(() => registry.assertFamiliesRegistered(["First"])).toThrow();
      expect(fake.deletedProviders).toBe(1);
      expect(fake.deletedCollections).toBe(1);
      rejectLast = false;
      expect(registry.appendFonts(batch)).toBe(2);
      expect(() =>
        registry.assertFamiliesRegistered(["First", "Last"]),
      ).not.toThrow();
    } finally {
      registry.dispose();
    }
    expect(fake.deletedProviders).toBe(3);
    expect(fake.deletedCollections).toBe(3);
  });

  it("prefers WebGL raster surfaces with context-lost recovery and falls back to software", () => {
    let webglCreateCount = 0;
    let webglDisposeCount = 0;
    let allowWebgl = true;
    const fake = createProviderCanvasKit({
      makeWebGLCanvasSurface() {
        if (!allowWebgl) {
          return null;
        }
        webglCreateCount += 1;
        const canvas = {
          clear() {},
          save() {},
          restore() {},
          concat() {},
          clipRect() {},
          drawParagraph() {},
        };
        return {
          getCanvas: () => canvas,
          flush() {},
          dispose() {
            webglDisposeCount += 1;
          },
        };
      },
    });
    const provider = createCanvasKitGraphicsProviderFromModule(fake.module, [
      { id: "body-regular", family: "Body", bytes: new Uint8Array([1]) },
    ]);

    try {
      const listeners = new Map<string, Set<(event: Event) => void>>();
      const webglCanvas = {
        width: 0,
        height: 0,
        getContext: () => ({}),
        addEventListener(type: string, listener: (event: Event) => void) {
          const set = listeners.get(type) ?? new Set();
          set.add(listener);
          listeners.set(type, set);
        },
        removeEventListener(type: string, listener: (event: Event) => void) {
          listeners.get(type)?.delete(listener);
        },
      } as unknown as OffscreenCanvas;

      // Without WebGLRenderingContext in globalThis (e.g. happy-dom/SSR), skips
      // Emscripten WebGL surface creation and uses software safely.
      const headlessSurface = provider.createRasterSurface(webglCanvas, 64, 32);
      expect(headlessSurface.backend).toBe("software");
      expect(webglCreateCount).toBe(0);
      headlessSurface.dispose();

      vi.stubGlobal("WebGLRenderingContext", class WebGLRenderingContext {});

      const gpuSurface = provider.createRasterSurface(webglCanvas, 128, 64);
      expect(gpuSurface.backend).toBe("webgl");
      expect(webglCreateCount).toBe(1);
      expect(listeners.get("webglcontextlost")?.size).toBe(1);

      // Simulate webglcontextlost; next operation recreates surface cleanly
      let prevented = false;
      for (const listener of listeners.get("webglcontextlost") ?? []) {
        listener({
          preventDefault() {
            prevented = true;
          },
        } as unknown as Event);
      }
      expect(prevented).toBe(true);
      gpuSurface.flush();
      expect(webglCreateCount).toBe(2);
      expect(webglDisposeCount).toBe(1);

      gpuSurface.dispose();
      expect(webglDisposeCount).toBe(2);
      expect(listeners.get("webglcontextlost")?.size).toBe(0);

      // When WebGL is unavailable, safely falls back to software
      allowWebgl = false;
      const fallbackSurface = provider.createRasterSurface(webglCanvas, 64, 32);
      expect(fallbackSurface.backend).toBe("software");
      fallbackSurface.dispose();
    } finally {
      vi.unstubAllGlobals();
      provider.dispose();
    }
  });
});

interface FakeEnum {
  readonly value: number;
}

function createProviderCanvasKit(options?: {
  readonly makeWebGLCanvasSurface?: () => unknown;
  readonly onRegister?: (family: string) => void;
}) {
  let deletedProviders = 0;
  let deletedCollections = 0;

  class FakeProvider {
    readonly #families = new Set<string>();
    #deleted = false;

    registerFont(_bytes: ArrayBuffer | Uint8Array, family: string): void {
      options?.onRegister?.(family);
      this.#families.add(family);
    }

    countFamilies(): number {
      return this.#families.size;
    }

    matchFamilyStyle(family: string): { delete(): void } | null {
      return this.#families.has(family) ? { delete() {} } : null;
    }

    delete(): void {
      if (this.#deleted) {
        return;
      }
      this.#deleted = true;
      deletedProviders += 1;
    }
  }

  class FakeCollection {
    #deleted = false;

    setDefaultFontManager(_provider: FakeProvider): void {}

    delete(): void {
      if (this.#deleted) {
        return;
      }
      this.#deleted = true;
      deletedCollections += 1;
    }
  }

  const fakeEnum = (value: number): FakeEnum => Object.freeze({ value });
  const module = {
    ParagraphStyle: class {},
    TextStyle: class {},
    Color4f: () => new Float32Array([0, 0, 0, 0]),
    XYWHRect: (x: number, y: number, width: number, height: number) =>
      new Float32Array([x, y, x + width, y + height]),
    ClipOp: { Intersect: fakeEnum(0) },
    ParagraphBuilder: {
      MakeFromFontCollection() {
        throw new Error(
          "Paragraph construction is outside this lifecycle test",
        );
      },
    },
    TypefaceFontProvider: {
      Make: () => new FakeProvider(),
    },
    FontCollection: {
      Make: () => new FakeCollection(),
    },
    Typeface: {
      MakeTypefaceFromData(bytes: ArrayBuffer) {
        return new Uint8Array(bytes)[0] === 0 ? null : { delete() {} };
      },
    },
    FontSlant: enumObject(["Upright", "Italic", "Oblique"]),
    FontWeight: enumObject([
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
    ...(options?.makeWebGLCanvasSurface === undefined
      ? {}
      : { MakeWebGLCanvasSurface: options.makeWebGLCanvasSurface }),
    MakeSWCanvasSurface() {
      const canvas = {
        clear() {},
        save() {},
        restore() {},
        concat() {},
        clipRect() {},
        drawParagraph() {},
      };
      return {
        getCanvas: () => canvas,
        flush() {},
        dispose() {},
      };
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
  };
}

function enumObject(names: readonly string[]): Record<string, FakeEnum> {
  return Object.fromEntries(
    names.map((name, index) => [name, Object.freeze({ value: index })]),
  );
}
