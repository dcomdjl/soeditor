import type { EditorState, LexicalEditor } from "lexical";

import type {
  LayoutRect,
  CanvasBlockGridControlAxis,
  CanvasBlockGridControlsConfig,
  CanvasBlockGridControlsPayload,
} from "@soeditor/render-kernel";
import type {
  CanvasSurfaceGestureArbiter,
  CanvasSurfaceGestureCancelReason,
  CanvasSurfaceGestureReceipt,
} from "../interaction/surface-gesture-arbiter.js";

export const BLOCK_GRID_CONTROLS_DOM_CLASS_NAMES = Object.freeze({
  portal: "soeditor-block-grid-controls",
  columnRail: "soeditor-block-grid-controls-column-rail",
  rowRail: "soeditor-block-grid-controls-row-rail",
  segment: "soeditor-block-grid-controls-segment",
  addButton: "soeditor-block-grid-controls-add-button",
});

interface BlockGridControlsDomSegment {
  readonly axis: CanvasBlockGridControlAxis;
  readonly index: number;
  readonly cellKey: string;
  readonly rect: LayoutRect;
  readonly active: boolean;
}

interface BlockGridControlsDomAppendButton {
  readonly axis: CanvasBlockGridControlAxis;
  readonly rect: LayoutRect;
}

/**
 * One accepted, disposable native-DOM presentation of generic block-grid
 * controls. Geometry is expressed in unzoomed Canvas document coordinates.
 */
export interface BlockGridControlsDomOverlayView {
  readonly authority: object;
  readonly editorState: EditorState;
  readonly gridKey: string;
  readonly config: CanvasBlockGridControlsConfig;
  readonly editable: boolean;
  readonly zoom: number;
  /** Complete grid track counts, independent of placement/viewport clipping. */
  readonly trackCounts: Readonly<Record<CanvasBlockGridControlAxis, number>>;
  readonly columnRail: LayoutRect;
  readonly rowRail: LayoutRect;
  readonly segments: readonly BlockGridControlsDomSegment[];
  readonly appendButtons: readonly BlockGridControlsDomAppendButton[];
}

interface OverlayElements {
  readonly root: HTMLDivElement;
  readonly columnRail: HTMLDivElement;
  readonly rowRail: HTMLDivElement;
  readonly addColumnButton: HTMLButtonElement;
  readonly addRowButton: HTMLButtonElement;
}

interface DragSession {
  readonly view: BlockGridControlsDomOverlayView;
  readonly axis: CanvasBlockGridControlAxis;
  readonly pointerId: number;
  readonly cellKey: string;
  readonly fromIndex: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly movable: boolean;
  targetIndex: number;
  moved: boolean;
}

interface BlockGridControlsDomOverlay {
  render(view: BlockGridControlsDomOverlayView | null): void;
  dispose(): void;
}

/**
 * Render generic block-grid chrome as real DOM while keeping every durable
 * mutation behind the product-owned Lexical command carried by the projection.
 */
