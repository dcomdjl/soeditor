import type { EditorThemeClasses } from "lexical";

export const SOEDITOR_LIST_DOM_CLASS_NAMES = Object.freeze({
  unordered: "soeditor-list-ul",
  ordered: "soeditor-list-ol",
  item: "soeditor-list-item",
  checklist: "soeditor-list-check",
  itemChecked: "soeditor-list-item-checked",
  itemUnchecked: "soeditor-list-item-unchecked",
  nestedList: "soeditor-list-nested",
  nestedItem: "soeditor-list-nested-item",
});

/** Return a fresh theme because Lexical may attach internal caches to it. */
export function createListDomTheme(): EditorThemeClasses {
  return {
    list: {
      ul: SOEDITOR_LIST_DOM_CLASS_NAMES.unordered,
      // Lexical cycles by total list depth and removes old depth classes by
      // their built-in ul{index} names when an existing list moves.
      ulDepth: ["ul0", "ul1", "ul2"],
      ol: SOEDITOR_LIST_DOM_CLASS_NAMES.ordered,
      checklist: SOEDITOR_LIST_DOM_CLASS_NAMES.checklist,
      listitem: SOEDITOR_LIST_DOM_CLASS_NAMES.item,
      listitemChecked: SOEDITOR_LIST_DOM_CLASS_NAMES.itemChecked,
      listitemUnchecked: SOEDITOR_LIST_DOM_CLASS_NAMES.itemUnchecked,
      nested: {
        list: SOEDITOR_LIST_DOM_CLASS_NAMES.nestedList,
        listitem: SOEDITOR_LIST_DOM_CLASS_NAMES.nestedItem,
      },
    },
  };
}
