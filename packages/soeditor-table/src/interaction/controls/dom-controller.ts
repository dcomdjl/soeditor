import type { TableControlsActionPayload } from "./commands.js";
import {
  registerTableResources,
  releaseTableResources,
} from "../dom/lifecycle.js";
import {
  resolveTableOverlayContainer,
  type TableDomMountOptions,
} from "../dom/overlay-container.js";
import type { LexicalEditor, NodeKey } from "lexical";

import {
  clipTableDomAxisSegments,
  isTableCellElement,
  nearestTableDomAxisSegmentIndex,
  type TableDomAxisSegment,
} from "../../presentation/dom/geometry.js";
import { createDomGeometryScheduler } from "../dom/geometry-scheduler.js";
import { measureTableDomGeometryFrame } from "../dom/geometry-source.js";
import { type TableDomGestureReceipt } from "../dom/gesture-arbiter.js";
import {
  captureDomPointer,
  releaseDomPointer,
} from "../dom/pointer-capture.js";
import {
  acquireTableOverlayMount,
  createTableGeometryObserver,
} from "../dom/table-overlay-mount.js";
import { registerDomViewportInvalidation } from "../dom/viewport-invalidation.js";
import { TABLE_CONTROLS_ACTION_COMMAND } from "./commands.js";
import {
  $readTableControlsSnapshot,
  $selectTableControlsCell,
  type TableControlsCellTarget,
  type TableControlsSnapshot,
} from "./model.js";
import {
  copyThemeProperties,
  ensurePortal,
  getControlSegment,
  positionPortal,
  renderSegments,
  setPortalTableKey,
  type PortalElements,
} from "./dom-view.js";
import type { TableControlsPlan } from "./plan.js";

type TableControlAxis = "column" | "row";

interface DragSession {
  readonly axis: TableControlAxis;
  readonly pointerId: number;
  readonly arbiterReceipt: TableDomGestureReceipt;
  readonly captureTarget: Element;
  readonly tableKey: NodeKey;
  readonly cellKey: NodeKey;
  readonly fromIndex: number;
  /** Track index on the perpendicular axis used to revalidate cell identity. */
  readonly crossIndex: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly movable: boolean;
  targetIndex: number;
  moved: boolean;
}

