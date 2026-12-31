import {
  FontRegistryError,
  type CanvasGraphicsProvider,
  type FontAssetInput,
  type FontStyleDescriptor,
} from "@soeditor/render-kernel";

/** Inclusive Unicode code point range [start, end] (e.g. from cn-font-split). */
export type UnicodeRange = readonly [start: number, end: number];

export interface OnDemandFontChunkDescriptor {
  readonly id: string;
  readonly family: string;
  readonly style?: FontStyleDescriptor;
  readonly unicodeRanges: readonly UnicodeRange[];
  readonly loadBytes: () => Promise<ArrayBuffer | Uint8Array>;
}

export interface ParagraphFontRequirement {
  readonly key: string;
  readonly families: readonly string[];
  readonly text: string;
}

export interface OnDemandFontLoadResult {
  readonly fontRevision: number;
  readonly loadedChunkIds: readonly string[];
  readonly invalidatedKeys: ReadonlySet<string>;
}

export interface OnDemandFontLoaderOptions {
  readonly provider: CanvasGraphicsProvider;
  readonly chunks: readonly OnDemandFontChunkDescriptor[];
  readonly initiallyLoadedIds?: ReadonlySet<string>;
}

export interface OnDemandFontLoader {
  readonly loadedChunkIds: ReadonlySet<string>;
  /**
   * Scans paragraph text against unloaded chunk unicode ranges, deduplicates
   * in-flight downloads, atomically appends newly loaded chunks via
   * `provider.appendFonts`, and returns the affected keys of this request.
   * Only the caller that commits a chunk reports its ID in loadedChunkIds.
   */
  ensureFontsForParagraphs(
    paragraphs: readonly ParagraphFontRequirement[],
  ): Promise<OnDemandFontLoadResult>;
}

export function createOnDemandFontLoader(
  options: OnDemandFontLoaderOptions,
): OnDemandFontLoader {
  const { provider } = options;
  const loadedIds = new Set<string>(options.initiallyLoadedIds ?? []);
  const inFlight = new Map<string, Promise<FontAssetInput>>();
  const chunksByFamily = new Map<string, OnDemandFontChunkDescriptor[]>();

  for (const chunk of options.chunks) {
    const list = chunksByFamily.get(chunk.family) ?? [];
    list.push(chunk);
    chunksByFamily.set(chunk.family, list);
  }

  return Object.freeze({
    get loadedChunkIds(): ReadonlySet<string> {
      return loadedIds;
    },

    async ensureFontsForParagraphs(
      paragraphs: readonly ParagraphFontRequirement[],
    ): Promise<OnDemandFontLoadResult> {
      const neededChunks = new Map<string, OnDemandFontChunkDescriptor>();
      // Invalidation belongs to each request, even when a concurrent caller
      // commits the shared download first.
      const invalidatedKeys = new Set<string>();

      for (const paragraph of paragraphs) {
        if (paragraph.text.length === 0) continue;
        const candidateChunks: OnDemandFontChunkDescriptor[] = [];
        for (const family of paragraph.families) {
          const familyChunks = chunksByFamily.get(family);
          if (familyChunks === undefined) continue;
          for (const chunk of familyChunks) {
            if (!loadedIds.has(chunk.id)) {
              candidateChunks.push(chunk);
            }
          }
        }
        if (candidateChunks.length === 0) continue;

        for (const char of paragraph.text) {
          const codePoint = char.codePointAt(0);
          if (codePoint === undefined) continue;
          for (const chunk of candidateChunks) {
            if (!codePointInRanges(codePoint, chunk.unicodeRanges)) continue;
            neededChunks.set(chunk.id, chunk);
            invalidatedKeys.add(paragraph.key);
          }
        }
      }

      if (neededChunks.size === 0) {
        return Object.freeze({
          fontRevision: provider.fontRevision,
          loadedChunkIds: Object.freeze([]),
          invalidatedKeys,
        });
      }
      if (typeof provider.appendFonts !== "function") {
        throw new FontRegistryError(
          "On-demand fonts require provider.appendFonts",
        );
      }

      const pendingAssets = await Promise.all(
        Array.from(neededChunks.values()).map((chunk) => {
          let promise = inFlight.get(chunk.id);
          if (promise === undefined) {
            promise = chunk
              .loadBytes()
              .then((bytes): FontAssetInput => ({
                id: chunk.id,
                family: chunk.family,
                bytes,
                ...(chunk.style === undefined ? {} : { style: chunk.style }),
              }))
              .finally(() => {
                inFlight.delete(chunk.id);
              });
            inFlight.set(chunk.id, promise);
          }
          return promise;
        }),
      );

      // Filter out any chunk that was already committed by a concurrent call.
      const toCommit = pendingAssets.filter(
        (asset) => !loadedIds.has(asset.id),
      );
      let nextRevision = provider.fontRevision;
      const committedIds: string[] = [];

      if (toCommit.length > 0) {
        nextRevision = provider.appendFonts(toCommit);
        for (const asset of toCommit) {
          loadedIds.add(asset.id);
          committedIds.push(asset.id);
        }
      }

      return Object.freeze({
        fontRevision: nextRevision,
        loadedChunkIds: Object.freeze(committedIds),
        invalidatedKeys,
      });
    },
  });
}

function codePointInRanges(
  codePoint: number,
  ranges: readonly UnicodeRange[],
): boolean {
  for (const [start, end] of ranges) {
    if (codePoint >= start && codePoint <= end) {
      return true;
    }
  }
  return false;
}
