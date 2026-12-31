import type { NodeKey } from "lexical";

import {
  type ReadonlyLayoutRect,
  type TableDomAxisSegment,
} from "../../presentation/dom/geometry.js";
import {
  resolveTableDomDatasetTarget,
  setDomRect,
} from "../dom/overlay-view.js";
import type { TableControlsPlan } from "./plan.js";
import type { TableControlsSnapshot } from "./model.js";

export const SOEDITOR_TABLE_CONTROLS_DOM_CLASS_NAMES = Object.freeze({
  portal: "soeditor-table-controls",
  columnRail: "soeditor-table-controls-column-rail",
  rowRail: "soeditor-table-controls-row-rail",
  segment: "soeditor-table-controls-segment",
  addButton: "soeditor-table-controls-add-button",
});

export interface PortalElements {
  readonly root: HTMLDivElement;
  readonly columnRail: HTMLDivElement;
  readonly rowRail: HTMLDivElement;
  readonly addColumnButton: HTMLButtonElement;
  readonly addRowButton: HTMLButtonElement;
}

type TableControlAxis = "column" | "row";

const INHERITED_THEME_PROPERTIES = [
  "--soeditor-table-accent",
  "--soeditor-table-border",
  "--soeditor-table-border-strong",
  "--soeditor-table-hover-tint",
  "--soeditor-table-selection-tint",
  "--soeditor-table-surface",
  "--soeditor-table-focus-ring",
] as const;

export function ensurePortal(
  rootElement: HTMLElement,
  current: PortalElements | null,
  container: HTMLElement,
): PortalElements {
  if (current !== null) {
    return current;
  }
  const ownerDocument = rootElement.ownerDocument;
  const portalRoot = ownerDocument.createElement("div");
  portalRoot.className = SOEDITOR_TABLE_CONTROLS_DOM_CLASS_NAMES.portal;
  portalRoot.dataset.soeditorTableControls = "true";
  portalRoot.hidden = true;

  const columnRail = ownerDocument.createElement("div");
  columnRail.className = SOEDITOR_TABLE_CONTROLS_DOM_CLASS_NAMES.columnRail;
  columnRail.dataset.controlRail = "column";
  columnRail.setAttribute("role", "toolbar");
  columnRail.setAttribute("aria-label", "表格列控制");

  const rowRail = ownerDocument.createElement("div");
  rowRail.className = SOEDITOR_TABLE_CONTROLS_DOM_CLASS_NAMES.rowRail;
  rowRail.dataset.controlRail = "row";
  rowRail.setAttribute("role", "toolbar");
  rowRail.setAttribute("aria-label", "表格行控制");

  const addColumnButton = createAddButton(
    ownerDocument,
    "column",
    "在表格末尾增加一列",
  );
  const addRowButton = createAddButton(
    ownerDocument,
    "row",
    "在表格末尾增加一行",
  );
  portalRoot.append(columnRail, rowRail, addColumnButton, addRowButton);
  container.append(portalRoot);
  return {
    root: portalRoot,
    columnRail,
    rowRail,
    addColumnButton,
    addRowButton,
  };
}

function createAddButton(
  ownerDocument: Document,
  axis: TableControlAxis,
  label: string,
): HTMLButtonElement {
  const button = ownerDocument.createElement("button");
  button.type = "button";
  button.className = SOEDITOR_TABLE_CONTROLS_DOM_CLASS_NAMES.addButton;
  button.dataset.addAxis = axis;
  button.setAttribute("aria-label", label);
  button.title = label;
  return button;
}

