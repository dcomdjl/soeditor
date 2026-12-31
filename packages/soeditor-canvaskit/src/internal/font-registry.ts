import type {
  CanvasKit,
  FontCollection,
  FontStyle,
  TypefaceFontProvider,
  Typeface,
} from "canvaskit-wasm";

import {
  FontRegistrationError,
  FontRegistryError,
  GraphicsDisposedError,
} from "@soeditor/render-kernel";
import type {
  FontAssetInput,
  FontStyleDescriptor,
  ParagraphArtifact,
  ParagraphInput,
  TextStyleSpec,
  VectorGlyphRun,
} from "@soeditor/render-kernel";
import { createCanvasKitParagraphArtifact } from "./paragraph-artifact.js";
import { toCanvasKitFontStyle } from "./font-style.js";

interface FontFace {
  readonly id: string;
  readonly family: string;
  readonly bytes: ArrayBuffer;
  readonly style: FontAssetInput["style"];
}

/** Positive distances from the baseline, as SkParagraph's strut consumes them. */
export interface FontVerticalMetrics {
  readonly ascent: number;
  readonly descent: number;
  readonly leading: number;
}

interface OwnedArtifact {
  readonly disposed: boolean;
  dispose(): void;
}

/**
 * Builds the initial font domain. Every family referenced by a paragraph
 * must be registered here; CanvasKit dynamic/system fallback stays disabled.
 */
export function createFontRegistry(
  canvasKit: CanvasKit,
  fonts: readonly FontAssetInput[],
): CanvasKitFontRegistry {
  const faces = fonts.map(toFontFace);
  assertUniqueFontFaces(faces);
  return new CanvasKitFontRegistry(canvasKit, faces);
}

interface FontDomain {
  readonly provider: TypefaceFontProvider;
  collection: FontCollection | null;
  readonly aliases: ReadonlyMap<string, readonly string[]>;
  readonly nativeNames: readonly string[];
  readonly hasSubsets: boolean;
}

/**
 * A TypefaceFontProvider cannot undo a registration. Build each generation
 * off to the side and publish it only after the entire batch is usable.
 */
function buildFontDomain(
  canvasKit: CanvasKit,
  faces: readonly FontFace[],
): FontDomain {
  const ids = new Set<string>();
  const families = new Set<string>();
  for (const face of faces) {
    if (ids.has(face.id)) {
      throw new FontRegistrationError(
        `Font asset id is already registered: ${face.id}`,
        face.id,
      );
    }
    ids.add(face.id);
    families.add(face.family);
  }
  // SkParagraph selects only one face per family/style. Give each additional
  // subset a private fallback alias, keeping the host's family order intact.
  const aliases = new Map<string, string[]>();
  const counts = new Map<string, number>();
  const nativeNames = faces.map((face) => {
    const label = fontFaceLabel(face);
    const index = counts.get(label) ?? 0;
    counts.set(label, index + 1);
    const names = aliases.get(face.family) ?? [face.family];
    aliases.set(face.family, names);
    if (index === names.length) {
      let name = `${face.family}#${index}`;
      while (families.has(name)) name += "#";
      families.add(name);
      names.push(name);
    }
    return names[index]!;
  });
  const provider = canvasKit.TypefaceFontProvider.Make();
  let collection: FontCollection | null = null;
  let currentFontId: string | undefined;
  try {
    collection = canvasKit.FontCollection.Make();
    for (const [index, face] of faces.entries()) {
      currentFontId = face.id;
      const validationFace = canvasKit.Typeface.MakeTypefaceFromData(
        face.bytes,
      );
      if (validationFace === null) {
        throw new FontRegistrationError(
          `CanvasKit could not decode font asset ${face.id}`,
          face.id,
        );
      }
      validationFace.delete();
      provider.registerFont(new Uint8Array(face.bytes), nativeNames[index]!);
    }

    if (provider.countFamilies() !== families.size) {
      throw new FontRegistrationError(
        "CanvasKit did not register every requested font family alias",
        currentFontId,
      );
    }
    for (const [index, face] of faces.entries()) {
      currentFontId = face.id;
      const match = provider.matchFamilyStyle(
        nativeNames[index]!,
        toCanvasKitFontStyle(canvasKit, face.style),
      );
      if (match === null || match === undefined) {
        throw new FontRegistrationError(
          `CanvasKit could not resolve registered font face ${fontFaceLabel(face)}`,
          face.id,
        );
      }
      match.delete();
    }

    collection.setDefaultFontManager(provider);
    // Intentionally do not enable dynamic fallback. Explicit family aliases
    // are part of deterministic pagination.
    return {
      provider,
      collection,
      aliases,
      nativeNames,
      hasSubsets: families.size > aliases.size,
    };
  } catch (cause) {
    const cleanupErrors = deleteEmbindResources([collection, provider]);
    if (cause instanceof FontRegistrationError && cleanupErrors.length === 0) {
      throw cause;
    }
    const normalizedCause =
      cleanupErrors.length === 0
        ? cause
        : new AggregateError(
            [cause, ...cleanupErrors],
            "CanvasKit font domain initialization and rollback failed",
          );
    throw new FontRegistrationError(
      currentFontId === undefined
        ? "CanvasKit font domain initialization failed"
        : `CanvasKit font registration failed for ${currentFontId}`,
      currentFontId,
      { cause: normalizedCause },
    );
  }
}

