import type { NodeKey } from "lexical";

import {
  type ReadonlyLayoutRect,
  type TableDomAxisSegment,
} from "../../presentation/dom/geometry.js";
import {
  resolveTableDomDatasetTarget,
  setDomRect,
} from "../dom/overlay-view.js";
import type { TableResizePlan } from "./plan.js";

type TableResizeAxis = "column" | "row";

export const SOEDITOR_TABLE_RESIZE_DOM_CLASS_NAMES = Object.freeze({
  portal: "soeditor-table-resize-overlay",
  handles: "soeditor-table-resize-handles",
  handle: "soeditor-table-resize-handle",
  guide: "soeditor-table-resize-guide",
});

export interface TableResizePortal {
  readonly root: HTMLDivElement;
  readonly handles: HTMLDivElement;
  readonly guide: HTMLDivElement;
}

export interface TableResizeHandleTarget {
  readonly element: HTMLElement;
  readonly tableKey: NodeKey;
  readonly axis: TableResizeAxis;
  readonly trackIndex: number;
}

export function ensureTableResizePortal(
  rootElement: HTMLElement,
  current: TableResizePortal | null,
  container: HTMLElement,
): TableResizePortal {
  if (current !== null) {
    return current;
  }
  const ownerDocument = rootElement.ownerDocument;
  const portalRoot = ownerDocument.createElement("div");
  portalRoot.className = SOEDITOR_TABLE_RESIZE_DOM_CLASS_NAMES.portal;
  portalRoot.dataset.soeditorTableResize = "true";
  portalRoot.setAttribute("aria-hidden", "true");
  portalRoot.hidden = true;

  const handles = ownerDocument.createElement("div");
  handles.className = SOEDITOR_TABLE_RESIZE_DOM_CLASS_NAMES.handles;
  const guide = ownerDocument.createElement("div");
  guide.className = SOEDITOR_TABLE_RESIZE_DOM_CLASS_NAMES.guide;
  guide.hidden = true;
  portalRoot.append(handles, guide);
  container.append(portalRoot);
  return Object.freeze({ root: portalRoot, handles, guide });
}

export function renderTableResizeHandles(
  portal: TableResizePortal,
  input: {
    readonly tableKey: NodeKey;
    readonly columns: readonly TableDomAxisSegment[];
    readonly rows: readonly TableDomAxisSegment[];
    readonly viewport: ReadonlyLayoutRect;
    readonly plan: TableResizePlan;
  },
): void {
  const ownerDocument = portal.root.ownerDocument;
  const fragment = ownerDocument.createDocumentFragment();
  const halfHandle = input.plan.handleSize / 2;

  // Rows are inserted first so a column handle wins an exact corner tie, the
  // same tie-break order used by Core's block-grid boundary hit-test.
  for (const segment of input.rows) {
    const boundary = segment.start + segment.size;
    if (
      boundary + halfHandle <= input.viewport.top ||
      boundary - halfHandle >= input.viewport.bottom
    ) {
      continue;
    }
    fragment.append(
      createHandle(ownerDocument, {
        tableKey: input.tableKey,
        axis: "row",
        trackIndex: segment.index,
        left: input.viewport.left,
        top: boundary - halfHandle,
        width: input.viewport.width,
        height: input.plan.handleSize,
      }),
    );
  }
  for (const segment of input.columns) {
    const boundary = segment.start + segment.size;
    if (
      boundary + halfHandle <= input.viewport.left ||
      boundary - halfHandle >= input.viewport.right
    ) {
      continue;
    }
    fragment.append(
      createHandle(ownerDocument, {
        tableKey: input.tableKey,
        axis: "column",
        trackIndex: segment.index,
        left: boundary - halfHandle,
        top: input.viewport.top,
        width: input.plan.handleSize,
        height: input.viewport.height,
      }),
    );
  }

  portal.handles.replaceChildren(fragment);
  portal.root.style.setProperty(
    "--soeditor-table-resize-guide-color",
    input.plan.guide.color,
  );
  portal.root.hidden = false;
}

export function positionTableResizeGuide(
  portal: TableResizePortal,
  input: {
    readonly axis: TableResizeAxis;
    readonly boundary: number;
    readonly viewport: ReadonlyLayoutRect;
    readonly size: number;
  },
): void {
  const halfGuide = input.size / 2;
  setDomRect(
    portal.guide,
    input.axis === "column"
      ? {
          left: input.boundary - halfGuide,
          top: input.viewport.top,
          width: input.size,
          height: input.viewport.height,
        }
      : {
          left: input.viewport.left,
          top: input.boundary - halfGuide,
          width: input.viewport.width,
          height: input.size,
        },
  );
  portal.guide.dataset.resizeAxis = input.axis;
  portal.guide.hidden = false;
  portal.root.dataset.dragging = input.axis;
}

export function hideTableResizeGuide(portal: TableResizePortal | null): void {
  if (portal === null) {
    return;
  }
  portal.guide.hidden = true;
  delete portal.guide.dataset.resizeAxis;
  delete portal.root.dataset.dragging;
}

export function hideTableResizePortal(portal: TableResizePortal | null): void {
  if (portal === null) {
    return;
  }
  hideTableResizeGuide(portal);
  portal.root.hidden = true;
  portal.handles.replaceChildren();
}

export function getTableResizeHandleTarget(
  target: EventTarget | null,
): TableResizeHandleTarget | null {
  const resolved = resolveTableDomDatasetTarget(target, {
    selector: "[data-resize-axis][data-track-index][data-table-key]",
    axisAttribute: "resizeAxis",
    indexAttribute: "trackIndex",
    keyAttribute: "tableKey",
  });
  return resolved === null
    ? null
    : {
        element: resolved.element,
        tableKey: resolved.key,
        axis: resolved.axis,
        trackIndex: resolved.trackIndex,
      };
}

function createHandle(
  ownerDocument: Document,
  input: {
    readonly tableKey: NodeKey;
    readonly axis: TableResizeAxis;
    readonly trackIndex: number;
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
): HTMLDivElement {
  const handle = ownerDocument.createElement("div");
  handle.className = SOEDITOR_TABLE_RESIZE_DOM_CLASS_NAMES.handle;
  handle.dataset.tableKey = input.tableKey;
  handle.dataset.resizeAxis = input.axis;
  handle.dataset.trackIndex = String(input.trackIndex);
  setDomRect(handle, input);
  return handle;
}
