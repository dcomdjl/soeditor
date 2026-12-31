import type { BlockLayout, DocumentLayout } from "../layout/types.js";
import type { LayoutRect } from "../shared/geometry.js";
import type { CanvasFlowArtifact } from "./types.js";

/** Kernel-owned fragment geometry; authoring consumers can only pass the receipt. */
export interface CanvasFlowFragmentArtifact {
  readonly kind: "flow-fragment";
  readonly id: string;
  readonly flowId: string;
  readonly width: number;
  readonly height: number;
  /** Compact change summary; acceptance and reuse require the owned receipt. */
  readonly fingerprint: string;
}

/** One complete measured source unit and its independent fragment placement. */
export interface CanvasFragmentSourceOccurrence {
  readonly sourceBlock: BlockLayout;
  readonly sourceRect: LayoutRect;
  readonly fragmentRect: LayoutRect;
  readonly sourceLineIndex?: number;
  readonly fragmentLineIndex?: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly role: "canonical" | "replica";
}

export interface CanvasFlowFragmentData {
  readonly flow: CanvasFlowArtifact;
  readonly layout: DocumentLayout;
  readonly occurrences: readonly CanvasFragmentSourceOccurrence[];
}

const fragments = new WeakMap<
  CanvasFlowFragmentArtifact,
  CanvasFlowFragmentData
>();

/** Internal materializer: paragraph resources remain owned by the original flow. */
export function createCanvasFlowFragmentArtifact(input: {
  readonly id: string;
  readonly flow: CanvasFlowArtifact;
  readonly layout: DocumentLayout;
  readonly occurrences: readonly CanvasFragmentSourceOccurrence[];
}): CanvasFlowFragmentArtifact {
  const occurrences = Object.freeze(
    input.occurrences.map((occurrence) =>
      Object.freeze({
        ...occurrence,
        sourceRect: Object.freeze({ ...occurrence.sourceRect }),
        fragmentRect: Object.freeze({ ...occurrence.fragmentRect }),
      }),
    ),
  );
  const artifact: CanvasFlowFragmentArtifact = Object.freeze({
    kind: "flow-fragment",
    id: input.id,
    flowId: input.flow.id,
    width: input.layout.width,
    height: input.layout.height,
    fingerprint: fragmentChangeSummary(
      input.flow.id,
      input.id,
      input.layout,
      occurrences,
    ),
  });
  fragments.set(
    artifact,
    Object.freeze({ flow: input.flow, layout: input.layout, occurrences }),
  );
  return artifact;
}

/**
 * This digest is not a source proof. The private receipt retains exact source
 * objects and Scene validates every occurrence. Stream each paragraph identity
 * once instead of copying its entire text/style fingerprint into every line.
 */
function fragmentChangeSummary(
  flowId: string,
  id: string,
  layout: DocumentLayout,
  occurrences: readonly CanvasFragmentSourceOccurrence[],
): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  const feed = (value: unknown): void => {
    const text = JSON.stringify(value);
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      first = Math.imul(first ^ code, 0x01000193);
      second = Math.imul(second ^ code, 0x85ebca6b);
    }
  };
  feed([flowId, id, layout.width, layout.height]);
  const sources = new Map<BlockLayout, number>();
  const paragraphs = new Map<string, number>();
  for (const occurrence of occurrences) {
    let source = sources.get(occurrence.sourceBlock);
    if (source === undefined) {
      source = sources.size;
      sources.set(occurrence.sourceBlock, source);
      const fingerprint =
        occurrence.sourceBlock.paragraphResource?.fingerprint ?? "";
      let paragraph = paragraphs.get(fingerprint);
      if (paragraph === undefined) {
        paragraph = paragraphs.size;
        paragraphs.set(fingerprint, paragraph);
        feed(["paragraph", paragraph, fingerprint]);
      }
      feed(["source", source, occurrence.sourceBlock.key, paragraph]);
    }
    feed([
      "occurrence",
      source,
      occurrence.sourceLineIndex ?? -1,
      occurrence.startOffset,
      occurrence.endOffset,
      occurrence.role,
      occurrence.sourceRect,
      occurrence.fragmentRect,
    ]);
  }
  return `fragment/v1:${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0).toString(16).padStart(8, "0")}`;
}

/** Surface snapshot boundary must preserve and authenticate this opaque receipt. */
export function assertCanvasFlowFragmentArtifact(
  value: unknown,
  flowId?: string,
): asserts value is CanvasFlowFragmentArtifact {
  if (
    value === null ||
    typeof value !== "object" ||
    !fragments.has(value as CanvasFlowFragmentArtifact)
  ) {
    throw new TypeError("Canvas flow fragment is not owned by Render Kernel");
  }
  if (
    flowId !== undefined &&
    (value as CanvasFlowFragmentArtifact).flowId !== flowId
  ) {
    throw new TypeError(
      "Canvas flow fragment belongs to a different source flow",
    );
  }
}

/** Kernel-private layout/source receipt consumed by Scene. */
export function getCanvasFlowFragmentData(
  artifact: CanvasFlowFragmentArtifact,
): CanvasFlowFragmentData {
  assertCanvasFlowFragmentArtifact(artifact);
  return fragments.get(artifact)!;
}
