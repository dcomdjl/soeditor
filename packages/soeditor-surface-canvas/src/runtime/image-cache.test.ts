import { describe, expect, it, vi } from "vitest";

import {
  createBrowserCanvasImageLoader,
  createCanvasImageCache,
  type CanvasImageLoadRequest,
  type ResolvedCanvasImage,
} from "./image-cache.js";

describe("canvas image cache", () => {
  it("deduplicates a host load and publishes only validated decoded sources", async () => {
    let resolveLoad!: (value: ResolvedCanvasImage) => void;
    const requests: CanvasImageLoadRequest[] = [];
    const onImageLoaded = vi.fn();
    const release = vi.fn();
    const source = document.createElement("canvas");
    const cache = createCanvasImageCache(document, onImageLoaded, {
      loader(request) {
        requests.push(request);
        return new Promise((resolve) => {
          resolveLoad = resolve;
        });
      },
    });

    expect(cache.resolve("https://assets.example/image.png")).toBeNull();
    expect(cache.resolve("https://assets.example/image.png")).toBeNull();
    await Promise.resolve();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      src: "https://assets.example/image.png",
    });

    resolveLoad({
      source,
      naturalWidth: 40,
      naturalHeight: 20,
      release,
    });
    await vi.waitFor(() => {
      expect(onImageLoaded).toHaveBeenCalledTimes(1);
    });
    expect(cache.resolve("https://assets.example/image.png")).toMatchObject({
      source,
      naturalWidth: 40,
      naturalHeight: 20,
      release: expect.any(Function),
    });
    cache.dispose();
    cache.dispose();
    expect(requests[0]!.signal.aborted).toBe(true);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("aborts host work and releases a result that arrives after disposal exactly once", async () => {
    let request!: CanvasImageLoadRequest;
    let resolveLoad!: (value: ResolvedCanvasImage) => void;
    const onImageLoaded = vi.fn();
    const release = vi.fn();
    const cache = createCanvasImageCache(document, onImageLoaded, {
      loader(nextRequest) {
        request = nextRequest;
        return new Promise((resolve) => {
          resolveLoad = resolve;
        });
      },
    });
    cache.resolve("asset:test");
    await Promise.resolve();
    cache.dispose();
    cache.dispose();
    expect(request.signal.aborted).toBe(true);

    resolveLoad({
      source: document.createElement("canvas"),
      naturalWidth: 1,
      naturalHeight: 1,
      release,
    });
    await vi.waitFor(() => {
      expect(release).toHaveBeenCalledTimes(1);
    });
    expect(onImageLoaded).not.toHaveBeenCalled();
    expect(cache.resolve("asset:test")).toBeNull();
  });

  it("reports a stale async release failure without an unhandled rejection", async () => {
    let resolveLoad!: (value: ResolvedCanvasImage) => void;
    const releaseFailure = new Error("stale host cleanup failed");
    const release = vi.fn(() => {
      throw releaseFailure;
    });
    const onReleaseError = vi.fn();
    const cache = createCanvasImageCache(document, vi.fn(), {
      loader() {
        return new Promise((resolve) => {
          resolveLoad = resolve;
        });
      },
      onReleaseError,
    });
    cache.resolve("asset:stale-release");
    await Promise.resolve();
    cache.dispose();

    resolveLoad({
      source: document.createElement("canvas"),
      naturalWidth: 1,
      naturalHeight: 1,
      release,
    });
    await vi.waitFor(() => {
      expect(onReleaseError).toHaveBeenCalledWith(releaseFailure);
    });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("releases an invalid host result exactly once before caching failure", async () => {
    const release = vi.fn();
    const onImageLoaded = vi.fn();
    const cache = createCanvasImageCache(document, onImageLoaded, {
      async loader() {
        return {
          source: document.createElement("canvas"),
          naturalWidth: 0,
          naturalHeight: 1,
          release,
        };
      },
    });

    expect(cache.resolve("asset:invalid")).toBeNull();
    await vi.waitFor(() => {
      expect(release).toHaveBeenCalledTimes(1);
    });
    expect(cache.resolve("asset:invalid")).toBeNull();
    expect(onImageLoaded).not.toHaveBeenCalled();

    cache.dispose();
    cache.dispose();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("contains throwing host accessors and releases the result exactly once", async () => {
    const accessorFailure = new Error("host dimensions getter failed");
    const release = vi.fn();
    const onLoadError = vi.fn();
    const onImageLoaded = vi.fn();
    const cache = createCanvasImageCache(document, onImageLoaded, {
      async loader() {
        return {
          source: document.createElement("canvas"),
          get naturalWidth(): number {
            throw accessorFailure;
          },
          naturalHeight: 1,
          release,
        };
      },
      onLoadError,
    });

    expect(cache.resolve("asset:throwing-accessor")).toBeNull();
    await vi.waitFor(() => {
      expect(onLoadError).toHaveBeenCalledExactlyOnceWith(accessorFailure);
    });
    expect(release).toHaveBeenCalledOnce();
    expect(onImageLoaded).not.toHaveBeenCalled();
    expect(cache.resolve("asset:throwing-accessor")).toBeNull();

    cache.dispose();
    expect(release).toHaveBeenCalledOnce();
  });

  it("contains image publication callbacks and retires the loaded value", async () => {
    const publicationFailure = new Error("publication failed");
    const release = vi.fn();
    const onLoadError = vi.fn();
    const cache = createCanvasImageCache(
      document,
      () => {
        throw publicationFailure;
      },
      {
        async loader() {
          return {
            source: document.createElement("canvas"),
            naturalWidth: 1,
            naturalHeight: 1,
            release,
          };
        },
        onLoadError,
      },
    );

    cache.resolve("asset:publication-failure");
    await vi.waitFor(() => {
      expect(onLoadError).toHaveBeenCalledExactlyOnceWith(publicationFailure);
    });
    expect(release).toHaveBeenCalledOnce();
    expect(cache.resolve("asset:publication-failure")).toBeNull();

    cache.dispose();
    expect(release).toHaveBeenCalledOnce();
  });

  it("continues disposing loaded entries when one host release throws", async () => {
    const releaseFailure = new Error("host cleanup failed");
    const firstRelease = vi.fn(() => {
      throw releaseFailure;
    });
    const secondRelease = vi.fn();
    const requests: CanvasImageLoadRequest[] = [];
    const onImageLoaded = vi.fn();
    const onReleaseError = vi.fn();
    const cache = createCanvasImageCache(document, onImageLoaded, {
      async loader(request) {
        requests.push(request);
        return {
          source: document.createElement("canvas"),
          naturalWidth: 1,
          naturalHeight: 1,
          release: request.src === "asset:first" ? firstRelease : secondRelease,
        };
      },
      onReleaseError,
    });

    cache.resolve("asset:first");
    cache.resolve("asset:second");
    await vi.waitFor(() => {
      expect(onImageLoaded).toHaveBeenCalledTimes(2);
    });

    let disposalFailure: unknown;
    try {
      cache.dispose();
    } catch (error) {
      disposalFailure = error;
    }
    expect(disposalFailure).toBeInstanceOf(AggregateError);
    expect((disposalFailure as AggregateError).errors).toEqual([
      releaseFailure,
    ]);
    expect(onReleaseError).toHaveBeenCalledWith(releaseFailure);
    expect(requests.every((request) => request.signal.aborted)).toBe(true);
    expect(firstRelease).toHaveBeenCalledTimes(1);
    expect(secondRelease).toHaveBeenCalledTimes(1);
    expect(() => cache.dispose()).not.toThrow();
  });

  it("keeps the browser img loader as the default-compatible implementation", async () => {
    const created: HTMLImageElement[] = [];
    const createElement = vi.spyOn(document, "createElement");
    createElement.mockImplementation(((tagName: string) => {
      const element = createElement.getMockImplementation()
        ? document.createElementNS("http://www.w3.org/1999/xhtml", tagName)
        : null;
      if (!(element instanceof HTMLImageElement)) {
        return element;
      }
      created.push(element);
      return element;
    }) as typeof document.createElement);
    const controller = new AbortController();
    const promise = createBrowserCanvasImageLoader(document)({
      src: "https://assets.example/default.png",
      signal: controller.signal,
    });
    const image = created[0]!;
    Object.defineProperties(image, {
      naturalWidth: { configurable: true, value: 32 },
      naturalHeight: { configurable: true, value: 16 },
    });
    image.dispatchEvent(new Event("load"));

    const resolved = await promise;
    expect(resolved).toMatchObject({
      source: image,
      naturalWidth: 32,
      naturalHeight: 16,
      release: expect.any(Function),
    });
    expect(image.decoding).toBe("async");
    expect(image.src).toContain("default.png");
    resolved.release?.();
    resolved.release?.();
    expect(image.hasAttribute("src")).toBe(false);
    createElement.mockRestore();
  });
});
