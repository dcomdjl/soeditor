import { SOEDITOR_LINE_HEIGHT_CSS_VARIABLE } from "@soeditor/core/surface";

/** Root marker scoping the whole-pixel line-height rule to owned DOM roots. */
export const DOM_LINE_HEIGHT_GRID_ATTRIBUTE = "data-soeditor-line-height-grid";

/**
 * SkParagraph rounds every line advance to whole pixels (round half up for
 * positive values). Resolve each flow element's line-height from the shared
 * host multiplier and round it identically with CSS `round(nearest, …, 1px)`,
 * so DOM line boxes — block struts, smaller and larger inline runs alike —
 * advance by the same whole pixels as Canvas lines.
 *
 * `:where()` keeps zero specificity: product rules that own a line-height
 * still win. Without the host variable the declaration is invalid at
 * computed-value time and line-height keeps inheriting as before.
 */
const LINE_HEIGHT_GRID_RULE =
  `:where([${DOM_LINE_HEIGHT_GRID_ATTRIBUTE}] *) { ` +
  `line-height: round(nearest, calc(var(${SOEDITOR_LINE_HEIGHT_CSS_VARIABLE}) * 1em), 1px); }`;

type StyleScope = Document | ShadowRoot;

const installed = new WeakMap<
  StyleScope,
  { readonly sheet: CSSStyleSheet; count: number }
>();

/**
 * Adopt the shared rule into the root's document/shadow scope while at least
 * one DOM Surface root in that scope is attached. Environments without
 * constructable stylesheets keep their native line-height.
 */
export function attachDomLineHeightGrid(root: HTMLElement): () => void {
  const scope = root.getRootNode() as StyleScope;
  const view = root.ownerDocument.defaultView;
  if (
    view === null ||
    !("adoptedStyleSheets" in scope) ||
    typeof view.CSSStyleSheet?.prototype.replaceSync !== "function"
  ) {
    return () => {};
  }
  let entry = installed.get(scope);
  if (entry === undefined) {
    const sheet = new view.CSSStyleSheet();
    sheet.replaceSync(LINE_HEIGHT_GRID_RULE);
    scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
    entry = { sheet, count: 0 };
    installed.set(scope, entry);
  }
  entry.count += 1;
  const owned = entry;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    owned.count -= 1;
    if (owned.count > 0) return;
    installed.delete(scope);
    scope.adoptedStyleSheets = scope.adoptedStyleSheets.filter(
      (sheet) => sheet !== owned.sheet,
    );
  };
}
