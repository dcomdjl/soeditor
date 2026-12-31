export interface ResolvedCanvasImage {
  readonly source: CanvasImageSource;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  /**
   * Releases resources owned by this decode, such as an ImageBitmap.
   *
   * Ownership transfers to Core when the loader resolves. The callback must
   * be idempotent; Core invokes it exactly once for every result it receives,
   * including invalid or stale results.
   */
  readonly release?: () => void;
}

export type CanvasImageResolver = (src: string) => ResolvedCanvasImage | null;

export interface CanvasImageLoadRequest {
  readonly src: string;
  /**
   * Aborted when the owning Surface is disposed. Host loaders should also use
   * this signal for fetch/decode cancellation where the platform supports it.
   */
  readonly signal: AbortSignal;
}

/**
 * Host-owned image loading policy boundary.
 *
 * A host may reject non-allowlisted URLs, choose fetch credentials/CORS
 * policy, and decode to any CanvasImageSource without changing projection or
 * paint. Rejections are cached as failures so paint stays synchronous.
 */
export type CanvasImageLoader = (
  request: CanvasImageLoadRequest,
) => Promise<ResolvedCanvasImage>;

interface CanvasImageCacheOptions {
  readonly loader?: CanvasImageLoader;
  /** Observes unexpected validation/publication failures after load resolves. */
  readonly onLoadError?: (error: unknown) => void;
  /**
   * Observes every host release failure. Synchronous disposal also throws an
   * aggregate after attempting all entries; invalid or stale async results use
   * this callback as their only safe reporting channel.
   *
   * Reporter failures are isolated so they cannot turn an async cleanup
   * continuation into an unhandled rejection.
   */
  readonly onReleaseError?: (error: unknown) => void;
}

interface PendingImage {
  readonly status: "pending";
  readonly settled: Promise<void>;
  readonly controller: AbortController;
}

interface LoadedImage {
  readonly status: "loaded";
  readonly controller: AbortController;
  readonly value: ResolvedCanvasImage;
}

interface FailedImage {
  readonly status: "failed";
  readonly controller: AbortController;
}

type CachedImage = PendingImage | LoadedImage | FailedImage;

/**
 * Disposable browser resource cache owned by one Canvas Surface.
 *
 * Projection stays synchronous and side-effect free: resource loading starts
 * only when paint asks for a source. A successful decode invalidates paint;
 * failures retain the atom's accessible text fallback.
 */
export function createCanvasImageCache(
  document: Document,
  onImageLoaded: () => void,
  options: CanvasImageCacheOptions = {},
): {
  readonly resolve: CanvasImageResolver;
  pending(src: string): Promise<void> | undefined;
  dispose(): void;
} {
  const entries = new Map<string, CachedImage>();
  const loader = options.loader ?? createBrowserCanvasImageLoader(document);
  const onLoadError = options.onLoadError;
  const onReleaseError = options.onReleaseError;
  const reportLoadError = (error: unknown): void => {
    try {
      onLoadError?.(error);
    } catch {
      // An async error observer must not create another unhandled rejection.
    }
  };
  const reportReleaseError = (error: unknown): void => {
    try {
      onReleaseError?.(error);
    } catch {
      // A diagnostic reporter must not convert stale async cleanup into an
      // unhandled rejection.
    }
  };
  let disposed = false;

  const resolve: CanvasImageResolver = (src) => {
    if (disposed) {
      return null;
    }
    const cached = entries.get(src);
    if (cached?.status === "loaded") {
      return cached.value;
    }
    if (cached !== undefined) {
      return null;
    }

    const controller = new AbortController();
    const settled = Promise.resolve()
      .then(() => loader(Object.freeze({ src, signal: controller.signal })))
      .then(
        (value) => {
          let ownedValue: ResolvedCanvasImage | null = null;
          try {
            if (
              disposed ||
              controller.signal.aborted ||
              entries.get(src) !== pending
            ) {
              releaseResolvedCanvasImage(value, reportReleaseError);
              return;
            }
            if (!isResolvedCanvasImage(value)) {
              entries.set(src, Object.freeze({ status: "failed", controller }));
              releaseResolvedCanvasImage(value, reportReleaseError);
              return;
            }
            ownedValue = snapshotResolvedCanvasImage(value);
            entries.set(
              src,
              Object.freeze({
                status: "loaded",
                controller,
                value: ownedValue,
              }),
            );
            onImageLoaded();
          } catch (error) {
            if (!disposed && !controller.signal.aborted && entries.has(src)) {
              entries.set(src, Object.freeze({ status: "failed", controller }));
            }
            releaseResolvedCanvasImage(ownedValue ?? value, reportReleaseError);
            reportLoadError(error);
          }
        },
        () => {
          if (
            !disposed &&
            !controller.signal.aborted &&
            entries.get(src) === pending
          ) {
            entries.set(src, Object.freeze({ status: "failed", controller }));
          }
        },
      );
    const pending: PendingImage = Object.freeze({
      status: "pending",
      controller,
      settled,
    });
    entries.set(src, pending);
    return null;
  };

  return Object.freeze({
    resolve,
    pending(src: string) {
      const entry = entries.get(src);
      return entry?.status === "pending" ? entry.settled : undefined;
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      const releaseErrors: unknown[] = [];
      for (const entry of entries.values()) {
        entry.controller.abort();
        if (entry.status === "loaded") {
          releaseResolvedCanvasImage(entry.value, (error) => {
            reportReleaseError(error);
            releaseErrors.push(error);
          });
        }
      }
      entries.clear();
      if (releaseErrors.length > 0) {
        throw new AggregateError(
          releaseErrors,
          "Canvas image cache release failed",
        );
      }
    },
  });
}