export function createBlockGridControlsDomOverlay(options: {
  readonly editor: LexicalEditor;
  readonly host: HTMLElement;
  readonly overlayRoot: HTMLElement;
  readonly isAuthorityCurrent: (authority: object) => boolean;
  /** Sole Surface authority shared by Canvas content and native overlays. */
  readonly gestureArbiter: CanvasSurfaceGestureArbiter;
  /**
   * Surface-owned transient interaction gate. In particular, a live IME
   * composition lease must keep native controls from moving selection or
   * dispatching a durable product command.
   */
  readonly canInteract: () => boolean;
  readonly focusCell: (
    view: BlockGridControlsDomOverlayView,
    cellKey: string,
  ) => boolean;
  readonly focusSurface: () => void;
  readonly onError: (error: unknown) => void;
}): BlockGridControlsDomOverlay {
  const elements = createElements(options.overlayRoot.ownerDocument);
  options.overlayRoot.append(elements.root);
  let currentView: BlockGridControlsDomOverlayView | null = null;
  let dragSession: DragSession | null = null;
  let dragGestureReceipt: CanvasSurfaceGestureReceipt | null = null;
  let dragCleanup = () => {};
  let disposed = false;

  const isCurrent = (view: BlockGridControlsDomOverlayView): boolean =>
    !disposed &&
    currentView === view &&
    options.isAuthorityCurrent(view.authority) &&
    options.editor.getEditorState() === view.editorState;

  const canInteract = (view: BlockGridControlsDomOverlayView): boolean =>
    isCurrent(view) &&
    options.canInteract() &&
    (dragGestureReceipt?.isCurrent() === true ||
      !options.gestureArbiter.hasActiveGesture());

  const dispatch = (
    view: BlockGridControlsDomOverlayView,
    payload: CanvasBlockGridControlsPayload,
  ): boolean => {
    if (!canInteract(view) || !view.editable) {
      return false;
    }
    const handled = options.editor.dispatchCommand(
      view.config.command,
      payload,
    );
    if (handled) {
      // Canvas has no Lexical DOM reconciliation tick. Flush the command update
      // before another native overlay event resolves the accepted authority.
      options.editor.read(() => undefined);
    }
    return handled;
  };

  const clearDropTarget = (): void => {
    for (const element of elements.root.querySelectorAll<HTMLElement>(
      "[data-drop-target]",
    )) {
      delete element.dataset.dropTarget;
    }
  };

  const markDropTarget = (
    axis: CanvasBlockGridControlAxis,
    index: number,
  ): void => {
    clearDropTarget();
    const rail = axis === "column" ? elements.columnRail : elements.rowRail;
    const target = rail.querySelector<HTMLElement>(
      `[data-control-index="${index}"]`,
    );
    if (target !== null) {
      target.dataset.dropTarget = "true";
    }
  };

  const resetDragState = (): DragSession | null => {
    const session = dragSession;
    dragSession = null;
    dragGestureReceipt = null;
    dragCleanup();
    dragCleanup = () => {};
    clearDropTarget();
    delete elements.root.dataset.dragging;
    return session;
  };

  const completeDrag = (): DragSession | null => {
    const receipt = dragGestureReceipt;
    const session = resetDragState();
    receipt?.complete();
    return session;
  };

  const cancelDrag = (reason: CanvasSurfaceGestureCancelReason): void => {
    const receipt = dragGestureReceipt;
    if (receipt?.isCurrent() === true) {
      receipt.cancel(reason);
      return;
    }
    resetDragState();
  };

  const focusCell = (
    view: BlockGridControlsDomOverlayView,
    cellKey: string,
  ): void => {
    if (canInteract(view) && options.focusCell(view, cellKey)) {
      options.focusSurface();
    }
  };

  const endDrag = (event: PointerEvent | null, cancelled: boolean): void => {
    const session = dragSession;
    if (
      session === null ||
      (event !== null && event.pointerId !== session.pointerId)
    ) {
      return;
    }
    if (cancelled) {
      cancelDrag("pointer-cancel");
      return;
    }
    const completed = completeDrag();
    if (completed === null || !isCurrent(completed.view)) {
      return;
    }
    if (
      completed.moved &&
      completed.movable &&
      completed.targetIndex !== completed.fromIndex &&
      dispatch(
        completed.view,
        Object.freeze({
          kind: "move" as const,
          gridKey: completed.view.gridKey,
          axis: completed.axis,
          sourceCellKey: completed.cellKey,
          fromIndex: completed.fromIndex,
          toIndex: completed.targetIndex,
        }),
      )
    ) {
      options.focusSurface();
      return;
    }
    focusCell(completed.view, completed.cellKey);
  };

  const onDragMove = (event: PointerEvent): void => {
    const session = dragSession;
    if (session === null || event.pointerId !== session.pointerId) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!canInteract(session.view)) {
      cancelDrag("authority-invalidated");
      return;
    }
    const distance = Math.hypot(
      event.clientX - session.startClientX,
      event.clientY - session.startClientY,
    );
    if (!session.moved && distance < session.view.config.dragThreshold) {
      return;
    }
    session.moved = true;
    if (!session.movable) {
      return;
    }
    const coordinate = clientCoordinateToDocument(
      options.host,
      session.view.zoom,
      session.axis,
      event,
    );
    session.targetIndex = nearestSegmentIndex(
      session.view.segments,
      session.axis,
      coordinate,
    );
    markDropTarget(session.axis, session.targetIndex);
  };

  const onControlPointerDown = (event: PointerEvent): void => {
    const view = currentView;
    const control = getControlSegment(event.target);
    if (
      event.button === 0 &&
      view !== null &&
      control !== null &&
      isCurrent(view) &&
      !canInteract(view)
    ) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (
      event.button !== 0 ||
      view === null ||
      control === null ||
      dragSession !== null ||
      !canInteract(view)
    ) {
      return;
    }
    const axis = control.dataset.controlAxis;
    const index = Number(control.dataset.controlIndex);
    const cellKey = control.dataset.cellKey;
    if (
      (axis !== "column" && axis !== "row") ||
      !Number.isSafeInteger(index) ||
      cellKey === undefined
    ) {
      return;
    }
    const gestureReceipt = options.gestureArbiter.tryBegin({
      kind: "block-grid-controls",
      pointerId: event.pointerId,
      onCancel: resetDragState,
    });
    if (gestureReceipt === null) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    dragGestureReceipt = gestureReceipt;
    dragSession = {
      view,
      axis,
      pointerId: event.pointerId,
      cellKey,
      fromIndex: index,
      startClientX: event.clientX,
      startClientY: event.clientY,
      movable: control.dataset.movable === "true",
      targetIndex: index,
      moved: false,
    };
    elements.root.dataset.dragging = axis;
    const ownerDocument = elements.root.ownerDocument;
    const onPointerUp = (pointerEvent: PointerEvent) => {
      pointerEvent.stopPropagation();
      endDrag(pointerEvent, false);
    };
    const onPointerCancel = (pointerEvent: PointerEvent) => {
      pointerEvent.stopPropagation();
      endDrag(pointerEvent, true);
    };
    ownerDocument.addEventListener("pointermove", onDragMove, true);
    ownerDocument.addEventListener("pointerup", onPointerUp, true);
    ownerDocument.addEventListener("pointercancel", onPointerCancel, true);
    dragCleanup = () => {
      ownerDocument.removeEventListener("pointermove", onDragMove, true);
      ownerDocument.removeEventListener("pointerup", onPointerUp, true);
      ownerDocument.removeEventListener("pointercancel", onPointerCancel, true);
    };
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (getAddButton(event.target) !== null && event.button === 0) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    onControlPointerDown(event);
  };

  const onClick = (event: MouseEvent): void => {
    const button = getAddButton(event.target);
    const view = currentView;
    if (button === null || view === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const axis = button.dataset.addAxis;
    if (
      (axis === "column" || axis === "row") &&
      dispatch(
        view,
        Object.freeze({
          kind: "append" as const,
          gridKey: view.gridKey,
          axis,
        }),
      )
    ) {
      options.focusSurface();
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const ownsReorderChord =
      event.altKey &&
      (event.key === "ArrowLeft" ||
        event.key === "ArrowRight" ||
        event.key === "ArrowUp" ||
        event.key === "ArrowDown");
    if (getAddButton(event.target) !== null) {
      if (ownsReorderChord) {
        event.preventDefault();
      }
      event.stopPropagation();
      return;
    }
    const control = getControlSegment(event.target);
    const view = currentView;
    if (control === null || view === null || !isCurrent(view)) {
      return;
    }
    event.stopPropagation();
    if (!canInteract(view)) {
      if (ownsReorderChord || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
      }
      return;
    }
    if (ownsReorderChord) {
      // The focused grid Controls own Alt+Arrow even when a reorder is
      // readonly, structurally unsupported, or already at a boundary.
      // Consume it before fail-closed checks so the browser cannot turn a
      // rejected move into navigation or unrelated caret movement.
      event.preventDefault();
    }
    const axis = control.dataset.controlAxis;
    const fromIndex = Number(control.dataset.controlIndex);
    const cellKey = control.dataset.cellKey;
    if (
      (axis !== "column" && axis !== "row") ||
      !Number.isSafeInteger(fromIndex) ||
      cellKey === undefined
    ) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      focusCell(view, cellKey);
      return;
    }
    if (!event.altKey || control.dataset.movable !== "true") {
      return;
    }
    const delta =
      axis === "column"
        ? event.key === "ArrowLeft"
          ? -1
          : event.key === "ArrowRight"
            ? 1
            : 0
        : event.key === "ArrowUp"
          ? -1
          : event.key === "ArrowDown"
            ? 1
            : 0;
    if (delta === 0) {
      return;
    }
    const minimum = 0;
    const maximum = view.trackCounts[axis] - 1;
    if (maximum < minimum) {
      return;
    }
    const toIndex = Math.max(minimum, Math.min(maximum, fromIndex + delta));
    if (toIndex === fromIndex) {
      return;
    }
    if (
      dispatch(
        view,
        Object.freeze({
          kind: "move" as const,
          gridKey: view.gridKey,
          axis,
          sourceCellKey: cellKey,
          fromIndex,
          toIndex,
        }),
      )
    ) {
      options.focusSurface();
    }
  };

  const guard = <TEvent extends Event>(
    listener: (event: TEvent) => void,
  ): ((event: TEvent) => void) => {
    return (event): void => {
      try {
        listener(event);
      } catch (error) {
        cancelDrag("authority-invalidated");
        options.onError(error);
      }
    };
  };

  const guardedPointerDown = guard(onPointerDown);
  const guardedClick = guard(onClick);
  const guardedKeyDown = guard(onKeyDown);
  elements.root.addEventListener("pointerdown", guardedPointerDown);
  elements.root.addEventListener("click", guardedClick);
  elements.root.addEventListener("keydown", guardedKeyDown);

  return {
    render(view): void {
      if (disposed) {
        return;
      }
      if (
        dragSession !== null &&
        (dragSession.view !== view ||
          view === null ||
          !canInteract(dragSession.view))
      ) {
        cancelDrag("authority-invalidated");
      }
      const preserveTrackFocus = currentView?.gridKey === view?.gridKey;
      currentView = view;
      if (view === null) {
        elements.root.hidden = true;
        elements.columnRail.replaceChildren();
        elements.rowRail.replaceChildren();
        return;
      }
      elements.root.hidden = false;
      applyTheme(elements.root, view.config);
      setRect(elements.columnRail, view.columnRail, view.zoom);
      setRect(elements.rowRail, view.rowRail, view.zoom);
      const interactionAvailable = options.canInteract();
      renderSegments(
        elements.columnRail,
        "column",
        view,
        interactionAvailable,
        preserveTrackFocus,
      );
      renderSegments(
        elements.rowRail,
        "row",
        view,
        interactionAvailable,
        preserveTrackFocus,
      );
      renderAppendButton(
        elements.addColumnButton,
        "column",
        view,
        interactionAvailable,
      );
      renderAppendButton(
        elements.addRowButton,
        "row",
        view,
        interactionAvailable,
      );
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      cancelDrag("surface-disposed");
      currentView = null;
      elements.root.removeEventListener("pointerdown", guardedPointerDown);
      elements.root.removeEventListener("click", guardedClick);
      elements.root.removeEventListener("keydown", guardedKeyDown);
      elements.root.remove();
    },
  };
}

