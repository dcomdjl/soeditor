/**
 * Register the viewport events that invalidate fixed-position Table portals.
 * Product controllers decide what invalidation means and own all state.
 */
export function registerDomViewportInvalidation(
  view: Window,
  onInvalidated: () => void,
): () => void {
  view.addEventListener("resize", onInvalidated);
  view.addEventListener("scroll", onInvalidated, true);
  return () => {
    view.removeEventListener("resize", onInvalidated);
    view.removeEventListener("scroll", onInvalidated, true);
  };
}
