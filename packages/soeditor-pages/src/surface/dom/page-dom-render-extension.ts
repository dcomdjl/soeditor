import { DOMRenderExtension, domOverride } from "@lexical/html";
import { configExtension, type AnyLexicalExtensionArgument } from "lexical";

import {
  PAGE_DOM_ATTRIBUTES,
  pageContentElement,
  pageSlotTargetElement,
} from "../../document/dom.js";
import { PageSectionNode } from "../../document/page-section-node.js";

/**
 * Redirects PageSectionNode DOM slot mounting into the Pages-owned shell: the
 * section body mounts into the content element while each named header/footer
 * story mounts into its fixed variant slot inside the region strip.
 */
export const PageDOMRenderExtension: AnyLexicalExtensionArgument =
  configExtension(DOMRenderExtension, {
    overrides: [
      domOverride([PageSectionNode], {
        $getDOMSlot(_node, hostDOM, $next) {
          // Lexical also asks the host's DOM-slot hook for each named-slot
          // container while mounting that isolated subtree. Only redirect the
          // real PageSectionNode shell; a [data-lexical-slot] container keeps its own
          // default slot.
          return hostDOM.hasAttribute(PAGE_DOM_ATTRIBUTES.page)
            ? $next().withElement(pageContentElement(hostDOM))
            : $next();
        },
        $getSlotTargetElement(_node, slotName, hostDOM, $next) {
          return pageSlotTargetElement(hostDOM, slotName) ?? $next();
        },
      }),
    ],
  });
