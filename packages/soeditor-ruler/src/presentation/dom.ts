import { DOMRenderExtension, domOverride } from "@lexical/html";
import {
  configExtension,
  type AnyLexicalExtensionArgument,
  type ElementNode,
} from "lexical";

import { $getRulerBlockFormat } from "../model/block-format.js";
import { $isRulerBlockTarget } from "../model/block-target.js";

export const RulerDOMRenderExtension: AnyLexicalExtensionArgument =
  configExtension(DOMRenderExtension, {
    overrides: [
      domOverride<ElementNode>([$isRulerBlockTarget], {
        $decorateDOM(node, _previous, dom) {
          applyRulerBlockFormatToDOM(node, dom);
        },
        $exportDOM(node, $next) {
          const output = $next();
          if (isHTMLElement(output.element)) {
            applyRulerBlockFormatToDOM(node, output.element);
          }
          return output;
        },
      }),
    ],
  });

export function applyRulerBlockFormatToDOM(
  node: ElementNode,
  dom: HTMLElement,
): void {
  const format = $getRulerBlockFormat(node);
  dom.style.marginInlineStart =
    format.startIndent === 0 ? "" : `${format.startIndent}px`;
  dom.style.textIndent =
    format.firstLineIndent === 0 ? "" : `${format.firstLineIndent}px`;
  dom.style.marginInlineEnd =
    format.endIndent === 0 ? "" : `${format.endIndent}px`;
}

function isHTMLElement(value: unknown): value is HTMLElement {
  return (
    typeof value === "object" &&
    value !== null &&
    "nodeType" in value &&
    value.nodeType === 1 &&
    "style" in value &&
    "setAttribute" in value &&
    "removeAttribute" in value
  );
}