function createElements(ownerDocument: Document): OverlayElements {
  const root = ownerDocument.createElement("div");
  root.className = BLOCK_GRID_CONTROLS_DOM_CLASS_NAMES.portal;
  root.dataset.soeditorBlockGridControls = "true";
  root.hidden = true;

  const columnRail = ownerDocument.createElement("div");
  columnRail.className = BLOCK_GRID_CONTROLS_DOM_CLASS_NAMES.columnRail;
  columnRail.dataset.controlRail = "column";
  columnRail.setAttribute("role", "toolbar");
  columnRail.setAttribute("aria-label", "网格列控制");

  const rowRail = ownerDocument.createElement("div");
  rowRail.className = BLOCK_GRID_CONTROLS_DOM_CLASS_NAMES.rowRail;
  rowRail.dataset.controlRail = "row";
  rowRail.setAttribute("role", "toolbar");
  rowRail.setAttribute("aria-label", "网格行控制");

  const addColumnButton = createAddButton(
    ownerDocument,
    "column",
    "在网格末尾增加一列",
  );
  const addRowButton = createAddButton(
    ownerDocument,
    "row",
    "在网格末尾增加一行",
  );
  root.append(columnRail, rowRail, addColumnButton, addRowButton);
  return { root, columnRail, rowRail, addColumnButton, addRowButton };
}

