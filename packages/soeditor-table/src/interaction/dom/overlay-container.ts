export interface TableDomMountOptions {
  /** Host-owned overlay outside the editable root, in the same document. */
  readonly container: HTMLElement;
}

/** Every DOM mount uses the host-owned explicit overlay container. */
export function resolveTableOverlayContainer(
  root: HTMLElement,
  options: TableDomMountOptions,
): HTMLElement {
  const container = options.container;
  if (
    container == null ||
    container.ownerDocument !== root.ownerDocument ||
    !container.isConnected ||
    root.contains(container)
  ) {
    throw new Error(
      "Table overlay requires a connected container outside the editor root in the same document",
    );
  }
  return container;
}
