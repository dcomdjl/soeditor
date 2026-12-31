import {
  createParagraphIntrinsicLayoutFromArtifact,
  prepareParagraphIntrinsicLayout,
  paragraphResourceFingerprint,
  canvasScenePlacementAddressKey,
} from "@soeditor/render-kernel";
import type {
  LayoutRect,
  ParagraphArtifactBuildContext,
  ParagraphStyleSpec,
  ParagraphIntrinsicLayout,
  ParagraphIntrinsicProvider,
  AtomVisualTextIntrinsicLayout,
  BlockAtomLayout,
  BlockLayout,
  CanvasSceneModel,
  CanvasScenePlacement,
  ParagraphRasterAtomTextOverlay,
} from "@soeditor/render-kernel";

const MINIMUM_PARAGRAPH_INLINE_SIZE = 0.001;

interface PlacementAtomTextOverlay extends ParagraphRasterAtomTextOverlay {
  /** Full placement/atom/text/style identity, never only a source node key. */
  readonly key: string;
}

/** Frame-owned borrowed wrappers grouped by exact visual placement address. */
export interface PlacementTextOverlayFrame {
  readonly byPlacementAddressKey: ReadonlyMap<
    string,
    readonly PlacementAtomTextOverlay[]
  >;
  dispose(): void;
}

export function derivePlacementTextOverlayFrame(
  scene: CanvasSceneModel,
  provider: ParagraphIntrinsicProvider,
  paragraphArtifacts: ParagraphArtifactBuildContext,
): PlacementTextOverlayFrame {
  const byPlacementAddressKey = new Map<
    string,
    readonly PlacementAtomTextOverlay[]
  >();
  const wrappers = new Set<ParagraphIntrinsicLayout>();
  try {
    for (const target of scene.targets) {
      for (const placement of target.placements) {
        const replacements = placement.placement.textReplacements ?? [];
        if (replacements.length === 0) {
          continue;
        }
        const addressKey = canvasScenePlacementAddressKey(placement.address);
        const atoms = atomsByKey(placement.layout.blocks);
        const overlays = replacements.map((replacement) => {
          const atom = atoms.get(replacement.atomKey);
          if (atom === undefined) {
            throw new Error(
              `Canvas placement ${placement.placement.id} replacement ${replacement.atomKey} has no laid-out atom`,
            );
          }
          const part = replacementTextPart(placement, atom);
          const alignment = replacement.alignment ?? "start";
          const paragraphStyle = replacementParagraphStyle(
            part.paragraphStyle,
            alignment,
          );
          const styleFingerprint = JSON.stringify({
            textStyle: part.textStyle,
            paragraphStyle,
            width: part.rect.width,
            height: part.rect.height,
          });
          const overlayKey = JSON.stringify([
            placement.address.targetId,
            placement.address.placementId,
            replacement.atomKey,
            replacement.text,
            styleFingerprint,
          ]);
          const resourceKey = `placement-text:${overlayKey}`;
          const prepared = prepareParagraphIntrinsicLayout({
            id: resourceKey,
            sourceText: replacement.text,
            inlineSize: Math.max(
              MINIMUM_PARAGRAPH_INLINE_SIZE,
              part.rect.width,
            ),
            baseStyle: part.textStyle,
            paragraphStyle,
          });
          const fingerprint = paragraphResourceFingerprint(
            provider,
            prepared.paragraphInput,
          );
          const artifact =
            paragraphArtifacts.reuse(resourceKey, fingerprint) ??
            paragraphArtifacts.create(resourceKey, fingerprint, () =>
              provider.createParagraph(prepared.paragraphInput),
            );
          const paragraph = createParagraphIntrinsicLayoutFromArtifact(
            provider,
            prepared,
            artifact,
          );
          wrappers.add(paragraph);
          const bounds = translateRect(
            part.rect,
            atom.visualOrigin.x,
            atom.visualOrigin.y,
          );
          return Object.freeze({
            key: overlayKey,
            atomKey: atom.key,
            paragraph,
            resource: artifact,
            x: bounds.x,
            y: bounds.y + (bounds.height - paragraph.height) / 2,
            bounds,
          }) satisfies PlacementAtomTextOverlay;
        });
        byPlacementAddressKey.set(addressKey, Object.freeze(overlays));
      }
    }
  } catch (error) {
    wrappers.forEach((wrapper) => wrapper.dispose());
    throw error;
  }

  let disposed = false;
  return Object.freeze({
    byPlacementAddressKey,
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      wrappers.forEach((wrapper) => wrapper.dispose());
      wrappers.clear();
    },
  });
}

function replacementTextPart(
  placement: CanvasScenePlacement,
  atom: BlockAtomLayout,
): AtomVisualTextIntrinsicLayout {
  if (
    atom.visualLayout.parts.length !== 1 ||
    atom.visualLayout.parts[0]?.kind !== "text"
  ) {
    throw new Error(
      `Canvas placement ${placement.placement.id} replacement ${atom.key} requires an atom with exactly one text visual`,
    );
  }
  return atom.visualLayout.parts[0];
}

function replacementParagraphStyle(
  base: ParagraphStyleSpec | undefined,
  alignment: "start" | "center" | "end",
): ParagraphStyleSpec {
  return Object.freeze({
    ...base,
    textAlign: alignment,
    maxLines: 1,
    ellipsis: base?.ellipsis ?? "…",
  });
}

function atomsByKey(
  blocks: readonly BlockLayout[],
): ReadonlyMap<string, BlockAtomLayout> {
  const atoms = new Map<string, BlockAtomLayout>();
  const visit = (block: BlockLayout): void => {
    for (const atom of block.atomRuns ?? []) {
      atoms.set(atom.key, atom);
    }
    for (const cell of block.grid?.cells ?? []) {
      cell.blocks.forEach(visit);
    }
  };
  blocks.forEach(visit);
  return atoms;
}

function translateRect(rect: LayoutRect, dx: number, dy: number): LayoutRect {
  return Object.freeze({
    x: rect.x + dx,
    y: rect.y + dy,
    width: rect.width,
    height: rect.height,
  });
}
