import type { LexicalNode } from "lexical";

import type { CanvasNodeAdapter } from "../runtime/projection/types.js";

/** Type-inference helper that snapshots the adapter's immutable declaration. */
export function defineCanvasNodeAdapter<TNode extends LexicalNode>(
  adapter: CanvasNodeAdapter<TNode>,
): CanvasNodeAdapter<TNode> {
  return Object.freeze({ ...adapter });
}
