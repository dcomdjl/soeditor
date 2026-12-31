/**
 * Observe direct child lists along the composed ancestry. The returned filter
 * ignores unrelated sibling changes and re-arms only when a chain link moved.
 * The host itself can also have owned children (such as input controls).
 */
export function observeSurfaceOwnershipChain(
  observer: MutationObserver,
  host: HTMLElement,
): (records: readonly MutationRecord[]) => boolean {
  const ownerWindow = host.ownerDocument.defaultView;
  const parents = new Map<Node, Node | null>();
  const parent = (node: Node) =>
    node.parentNode ?? resolveShadowRootHost(node, ownerWindow);
  const arm = () => {
    observer.disconnect();
    parents.clear();
    let node: Node | null = host;
    while (node !== null && !parents.has(node)) {
      const next = parent(node);
      parents.set(node, next);
      observer.observe(node, { childList: true });
      node = next;
    }
  };
  arm();
  return (records) => {
    let inspect = false;
    for (const record of records) {
      if (record.target === host && record.removedNodes.length > 0)
        inspect = true;
      for (const removed of record.removedNodes) {
        if (!parents.has(removed)) continue;
        if (parents.get(removed) !== parent(removed)) {
          arm();
          return true;
        }
      }
    }
    return inspect;
  };
}

function resolveShadowRootHost(
  boundary: Node,
  ownerWindow: (Window & typeof globalThis) | null,
): Node | null {
  const ShadowRootConstructor = ownerWindow?.ShadowRoot;
  if (
    ShadowRootConstructor !== undefined &&
    boundary instanceof ShadowRootConstructor
  ) {
    return (boundary as ShadowRoot).host;
  }
  if (
    boundary.nodeType === 11 &&
    "host" in boundary &&
    boundary.host !== null &&
    typeof boundary.host === "object"
  ) {
    return boundary.host as Node;
  }
  return null;
}