export function renderSegments(
  rail: HTMLDivElement,
  axis: TableControlAxis,
  segments: readonly TableDomAxisSegment[],
  origin: number,
  snapshot: TableControlsSnapshot,
  editable: boolean,
  interactionAvailable: boolean,
  preserveTrackFocus: boolean,
): void {
  const activeElement = rail.ownerDocument.activeElement;
  const focusedIndex =
    activeElement !== null &&
    rail.contains(activeElement) &&
    "dataset" in activeElement
      ? (activeElement as HTMLElement).dataset.controlIndex
      : undefined;
  const ownerDocument = rail.ownerDocument;
  const fragment = ownerDocument.createDocumentFragment();
  const activeStart =
    axis === "column" ? snapshot.focusColumn : snapshot.focusRow;
  const activeSpan = axis === "column" ? snapshot.columnSpan : snapshot.rowSpan;
  const itemCount =
    axis === "column" ? snapshot.columnCount : snapshot.rowCount;
  const movable =
    interactionAvailable && editable && snapshot.simpleTable && itemCount > 1;
  for (const segment of segments) {
    const button = ownerDocument.createElement("button");
    button.type = "button";
    button.className = SOEDITOR_TABLE_CONTROLS_DOM_CLASS_NAMES.segment;
    button.dataset.controlAxis = axis;
    button.dataset.controlIndex = String(segment.index);
    button.dataset.cellKey = segment.cellKey;
    button.dataset.movable = String(movable);
    button.disabled = !interactionAvailable;
    if (
      segment.index >= activeStart &&
      segment.index < activeStart + activeSpan
    ) {
      button.dataset.active = "true";
    }
    if (!snapshot.simpleTable) {
      button.dataset.moveDisabled = "merged-table";
    }
    button.tabIndex = interactionAvailable && editable ? 0 : -1;
    button.setAttribute(
      "aria-label",
      axis === "column"
        ? `${movable ? "聚焦或拖动" : "聚焦"}第 ${segment.index + 1} 列`
        : `${movable ? "聚焦或拖动" : "聚焦"}第 ${segment.index + 1} 行`,
    );
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.active === "true"),
    );
    if (axis === "column") {
      button.style.left = `${segment.start - origin}px`;
      button.style.width = `${segment.size}px`;
    } else {
      button.style.top = `${segment.start - origin}px`;
      button.style.height = `${segment.size}px`;
    }
    fragment.append(button);
  }
  rail.replaceChildren(fragment);
  if (
    focusedIndex !== undefined &&
    interactionAvailable &&
    editable &&
    preserveTrackFocus
  ) {
    rail
      .querySelector<HTMLButtonElement>(
        `[data-control-index="${focusedIndex}"]`,
      )
      ?.focus({ preventScroll: true });
  }
}

export function positionPortal(
  portal: PortalElements,
  visibleTableRect: ReadonlyLayoutRect,
  config: TableControlsPlan,
): void {
  const railTop = visibleTableRect.top - config.railGap - config.railSize;
  const railLeft = visibleTableRect.right + config.railGap;
  setDomRect(portal.columnRail, {
    left: visibleTableRect.left,
    top: railTop,
    width: visibleTableRect.width,
    height: config.railSize,
  });
  setDomRect(portal.rowRail, {
    left: railLeft,
    top: visibleTableRect.top,
    width: config.railSize,
    height: visibleTableRect.height,
  });
  setDomRect(portal.addColumnButton, {
    left: railLeft + (config.railSize - config.addButtonSize) / 2,
    top: railTop + (config.railSize - config.addButtonSize) / 2,
    width: config.addButtonSize,
    height: config.addButtonSize,
  });
  setDomRect(portal.addRowButton, {
    left: railLeft + (config.railSize - config.addButtonSize) / 2,
    top: visibleTableRect.bottom + config.railGap,
    width: config.addButtonSize,
    height: config.addButtonSize,
  });
}

export interface TableControlSegmentTarget {
  readonly element: HTMLButtonElement;
  readonly axis: TableControlAxis;
  readonly trackIndex: number;
  readonly cellKey: NodeKey;
}

export function getControlSegment(
  target: EventTarget | null,
): TableControlSegmentTarget | null {
  const resolved = resolveTableDomDatasetTarget(target, {
    selector: "[data-control-axis][data-control-index][data-cell-key]",
    axisAttribute: "controlAxis",
    indexAttribute: "controlIndex",
    keyAttribute: "cellKey",
  });
  return resolved === null
    ? null
    : {
        element: resolved.element as HTMLButtonElement,
        axis: resolved.axis,
        trackIndex: resolved.trackIndex,
        cellKey: resolved.key,
      };
}

export function copyThemeProperties(
  rootElement: HTMLElement,
  portalElement: HTMLElement,
): void {
  const view = rootElement.ownerDocument.defaultView;
  if (view === null) {
    return;
  }
  const computed = view.getComputedStyle(rootElement);
  for (const property of INHERITED_THEME_PROPERTIES) {
    const value = computed.getPropertyValue(property);
    if (value.trim() === "") {
      portalElement.style.removeProperty(property);
    } else {
      portalElement.style.setProperty(property, value);
    }
  }
}

export function setPortalTableKey(
  portal: PortalElements,
  tableKey: NodeKey,
): void {
  portal.addColumnButton.dataset.tableKey = tableKey;
  portal.addRowButton.dataset.tableKey = tableKey;
}