export function createBrowserCanvasImageLoader(
  document: Document,
): CanvasImageLoader {
  return ({ src, signal }) =>
    new Promise<ResolvedCanvasImage>((resolve, reject) => {
      const image = document.createElement("img");
      image.decoding = "async";
      const release = createIdempotentImageRelease(image);
      const cleanup = (): void => {
        image.onload = null;
        image.onerror = null;
        signal.removeEventListener("abort", abort);
      };
      const abort = (): void => {
        cleanup();
        release();
        reject(new Error(`Canvas image load aborted: ${src}`));
      };
      image.onload = () => {
        const naturalWidth = image.naturalWidth || image.width;
        const naturalHeight = image.naturalHeight || image.height;
        cleanup();
        if (
          !Number.isFinite(naturalWidth) ||
          naturalWidth <= 0 ||
          !Number.isFinite(naturalHeight) ||
          naturalHeight <= 0
        ) {
          release();
          reject(new Error(`Canvas image has invalid dimensions: ${src}`));
          return;
        }
        resolve(
          Object.freeze({
            source: image,
            naturalWidth,
            naturalHeight,
            release,
          }),
        );
      };
      image.onerror = () => {
        cleanup();
        release();
        reject(new Error(`Canvas image failed to load: ${src}`));
      };
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) {
        abort();
        return;
      }
      try {
        image.src = src;
      } catch (error) {
        cleanup();
        release();
        reject(error);
      }
    });
}

function isResolvedCanvasImage(value: unknown): value is ResolvedCanvasImage {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Partial<ResolvedCanvasImage>;
  return (
    candidate.source !== undefined &&
    candidate.source !== null &&
    Number.isFinite(candidate.naturalWidth) &&
    candidate.naturalWidth! > 0 &&
    Number.isFinite(candidate.naturalHeight) &&
    candidate.naturalHeight! > 0 &&
    (candidate.release === undefined || typeof candidate.release === "function")
  );
}

function snapshotResolvedCanvasImage(
  value: ResolvedCanvasImage,
): ResolvedCanvasImage {
  const release = createIdempotentRelease(value);
  return Object.freeze({
    source: value.source,
    naturalWidth: value.naturalWidth,
    naturalHeight: value.naturalHeight,
    ...(release === undefined ? {} : { release }),
  });
}

function createIdempotentRelease(
  value: ResolvedCanvasImage,
): (() => void) | undefined {
  const release = value.release;
  if (release === undefined) {
    return undefined;
  }
  let released = false;
  return (): void => {
    if (released) {
      return;
    }
    released = true;
    release.call(value);
  };
}

function releaseResolvedCanvasImage(
  value: unknown,
  onReleaseError: (error: unknown) => void,
): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  try {
    const release = (value as { readonly release?: unknown }).release;
    if (typeof release === "function") {
      release.call(value);
    }
  } catch (error) {
    // One host cleanup failure must not prevent the cache from releasing the
    // remaining entries or from settling a stale loader continuation.
    onReleaseError(error);
  }
}

function createIdempotentImageRelease(image: HTMLImageElement): () => void {
  let released = false;
  return (): void => {
    if (released) {
      return;
    }
    released = true;
    image.onload = null;
    image.onerror = null;
    image.removeAttribute("src");
  };
}