function createAddButton(
  ownerDocument: Document,
  axis: CanvasBlockGridControlAxis,
  label: string,
): HTMLButtonElement {
  const button = ownerDocument.createElement("button");
  button.type = "button";
  button.className = BLOCK_GRID_CONTROLS_DOM_CLASS_NAMES.addButton;
  button.dataset.addAxis = axis;
  button.setAttribute("aria-label", label);
  button.title = label;
  return button;
}

function renderSegments(
  rail: HTMLDivElement,
  axis: CanvasBlockGridControlAxis,
  view: BlockGridControlsDomOverlayView,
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
  const segments = view.segments.filter((segment) => segment.axis === axis);
  const movable =
    interactionAvailable &&
    view.editable &&
    view.config.reorder &&
    view.trackCounts[axis] > 1;
  const railRect = axis === "column" ? view.columnRail : view.rowRail;
  const fragment = rail.ownerDocument.createDocumentFragment();
  for (const segment of segments) {
    const button = rail.ownerDocument.createElement("button");
    button.type = "button";
    button.className = BLOCK_GRID_CONTROLS_DOM_CLASS_NAMES.segment;
    button.dataset.controlAxis = axis;
    button.dataset.controlIndex = String(segment.index);
    button.dataset.cellKey = segment.cellKey;
    button.dataset.movable = String(movable);
    button.disabled = !interactionAvailable;
    if (!view.config.reorder) {
      button.dataset.moveDisabled = "topology";
    }
    if (segment.active) {
      button.dataset.active = "true";
    }
    button.tabIndex = interactionAvailable && view.editable ? 0 : -1;
    button.setAttribute(
      "aria-label",
      axis === "column"
        ? `${movable ? "聚焦或拖动" : "聚焦"}第 ${segment.index + 1} 列`
        : `${movable ? "聚焦或拖动" : "聚焦"}第 ${segment.index + 1} 行`,
    );
    button.setAttribute("aria-pressed", String(segment.active));
    if (axis === "column") {
      button.style.left = `${(segment.rect.x - railRect.x) * view.zoom}px`;
      button.style.width = `${segment.rect.width * view.zoom}px`;
    } else {
      button.style.top = `${(segment.rect.y - railRect.y) * view.zoom}px`;
      button.style.height = `${segment.rect.height * view.zoom}px`;
    }
    fragment.append(button);
  }
  rail.replaceChildren(fragment);
  if (
    focusedIndex !== undefined &&
    interactionAvailable &&
    view.editable &&
    preserveTrackFocus
  ) {
    rail
      .querySelector<HTMLButtonElement>(
        `[data-control-index="${focusedIndex}"]`,
      )
      ?.focus({ preventScroll: true });
  }
}