export class CanvasKitFontRegistry implements Disposable {
  #revision = 1;
  readonly #canvasKit: CanvasKit;
  #domain: FontDomain;
  #faces: readonly FontFace[];
  readonly #cleanupErrors: unknown[] = [];
  readonly #artifacts = new Set<OwnedArtifact>();
  readonly #verticalMetrics = new Map<string, FontVerticalMetrics>();
  #disposed = false;

  constructor(canvasKit: CanvasKit, faces: readonly FontFace[]) {
    this.#canvasKit = canvasKit;
    this.#faces = faces;
    this.#domain = buildFontDomain(canvasKit, faces);
  }

  get revision(): number {
    return this.#revision;
  }

  /**
   * Atomically validates and appends additional font assets (including unicode
   * subsets for already-registered families) without disturbing existing faces
   * on failure. Increments `revision` monotonically on success.
   */
  appendFonts(fonts: readonly FontAssetInput[]): number {
    this.assertActive();
    if (fonts.length === 0) {
      return this.#revision;
    }
    const faces = [...this.#faces, ...fonts.map(toFontFace)];
    const previous = this.#domain;
    this.#domain = buildFontDomain(this.#canvasKit, faces);
    this.#faces = faces;
    this.#verticalMetrics.clear();
    this.#revision += 1;
    // The append is committed. Report retirement failures at dispose rather
    // than telling the loader to retry an already registered asset.
    this.#cleanupErrors.push(
      ...deleteEmbindResources([previous.collection, previous.provider]),
    );
    return this.#revision;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  get canvasKit(): CanvasKit {
    return this.#canvasKit;
  }

