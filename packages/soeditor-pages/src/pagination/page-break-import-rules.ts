import { defineImportRule, sel } from "@lexical/html";

import {
  $createPageBreakNode,
  PAGE_BREAK_DOM_ATTRIBUTE,
} from "./page-break-node.js";

export const PageBreakImportRules = Object.freeze([
  defineImportRule({
    name: "@soeditor/pages/page-break-span",
    match: sel.tag("span").attr(PAGE_BREAK_DOM_ATTRIBUTE, true),
    $import: () => [$createPageBreakNode()],
  }),
  defineImportRule({
    name: "@soeditor/pages/page-break",
    match: sel.tag("br").attr(PAGE_BREAK_DOM_ATTRIBUTE, true),
    $import: () => [$createPageBreakNode()],
  }),
]);