function renderAppendButton(
  button: HTMLButtonElement,
  axis: CanvasBlockGridControlAxis,
  view: BlockGridControlsDomOverlayView,
  interactionAvailable: boolean,
): void {
  const model = view.appendButtons.find((item) => item.axis === axis);
  button.hidden = model === undefined || !interactionAvailable;
  button.disabled = !interactionAvailable;
  if (model !== undefined) {
    setRect(button, model.rect, view.zoom);
  }
}

function setRect(element: HTMLElement, rect: LayoutRect, zoom: number): void {
  element.style.left = `${rect.x * zoom}px`;
  element.style.top = `${rect.y * zoom}px`;
  element.style.width = `${rect.width * zoom}px`;
  element.style.height = `${rect.height * zoom}px`;
}

function applyTheme(
  root: HTMLElement,
  config: CanvasBlockGridControlsConfig,
): void {
  const { style } = config;
  root.style.setProperty(
    "--soeditor-block-grid-controls-rail",
    style.railColor,
  );
  root.style.setProperty(
    "--soeditor-block-grid-controls-divider",
    style.dividerColor,
  );
  root.style.setProperty(
    "--soeditor-block-grid-controls-hover",
    style.hoverColor,
  );
  root.style.setProperty(
    "--soeditor-block-grid-controls-active",
    style.activeColor,
  );
  root.style.setProperty(
    "--soeditor-block-grid-controls-active-border",
    style.activeBorderColor,
  );
  root.style.setProperty(
    "--soeditor-block-grid-controls-drop-target",
    style.dropTargetColor,
  );
  root.style.setProperty(
    "--soeditor-block-grid-controls-focus-ring",
    style.focusRingColor,
  );
  root.style.setProperty(
    "--soeditor-block-grid-controls-button-background",
    style.buttonBackgroundColor,
  );
  root.style.setProperty(
    "--soeditor-block-grid-controls-button-border",
    style.buttonBorderColor,
  );
  root.style.setProperty(
    "--soeditor-block-grid-controls-button-foreground",
    style.buttonForegroundColor,
  );
}

