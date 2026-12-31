import { HeadingNode, QuoteNode } from "@lexical/rich-text";
import {
  type ElementNode,
  LineBreakNode,
  ParagraphNode,
  TabNode,
  TextNode,
} from "lexical";

import { defineCanvasNodeAdapter } from "../../extension/canvas-node-adapter.js";
import type {
  CanvasBlockParagraphStyle,
  CanvasBoxStyle,
} from "@soeditor/render-kernel";

export const LEXICAL_ELEMENT_INDENT_STEP_PX = 40;

const BUILT_IN_INDENTABLE_BLOCK_ADAPTER_IDS = new Set([
  "@soeditor/core/ParagraphNode",
  "@soeditor/core/HeadingNode",
  "@soeditor/core/QuoteNode",
]);

export function isBuiltInIndentableBlockAdapter(adapterId: string): boolean {
  return BUILT_IN_INDENTABLE_BLOCK_ADAPTER_IDS.has(adapterId);
}

export function builtInElementIndentBoxStyle(
  node: ElementNode,
): CanvasBoxStyle | undefined {
  const indent = node.getIndent();
  if (!Number.isFinite(indent) || indent <= 0) {
    return undefined;
  }
  const inset = indent * LEXICAL_ELEMENT_INDENT_STEP_PX;
  const padding =
    node.getDirection() === "rtl"
      ? { top: 0, right: inset, bottom: 0, left: 0 }
      : { top: 0, right: 0, bottom: 0, left: inset };
  return Object.freeze({
    padding: Object.freeze(padding),
  });
}

function paragraphStyleFor(
  node: ElementNode,
): CanvasBlockParagraphStyle | undefined {
  const textAlign = node.getFormatType();
  const textDirection = node.getDirection();
  if (textAlign === "" && textDirection === null) {
    return undefined;
  }
  return Object.freeze({
    ...(textAlign === "" ? {} : { textAlign }),
    ...(textDirection === null ? {} : { textDirection }),
  });
}

const HEADING_FONT_SIZE_SCALE = Object.freeze({
  h1: 2,
  h2: 1.5,
  h3: 1.25,
  h4: 1.125,
  h5: 1,
  h6: 0.875,
});

const TextCanvasNodeAdapter = defineCanvasNodeAdapter({
  id: "@soeditor/core/TextNode",
  node: TextNode,
  editing: "text",
  project(node, context) {
    return context.text(node);
  },
});

const TabCanvasNodeAdapter = defineCanvasNodeAdapter({
  id: "@soeditor/core/TabNode",
  node: TabNode,
  editing: "text",
  project(node, context) {
    return context.text(node);
  },
});

const LineBreakCanvasNodeAdapter = defineCanvasNodeAdapter({
  id: "@soeditor/core/LineBreakNode",
  node: LineBreakNode,
  editing: "text",
  project(node) {
    return Object.freeze({
      kind: "line-break" as const,
      key: node.getKey(),
    });
  },
});

const ParagraphCanvasNodeAdapter = defineCanvasNodeAdapter({
  id: "@soeditor/core/ParagraphNode",
  node: ParagraphNode,
  editing: "text",
  project(node, context) {
    const paragraphStyle = paragraphStyleFor(node);
    return context.block(node, {
      blockType: "paragraph",
      ...(paragraphStyle === undefined ? {} : { paragraphStyle }),
    });
  },
});

const HeadingCanvasNodeAdapter = defineCanvasNodeAdapter({
  id: "@soeditor/core/HeadingNode",
  node: HeadingNode,
  editing: "text",
  project(node, context) {
    const paragraphStyle = paragraphStyleFor(node);
    return context.block(node, {
      blockType: `heading:${node.getTag()}`,
      textStyle: Object.freeze({
        fontWeight: "bold",
        fontSizeScale: HEADING_FONT_SIZE_SCALE[node.getTag()],
      }),
      ...(paragraphStyle === undefined ? {} : { paragraphStyle }),
    });
  },
});

const QuoteCanvasNodeAdapter = defineCanvasNodeAdapter({
  id: "@soeditor/core/QuoteNode",
  node: QuoteNode,
  editing: "text",
  project(node, context) {
    const paragraphStyle = paragraphStyleFor(node);
    return context.block(node, {
      blockType: "quote",
      textStyle: Object.freeze({ fontStyle: "italic" }),
      ...(paragraphStyle === undefined ? {} : { paragraphStyle }),
    });
  },
});

export const BUILT_IN_CANVAS_NODE_ADAPTERS = Object.freeze([
  TextCanvasNodeAdapter,
  TabCanvasNodeAdapter,
  LineBreakCanvasNodeAdapter,
  ParagraphCanvasNodeAdapter,
  HeadingCanvasNodeAdapter,
  QuoteCanvasNodeAdapter,
]);
