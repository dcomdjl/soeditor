import type { ElementNode } from "lexical";

import type { CanvasBlockBoxStyleResolver } from "../runtime/projection/types.js";

/** Type-inference helper that snapshots a block-box resolver declaration. */
export function defineCanvasBlockBoxStyleResolver<TNode extends ElementNode>(
  resolver: CanvasBlockBoxStyleResolver<TNode>,
): CanvasBlockBoxStyleResolver<TNode> {
  return Object.freeze({ ...resolver });
}
