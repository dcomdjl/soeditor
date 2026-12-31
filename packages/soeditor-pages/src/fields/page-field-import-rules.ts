import { defineImportRule, sel } from "@lexical/html";

import {
  PAGE_FIELD_DOM_ATTRIBUTE,
  pageFieldDefinitionFromDOM,
} from "./page-field-dom.js";
import { $createPageFieldNode } from "./page-field-node.js";

export const PageFieldImportRules = Object.freeze([
  defineImportRule({
    name: "@soeditor/pages/page-field",
    match: sel.tag("span").attr(PAGE_FIELD_DOM_ATTRIBUTE, true),
    $import: (_context, element) => {
      const definition = pageFieldDefinitionFromDOM(element);
      return definition === null ? [] : [$createPageFieldNode(definition)];
    },
  }),
]);
