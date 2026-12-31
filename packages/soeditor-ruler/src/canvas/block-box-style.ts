import { type ElementNode, type Klass, type LexicalEditor } from "lexical";

import {
  defineCanvasBlockBoxStyleResolver,
  type CanvasBlockBoxStyleResolver,
  type CanvasBoxStyle,
  type CanvasSurfaceExtensionOutput,
} from "@soeditor/surface-canvas/extension";

import { $getRulerBlockFormat } from "../model/block-format.js";
import {
  $getRulerBlockDirection,
  RULER_BLOCK_NODE_CLASSES,
} from "../model/block-target.js";

export function registerRulerCanvasBlockBoxStyles(
  editor: LexicalEditor,
  canvas: CanvasSurfaceExtensionOutput,
): () => void {
  const unregister = RULER_BLOCK_NODE_CLASSES.filter((node) =>
    editor.hasNodes([node]),
  ).map((node) =>
    canvas.registerBlockBoxStyleResolver(
      createRulerBlockBoxStyleResolver(node),
    ),
  );
  return () => {
    const errors: unknown[] = [];
    for (let index = unregister.length - 1; index >= 0; index -= 1) {
      try {
        unregister[index]!();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, "Ruler Canvas block-box cleanup failed");
    }
  };
}

function createRulerBlockBoxStyleResolver<TNode extends ElementNode>(
  node: Klass<TNode>,
): CanvasBlockBoxStyleResolver<TNode> {
  return defineCanvasBlockBoxStyleResolver({
    id: `@soeditor/ruler/${node.getType()}`,
    node,
    resolve(target) {
      const format = $getRulerBlockFormat(target);
      if (format.firstLineIndent !== 0) {
        throw new Error(
          "Canvas SkParagraph does not support authoritative first-line or hanging indent geometry",
        );
      }
      const lexicalIndent = target.getIndent();
      const indentInset =
        Number.isFinite(lexicalIndent) && lexicalIndent > 0
          ? lexicalIndent * 40
          : 0;
      if (
        format.startIndent === 0 &&
        format.endIndent === 0 &&
        indentInset === 0
      ) {
        return undefined;
      }
      const direction = $getRulerBlockDirection(target);
      const hasMargin = format.startIndent !== 0 || format.endIndent !== 0;
      const margin =
        direction === "rtl"
          ? {
              top: 0,
              right: format.startIndent,
              bottom: 0,
              left: format.endIndent,
            }
          : {
              top: 0,
              right: format.endIndent,
              bottom: 0,
              left: format.startIndent,
            };
      const padding =
        direction === "rtl"
          ? { top: 0, right: indentInset, bottom: 0, left: 0 }
          : { top: 0, right: 0, bottom: 0, left: indentInset };
      return Object.freeze({
        ...(hasMargin ? { margin: Object.freeze(margin) } : {}),
        ...(indentInset > 0 ? { padding: Object.freeze(padding) } : {}),
      }) satisfies CanvasBoxStyle;
    },
  });
}