function clientCoordinateToDocument(
  host: HTMLElement,
  zoom: number,
  axis: CanvasBlockGridControlAxis,
  event: PointerEvent,
): number {
  const hostRect = host.getBoundingClientRect();
  return axis === "column"
    ? (event.clientX - hostRect.left + host.scrollLeft) / zoom
    : (event.clientY - hostRect.top + host.scrollTop) / zoom;
}

function nearestSegmentIndex(
  segments: readonly BlockGridControlsDomSegment[],
  axis: CanvasBlockGridControlAxis,
  coordinate: number,
): number {
  const candidates = segments.filter((segment) => segment.axis === axis);
  let nearest = candidates[0];
  for (const segment of candidates) {
    const start = axis === "column" ? segment.rect.x : segment.rect.y;
    const size = axis === "column" ? segment.rect.width : segment.rect.height;
    if (coordinate >= start && coordinate <= start + size) {
      return segment.index;
    }
    const center = start + size / 2;
    if (nearest === undefined) {
      nearest = segment;
      continue;
    }
    const nearestStart = axis === "column" ? nearest.rect.x : nearest.rect.y;
    const nearestSize =
      axis === "column" ? nearest.rect.width : nearest.rect.height;
    if (
      Math.abs(center - coordinate) <
      Math.abs(nearestStart + nearestSize / 2 - coordinate)
    ) {
      nearest = segment;
    }
  }
  return nearest?.index ?? 0;
}

function getControlSegment(
  target: EventTarget | null,
): HTMLButtonElement | null {
  return target !== null &&
    typeof target === "object" &&
    "closest" in target &&
    typeof target.closest === "function"
    ? (target as Element).closest<HTMLButtonElement>(
        "[data-control-axis][data-control-index]",
      )
    : null;
}

function getAddButton(target: EventTarget | null): HTMLButtonElement | null {
  return target !== null &&
    typeof target === "object" &&
    "closest" in target &&
    typeof target.closest === "function"
    ? (target as Element).closest<HTMLButtonElement>("[data-add-axis]")
    : null;
}
