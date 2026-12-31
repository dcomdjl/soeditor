import type { EditorThemeClasses } from "lexical";

export const SOEDITOR_LINK_DOM_CLASS_NAME = "soeditor-link";

/** Return a fresh theme because Lexical may attach internal caches to it. */
export function createLinkDomTheme(): EditorThemeClasses {
  return {
    link: SOEDITOR_LINK_DOM_CLASS_NAME,
  };
}