  /** @internal Concrete paragraph builder access only. */
  get fontCollection(): FontCollection {
    this.assertActive();
    if (this.#domain.collection === null) {
      const collection = this.#canvasKit.FontCollection.Make();
      try {
        collection.setDefaultFontManager(this.#domain.provider);
        this.#domain.collection = collection;
      } catch (error) {
        collection.delete();
        throw error;
      }
    }
    return this.#domain.collection;
  }

  /** CanvasKit 0.42 reuses .notdef glyphs without restoring unresolvedCodepoints.
   * Drop only a collection that cached a missing glyph. Built paragraphs keep
   * their own native references and the font domain revision is unchanged.
   */
  discardParagraphCache(): void {
    const collection = this.#domain.collection;
    this.#domain.collection = null;
    collection?.delete();
  }

  get hasSubsets(): boolean {
    return this.#domain.hasSubsets;
  }

  expandSubsets(style: TextStyleSpec): TextStyleSpec {
    return {
      ...style,
      fontFamilies: style.fontFamilies.flatMap((family) =>
        this.#domain.aliases.get(family)!,
      ),
    };
  }

  /** Only an exact native face match can identify the original font bytes. */
  resolveVectorFont(typeface: Typeface): VectorGlyphRun["font"] {
    this.assertActive();
    let match: FontFace | undefined;
    for (const [index, face] of this.#faces.entries()) {
      const style = toCanvasKitFontStyle(this.#canvasKit, face.style);
      // CanvasKit 0.42's FontMgr binding reads numeric style fields, unlike
      // TextStyle. Passing the declared enum objects selects the regular face.
      const candidate = this.#domain.provider.matchFamilyStyle(
        this.#domain.nativeNames[index]!,
        {
          weight: style.weight!.value,
          width: style.width!.value,
          slant: style.slant!.value,
        } as unknown as FontStyle,
      );
      if (candidate === null || candidate === undefined) continue;
      try {
        if (!candidate.isAliasOf(typeface)) continue;
        if (match !== undefined)
          throw new FontRegistryError("VECTOR_FONT_AMBIGUOUS");
        match = face;
      } finally {
        candidate.delete();
      }
    }
    if (match === undefined)
      throw new FontRegistryError("VECTOR_FONT_UNAVAILABLE");
    const { id, bytes } = match;
    return Object.freeze({
      id,
      readBytes: () => new Uint8Array(bytes.slice(0)),
    });
  }

  /** @internal Resolve only aliases already in this paragraph's font cascade. */
  resolveTypefaceAlias(typeface: Typeface, style: TextStyleSpec): string {
    this.assertActive();
    const descriptor = toCanvasKitFontStyle(this.#canvasKit, {
      ...(style.fontWeight === undefined ? {} : { weight: style.fontWeight }),
      ...(style.fontWidth === undefined ? {} : { width: style.fontWidth }),
      ...(style.fontSlant === undefined ? {} : { slant: style.fontSlant }),
    });
    const familyMatches: string[] = [];
    for (const alias of style.fontFamilies) {
      const candidate = this.#domain.provider.matchFamilyStyle(
        alias,
        descriptor,
      );
      if (candidate === null || candidate === undefined) continue;
      try {
        if (candidate.isAliasOf(typeface)) return alias;
        if (candidate.getFamilyName() === typeface.getFamilyName())
          familyMatches.push(alias);
      } finally {
        candidate.delete();
      }
    }
    // Font variations can clone the registered face. Only accept a unique
    // family match within the already style-resolved, explicit alias cascade.
    if (familyMatches.length === 1) return familyMatches[0]!;
    throw new FontRegistryError(
      "Cannot identify a unique registered alias for a shaped typeface",
    );
  }

  /**
   * @internal Unhinted vertical metrics of the face SkParagraph selects for a
   * strut family/style at `fontSize`. Only line-box composition consumes them;
   * glyph shaping, widths and line breaking stay inside SkParagraph.
   */
  fontVerticalMetrics(
    family: string,
    style: FontStyleDescriptor,
    fontSize: number,
  ): FontVerticalMetrics {
    this.assertActive();
    const key = JSON.stringify([
      family,
      style.weight ?? null,
      style.width ?? null,
      style.slant ?? null,
      fontSize,
    ]);
    const cached = this.#verticalMetrics.get(key);
    if (cached !== undefined) return cached;
    const typeface = this.#domain.provider.matchFamilyStyle(
      family,
      toCanvasKitFontStyle(this.#canvasKit, style),
    );
    if (typeface === null || typeface === undefined) {
      throw new FontRegistryError(
        `Font family alias is not registered: ${family}`,
      );
    }
    let font: InstanceType<CanvasKit["Font"]> | undefined;
    try {
      font = new this.#canvasKit.Font(typeface, fontSize);
      const native = font.getMetrics();
      const metrics = Object.freeze({
        ascent: -native.ascent,
        descent: native.descent,
        leading: native.leading,
      });
      if (
        ![metrics.ascent, metrics.descent, metrics.leading].every(
          Number.isFinite,
        )
      ) {
        throw new FontRegistryError(
          `CanvasKit returned invalid vertical metrics for ${family}`,
        );
      }
      this.#verticalMetrics.set(key, metrics);
      return metrics;
    } finally {
      font?.delete();
      typeface.delete();
    }
  }

  createParagraph(input: ParagraphInput): ParagraphArtifact {
    this.assertActive();
    return createCanvasKitParagraphArtifact(this, input);
  }

  /** @internal Paragraph artifacts are released with their font domain. */
  ownArtifact<T extends OwnedArtifact>(artifact: T): T {
    this.#artifacts.add(artifact);
    return artifact;
  }

  /** @internal Called by ParagraphArtifact.dispose(). */
  releaseArtifact(artifact: OwnedArtifact): void {
    this.#artifacts.delete(artifact);
  }

  assertFamiliesRegistered(families: readonly string[]): void {
    if (families.length === 0) {
      throw new FontRegistryError(
        "TextStyleSpec.fontFamilies must contain at least one registered alias",
      );
    }
    for (const family of families) {
      if (!this.#domain.aliases.has(family)) {
        throw new FontRegistryError(
          `Font family alias is not registered: ${family}`,
        );
      }
    }
  }

  assertActive(): void {
    if (this.#disposed) {
      throw new GraphicsDisposedError("CanvasKitFontRegistry");
    }
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#faces = [];
    const cleanupErrors = this.#cleanupErrors;
    for (const artifact of Array.from(this.#artifacts)) {
      try {
        artifact.dispose();
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    this.#artifacts.clear();
    cleanupErrors.push(
      ...deleteEmbindResources([
        this.#domain.collection,
        this.#domain.provider,
      ]),
    );
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        cleanupErrors,
        "CanvasKit font registry resources could not be fully disposed",
      );
    }
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}

function toFontFace(asset: FontAssetInput): FontFace {
  const id = requireNonEmpty(asset.id, "Font asset id");
  return {
    id,
    family: requireNonEmpty(asset.family, "Font family alias"),
    bytes: toArrayBuffer(asset.bytes),
    style: asset.style === undefined ? undefined : { ...asset.style },
  };
}

function deleteEmbindResources(
  resources: readonly ({ delete(): void } | null)[],
): readonly unknown[] {
  const errors: unknown[] = [];
  for (const resource of resources) {
    if (resource === null) {
      continue;
    }
    try {
      resource.delete();
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

function assertUniqueFontFaces(faces: readonly FontFace[]): void {
  const byFace = new Map<string, FontFace>();
  for (const face of faces) {
    const key = fontFaceLabel(face);
    const existing = byFace.get(key);
    if (existing !== undefined) {
      throw new FontRegistrationError(
        `Font assets ${existing.id} and ${face.id} declare the same face ${key}`,
        face.id,
      );
    }
    byFace.set(key, face);
  }
}

function fontFaceLabel(face: FontFace): string {
  const style = face.style ?? {};
  return `${face.family}(${style.weight ?? 400}, ${style.width ?? "normal"}, ${style.slant ?? "upright"})`;
}

function toArrayBuffer(bytes: ArrayBuffer | Uint8Array): ArrayBuffer {
  // Copy the exact view. Shared/pooled backing stores (for example Node
  // Buffers) expose a larger ArrayBuffer through `buffer`; feeding that to
  // MakeTypefaceFromData appends unrelated trailing bytes and fails decoding.
  if (!(bytes instanceof Uint8Array)) {
    return bytes.slice(0);
  }
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

function requireNonEmpty(value: string, label: string): string {
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new FontRegistryError(`${label} must not be empty`);
  }
  return normalized;
}