export function registerTableDomControls(
  editor: LexicalEditor,
  config: TableControlsPlan,
  options: TableDomMountOptions,
): () => void {
  const mount = acquireTableOverlayMount(editor, "controls");
  const { visibility, arbiter: gestureArbiter } = mount;
  const readSnapshot = () =>
    editor.read("latest", () => $readTableControlsSnapshot(visibility));
  let rootElement: HTMLElement | null = null;
  let portal: PortalElements | null = null;
  let latestSnapshot: TableControlsSnapshot | null = readSnapshot();
  let columnSegments: readonly TableDomAxisSegment[] = [];
  let rowSegments: readonly TableDomAxisSegment[] = [];
  let dragSession: DragSession | null = null;
  let rootEventCleanup = () => {};
  let viewportCleanup = () => {};
  let dragCleanup = () => {};
  const geometryObserver = createTableGeometryObserver(() => scheduleSync());
  let disposed = false;
  let cancelActiveDrag = () => {};

  const hide = () => {
    cancelActiveDrag();
    if (portal !== null) {
      portal.root.hidden = true;
      delete portal.root.dataset.dragging;
    }
    columnSegments = [];
    rowSegments = [];
    geometryObserver.forget();
  };

  const sync = () => {
    cancelActiveDrag();
    if (
      disposed ||
      rootElement === null ||
      latestSnapshot === null ||
      !config.isStructureEditingEnabled()
    ) {
      hide();
      return;
    }
    const focusCellElement = editor.getElementByKey(
      latestSnapshot.focusCellKey,
    );
    const measured = measureTableDomGeometryFrame(
      rootElement,
      editor.getElementByKey(latestSnapshot.tableKey),
      (nodeKey) => editor.getElementByKey(nodeKey),
      latestSnapshot,
    );
    if (
      measured === null ||
      !isTableCellElement(focusCellElement) ||
      !rootElement.contains(focusCellElement)
    ) {
      hide();
      return;
    }
    const { tableElement, viewport: controlsViewport } = measured;

    portal = ensurePortal(
      rootElement,
      portal,
      resolveTableOverlayContainer(rootElement, options),
    );
    copyThemeProperties(rootElement, portal.root);
    portal.root.hidden = false;
    columnSegments = clipTableDomAxisSegments(
      measured.columns,
      controlsViewport.rect.left,
      controlsViewport.rect.right,
    );
    rowSegments = clipTableDomAxisSegments(
      measured.rows,
      controlsViewport.rect.top,
      controlsViewport.rect.bottom,
    );
    if (columnSegments.length === 0 || rowSegments.length === 0) {
      hide();
      return;
    }
    positionPortal(portal, controlsViewport.rect, config);
    const controlsInteractive = !editor.isComposing();
    const preserveTrackFocus =
      portal.addColumnButton.dataset.tableKey === latestSnapshot.tableKey;
    renderSegments(
      portal.columnRail,
      "column",
      columnSegments,
      controlsViewport.rect.left,
      latestSnapshot,
      editor.isEditable(),
      controlsInteractive,
      preserveTrackFocus,
    );
    renderSegments(
      portal.rowRail,
      "row",
      rowSegments,
      controlsViewport.rect.top,
      latestSnapshot,
      editor.isEditable(),
      controlsInteractive,
      preserveTrackFocus,
    );
    portal.addColumnButton.hidden =
      !editor.isEditable() || !controlsInteractive;
    portal.addRowButton.hidden = !editor.isEditable() || !controlsInteractive;
    setPortalTableKey(portal, latestSnapshot.tableKey);

    geometryObserver.observe(tableElement, controlsViewport.element);
  };

  const geometryScheduler = createDomGeometryScheduler(
    () => rootElement?.ownerDocument.defaultView,
    sync,
  );
  const scheduleSync = geometryScheduler.request;

  const focusCell = (target: TableControlsCellTarget): boolean => {
    if (editor.isComposing()) {
      return false;
    }
    let selected = false;
    editor.update(
      () => {
        selected = $selectTableControlsCell(visibility, target);
      },
      { discrete: true },
    );
    if (selected) {
      editor.focus();
    }
    return selected;
  };

  const clearDropTarget = () => {
    if (portal === null) {
      return;
    }
    for (const element of portal.root.querySelectorAll<HTMLElement>(
      "[data-drop-target]",
    )) {
      delete element.dataset.dropTarget;
    }
  };

  const markDropTarget = (axis: TableControlAxis, index: number) => {
    if (portal === null) {
      return;
    }
    clearDropTarget();
    const rail = axis === "column" ? portal.columnRail : portal.rowRail;
    const target = rail.querySelector<HTMLElement>(
      `[data-control-index="${index}"]`,
    );
    if (target !== null) {
      target.dataset.dropTarget = "true";
    }
  };

  /** Controls render presentation order; the command maps it to rows. */
  const dispatchMove = (
    payload: Extract<TableControlsActionPayload, { kind: "move" }>,
  ): boolean => editor.dispatchCommand(TABLE_CONTROLS_ACTION_COMMAND, payload);

  /** The one Alt+Arrow reorder path for rail controls and focused cells. */
  const reorderByArrow = (
    axis: TableControlAxis,
    fromIndex: number,
    sourceCellKey: NodeKey,
    key: string,
  ): void => {
    if (latestSnapshot === null) return;
    const delta =
      key === (axis === "column" ? "ArrowLeft" : "ArrowUp")
        ? -1
        : key === (axis === "column" ? "ArrowRight" : "ArrowDown")
          ? 1
          : 0;
    const itemCount =
      axis === "column" ? latestSnapshot.columnCount : latestSnapshot.rowCount;
    const toIndex = Math.max(0, Math.min(itemCount - 1, fromIndex + delta));
    if (delta === 0 || toIndex === fromIndex) return;
    dispatchMove({
      kind: "move",
      gridKey: latestSnapshot.tableKey,
      axis,
      sourceCellKey,
      fromIndex,
      toIndex,
    });
    editor.focus();
  };

  const endDrag = (event: PointerEvent | null, cancelled: boolean) => {
    const session = dragSession;
    if (
      session === null ||
      (event !== null && event.pointerId !== session.pointerId)
    ) {
      return;
    }
    dragSession = null;
    gestureArbiter.finish(session.arbiterReceipt);
    releaseDomPointer(session.captureTarget, session.pointerId);
    dragCleanup();
    dragCleanup = () => {};
    clearDropTarget();
    if (portal !== null) {
      delete portal.root.dataset.dragging;
    }
    if (cancelled) {
      scheduleSync();
      return;
    }
    if (
      session.moved &&
      session.movable &&
      session.targetIndex !== session.fromIndex
    ) {
      const handled = dispatchMove({
        kind: "move",
        gridKey: session.tableKey,
        axis: session.axis,
        sourceCellKey: session.cellKey,
        fromIndex: session.fromIndex,
        toIndex: session.targetIndex,
      });
      if (handled) {
        editor.focus();
      } else {
        focusCell({
          tableKey: session.tableKey,
          cellKey: session.cellKey,
          axis: session.axis,
          index: session.fromIndex,
          crossIndex: session.crossIndex,
        });
      }
    } else {
      focusCell({
        tableKey: session.tableKey,
        cellKey: session.cellKey,
        axis: session.axis,
        index: session.fromIndex,
        crossIndex: session.crossIndex,
      });
    }
    scheduleSync();
  };
  cancelActiveDrag = () => endDrag(null, true);

  const onDragMove = (event: PointerEvent) => {
    const session = dragSession;
    if (session === null || event.pointerId !== session.pointerId) {
      return;
    }
    if (editor.isComposing() || !config.isStructureEditingEnabled()) {
      endDrag(event, true);
      return;
    }
    event.preventDefault();
    const distance = Math.hypot(
      event.clientX - session.startClientX,
      event.clientY - session.startClientY,
    );
    if (!session.moved && distance < config.dragThreshold) {
      return;
    }
    session.moved = true;
    const segments = session.axis === "column" ? columnSegments : rowSegments;
    const coordinate =
      session.axis === "column" ? event.clientX : event.clientY;
    session.targetIndex = nearestTableDomAxisSegmentIndex(segments, coordinate);
    markDropTarget(session.axis, session.targetIndex);
  };

  const onControlPointerDown = (event: PointerEvent) => {
    const control = getControlSegment(event.target);
    if (event.button === 0 && control !== null && editor.isComposing()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (
      event.button !== 0 ||
      portal === null ||
      latestSnapshot === null ||
      dragSession !== null ||
      !config.isStructureEditingEnabled()
    ) {
      return;
    }
    if (control === null) {
      return;
    }
    const arbiterReceipt = gestureArbiter.tryBegin(
      "controls-reorder",
      event.pointerId,
      () => endDrag(null, true),
      control.element.ownerDocument,
    );
    if (arbiterReceipt === null) {
      return;
    }
    event.preventDefault();
    const ownerDocument = control.element.ownerDocument;
    dragSession = {
      axis: control.axis,
      pointerId: event.pointerId,
      arbiterReceipt,
      captureTarget: control.element,
      tableKey: latestSnapshot.tableKey,
      cellKey: control.cellKey,
      fromIndex: control.trackIndex,
      crossIndex:
        control.axis === "column"
          ? latestSnapshot.focusRow
          : latestSnapshot.focusColumn,
      startClientX: event.clientX,
      startClientY: event.clientY,
      movable: control.element.dataset.movable === "true",
      targetIndex: control.trackIndex,
      moved: false,
    };
    captureDomPointer(control.element, event.pointerId);
    portal.root.dataset.dragging = control.axis;
    const onPointerUp = (pointerEvent: PointerEvent) =>
      endDrag(pointerEvent, false);
    const onPointerCancel = (pointerEvent: PointerEvent) =>
      endDrag(pointerEvent, true);
    const onLostPointerCapture = (pointerEvent: PointerEvent) =>
      endDrag(pointerEvent, true);
    ownerDocument.addEventListener("pointermove", onDragMove);
    ownerDocument.addEventListener("pointerup", onPointerUp);
    ownerDocument.addEventListener("pointercancel", onPointerCancel);
    ownerDocument.addEventListener(
      "lostpointercapture",
      onLostPointerCapture,
      true,
    );
    dragCleanup = () => {
      ownerDocument.removeEventListener("pointermove", onDragMove);
      ownerDocument.removeEventListener("pointerup", onPointerUp);
      ownerDocument.removeEventListener("pointercancel", onPointerCancel);
      ownerDocument.removeEventListener(
        "lostpointercapture",
        onLostPointerCapture,
        true,
      );
    };
  };

  const onControlKeyDown = (event: KeyboardEvent) => {
    const control = getControlSegment(event.target);
    if (control === null || latestSnapshot === null) {
      return;
    }
    if (editor.isComposing()) {
      if (
        isAltArrowChord(event) ||
        event.key === "Enter" ||
        event.key === " "
      ) {
        event.preventDefault();
      }
      return;
    }
    const ownsReorderChord = isAltArrowChord(event);
    if (ownsReorderChord) {
      // The native rail owns this chord even when the move is readonly,
      // structurally unsupported, or already at a boundary. Keep the same
      // fail-closed contract as the Canvas Surface DOM overlay.
      event.preventDefault();
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      focusCell({
        tableKey: latestSnapshot.tableKey,
        cellKey: control.cellKey,
        axis: control.axis,
        index: control.trackIndex,
        crossIndex:
          control.axis === "column"
            ? latestSnapshot.focusRow
            : latestSnapshot.focusColumn,
      });
      return;
    }
    if (ownsReorderChord && control.element.dataset.movable === "true") {
      reorderByArrow(
        control.axis,
        control.trackIndex,
        control.cellKey,
        event.key,
      );
    }
  };

  const bindPortalEvents = (nextPortal: PortalElements) => {
    nextPortal.columnRail.addEventListener("pointerdown", onControlPointerDown);
    nextPortal.rowRail.addEventListener("pointerdown", onControlPointerDown);
    nextPortal.columnRail.addEventListener("keydown", onControlKeyDown);
    nextPortal.rowRail.addEventListener("keydown", onControlKeyDown);

    const preserveSelection = (event: PointerEvent) => {
      if (event.button === 0) {
        event.preventDefault();
      }
    };
    const consumeAddButtonReorderChord = (event: KeyboardEvent) => {
      if (isAltArrowChord(event)) {
        event.preventDefault();
      }
    };
    const appendColumn = () => {
      const tableKey = nextPortal.addColumnButton.dataset.tableKey;
      if (tableKey !== undefined && !editor.isComposing()) {
        editor.dispatchCommand(TABLE_CONTROLS_ACTION_COMMAND, {
          kind: "append",
          gridKey: tableKey,
          axis: "column",
        });
        editor.focus();
      }
    };
    const appendRow = () => {
      const tableKey = nextPortal.addRowButton.dataset.tableKey;
      if (tableKey !== undefined && !editor.isComposing()) {
        editor.dispatchCommand(TABLE_CONTROLS_ACTION_COMMAND, {
          kind: "append",
          gridKey: tableKey,
          axis: "row",
        });
        editor.focus();
      }
    };
    nextPortal.addColumnButton.addEventListener(
      "pointerdown",
      preserveSelection,
    );
    nextPortal.addRowButton.addEventListener("pointerdown", preserveSelection);
    nextPortal.addColumnButton.addEventListener("click", appendColumn);
    nextPortal.addRowButton.addEventListener("click", appendRow);
    nextPortal.addColumnButton.addEventListener(
      "keydown",
      consumeAddButtonReorderChord,
    );
    nextPortal.addRowButton.addEventListener(
      "keydown",
      consumeAddButtonReorderChord,
    );
  };

  const onRootKeyDown = (event: KeyboardEvent) => {
    if (!event.altKey || latestSnapshot === null || editor.isComposing()) {
      return;
    }
    const axis: TableControlAxis | null =
      event.key === "ArrowLeft" || event.key === "ArrowRight"
        ? "column"
        : event.key === "ArrowUp" || event.key === "ArrowDown"
          ? "row"
          : null;
    if (axis === null) {
      return;
    }
    // A focused table with Controls owns Alt+Arrow on both Surfaces. Consume
    // the chord even when readonly, merged, or already at a boundary so the
    // browser cannot turn a rejected reorder into unrelated caret movement.
    event.preventDefault();
    if (
      !editor.isEditable() ||
      !config.isStructureEditingEnabled() ||
      !latestSnapshot.simpleTable
    ) {
      return;
    }
    reorderByArrow(
      axis,
      axis === "column" ? latestSnapshot.focusColumn : latestSnapshot.focusRow,
      latestSnapshot.focusCellKey,
      event.key,
    );
  };

  const installForRoot = (nextRoot: HTMLElement | null) => {
    geometryScheduler.reset();
    rootEventCleanup();
    rootEventCleanup = () => {};
    viewportCleanup();
    viewportCleanup = () => {};
    endDrag(null, true);
    geometryObserver.disconnect();
    rootElement = nextRoot;
    if (nextRoot === null) {
      hide();
      portal?.root.remove();
      portal = null;
      return;
    }

    const ownerDocument = nextRoot.ownerDocument;
    const view = ownerDocument.defaultView;
    if (portal?.root.ownerDocument !== ownerDocument) {
      portal?.root.remove();
      portal = null;
    }
    const nextPortal = ensurePortal(
      nextRoot,
      portal,
      resolveTableOverlayContainer(nextRoot, options),
    );
    if (nextPortal !== portal) {
      portal = nextPortal;
      bindPortalEvents(nextPortal);
    }

    const requestSync = () => scheduleSync();
    nextRoot.addEventListener("focusin", requestSync);
    nextRoot.addEventListener("keydown", onRootKeyDown);
    nextRoot.addEventListener("keyup", requestSync);
    nextRoot.addEventListener("pointerup", requestSync);
    rootEventCleanup = () => {
      nextRoot.removeEventListener("focusin", requestSync);
      nextRoot.removeEventListener("keydown", onRootKeyDown);
      nextRoot.removeEventListener("keyup", requestSync);
      nextRoot.removeEventListener("pointerup", requestSync);
    };
    if (view !== null) {
      viewportCleanup = registerDomViewportInvalidation(view, requestSync);
    }
    geometryObserver.attach(nextRoot);
    latestSnapshot = readSnapshot();
    sync();
  };

  return registerTableResources(
    () => () => {
      disposed = true;
      releaseTableResources(
        () => geometryScheduler.dispose(),
        () => endDrag(null, true),
        () => rootEventCleanup(),
        () => viewportCleanup(),
        () => geometryObserver.disconnect(),
        () => portal?.root.remove(),
        () => {
          portal = null;
        },
        () => {
          rootElement = null;
        },
        () => mount.release(),
      );
    },
    () =>
      editor.registerRootListener((nextRoot) => {
        installForRoot(nextRoot);
      }),
    () =>
      editor.registerUpdateListener(({ editorState }) => {
        latestSnapshot = editor.read(editorState, () =>
          $readTableControlsSnapshot(visibility),
        );
        sync();
      }),
    () =>
      editor.registerEditableListener(() => {
        sync();
      }),
  );
}

function isAltArrowChord(event: KeyboardEvent): boolean {
  return (
    event.altKey &&
    (event.key === "ArrowLeft" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowDown")
  );
}
