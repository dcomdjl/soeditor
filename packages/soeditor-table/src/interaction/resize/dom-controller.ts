import {
  registerTableResources,
  releaseTableResources,
} from "../dom/lifecycle.js";
import {
  resolveTableOverlayContainer,
  type TableDomMountOptions,
} from "../dom/overlay-container.js";
import { type EditorState, type LexicalEditor, type NodeKey } from "lexical";

import {
  resolveTableElement,
  type ReadonlyLayoutRect,
  type TableDomAxisSegment,
} from "../../presentation/dom/geometry.js";
import { createDomGeometryScheduler } from "../dom/geometry-scheduler.js";
import { measureTableDomGeometryFrame } from "../dom/geometry-source.js";
import { type TableDomGestureReceipt } from "../dom/gesture-arbiter.js";
import {
  asDomElement,
  captureDomPointer,
  releaseDomPointer,
} from "../dom/pointer-capture.js";
import { registerDomViewportInvalidation } from "../dom/viewport-invalidation.js";
import {
  acquireTableOverlayMount,
  createTableGeometryObserver,
} from "../dom/table-overlay-mount.js";
import {
  SET_TABLE_COLUMN_WIDTHS_COMMAND,
  SET_TABLE_ROW_HEIGHT_COMMAND,
} from "./commands.js";
import {
  readTableDomResizeSnapshot,
  readTableDomResizeSnapshotForTarget,
  type TableDomResizeSnapshot,
} from "./model.js";
import {
  ensureTableResizePortal,
  getTableResizeHandleTarget,
  hideTableResizeGuide,
  hideTableResizePortal,
  positionTableResizeGuide,
  renderTableResizeHandles,
  type TableResizePortal,
} from "./dom-view.js";
import type { TableResizePlan } from "./plan.js";
import { canResizeTable } from "../../config/gates.js";
import {
  equalTableResizeGeometry,
  findNearestTableResizeBoundary,
  pointInExpandedTableRect,
  type TableResizeAxis,
  type TableResizeBoundary,
} from "./dom-geometry.js";
import { resizeTrackSizesForPoint } from "./gesture.js";

interface ActiveTableGeometry {
  readonly editorState: EditorState;
  readonly snapshot: TableDomResizeSnapshot;
  readonly tableElement: HTMLTableElement;
  readonly viewport: ReadonlyLayoutRect;
  readonly viewportElement: HTMLElement;
  readonly columns: readonly TableDomAxisSegment[];
  readonly rows: readonly TableDomAxisSegment[];
}

interface ResizeGesture {
  readonly zoom: number;
  readonly pointerId: number;
  readonly arbiterReceipt: TableDomGestureReceipt;
  readonly editorState: EditorState;
  readonly tableKey: NodeKey;
  readonly tableElement: HTMLTableElement;
  readonly axis: TableResizeAxis;
  readonly trackIndex: number;
  readonly rowKeys: readonly NodeKey[];
  readonly initialTrackSizes: readonly number[];
  readonly trackStart: number;
  readonly startCoordinate: number;
  readonly minimumSize: number;
  readonly viewport: ReadonlyLayoutRect;
  readonly captureTarget: Element | null;
}

/**
 * Mount DOM resize hit regions from reconciled table geometry.
 *
 * The DOM Surface owns only the disposable hover/gesture/guide lifecycle.
 * Widths and heights are committed once through the same product commands
 * used by the Canvas bridge.
 */
export function registerTableDomResize(
  editor: LexicalEditor,
  plan: TableResizePlan,
  options: TableDomMountOptions,
): () => void {
  const mount = acquireTableOverlayMount(editor, "resize");
  const { visibility, arbiter: gestureArbiter } = mount;
  let rootElement: HTMLElement | null = null;
  let active: ActiveTableGeometry | null = null;
  let gesture: ResizeGesture | null = null;
  let portal: TableResizePortal | null = null;
  let rootCleanup = () => {};
  let viewportCleanup = () => {};
  let portalCleanup = () => {};
  const geometryObserver = createTableGeometryObserver(() =>
    onObservedGeometry(),
  );
  let disposed = false;

  const cancelGesture = () => {
    const session = gesture;
    gesture = null;
    if (session !== null) {
      gestureArbiter.finish(session.arbiterReceipt);
      releaseDomPointer(session.captureTarget, session.pointerId);
    }
    hideTableResizeGuide(portal);
  };

  const hide = () => {
    cancelGesture();
    active = null;
    geometryObserver.forget();
    hideTableResizePortal(portal);
  };

  const bindPortal = (nextPortal: TableResizePortal) => {
    portalCleanup();
    const onPointerDown = (event: PointerEvent) => {
      const target = getTableResizeHandleTarget(event.target);
      if (target === null) {
        return;
      }
      if (active?.snapshot.tableKey !== target.tableKey) {
        activateTable(target.tableKey);
      }
      if (active?.snapshot.tableKey === target.tableKey) {
        beginGesture(
          event,
          active,
          Object.freeze({
            axis: target.axis,
            trackIndex: target.trackIndex,
          }),
        );
      }
    };
    nextPortal.root.addEventListener("pointerdown", onPointerDown);
    portalCleanup = () => {
      nextPortal.root.removeEventListener("pointerdown", onPointerDown);
    };
  };

  const ensurePortal = (): TableResizePortal | null => {
    if (rootElement === null) {
      return null;
    }
    const next = ensureTableResizePortal(
      rootElement,
      portal,
      resolveTableOverlayContainer(rootElement, options),
    );
    if (next !== portal) {
      portal = next;
      bindPortal(next);
    }
    return next;
  };

  const observeGeometry = (geometry: ActiveTableGeometry) =>
    geometryObserver.observe(geometry.tableElement, geometry.viewportElement);

  const materializeGeometry = (
    snapshot: TableDomResizeSnapshot,
    editorState: EditorState,
  ): ActiveTableGeometry | null => {
    if (rootElement === null || !canResizeTable(editor, plan)) {
      return null;
    }
    const measured = measureTableDomGeometryFrame(
      rootElement,
      editor.getElementByKey(snapshot.tableKey),
      (nodeKey) => editor.getElementByKey(nodeKey),
      snapshot,
    );
    if (measured === null) {
      return null;
    }
    return Object.freeze({
      editorState,
      snapshot,
      tableElement: measured.tableElement,
      viewport: measured.viewport.rect,
      viewportElement: measured.viewport.element,
      columns: measured.columns,
      rows: measured.rows,
    });
  };

  const presentGeometry = (geometry: ActiveTableGeometry): boolean => {
    const nextPortal = ensurePortal();
    if (nextPortal === null) {
      return false;
    }
    active = geometry;
    renderTableResizeHandles(nextPortal, {
      tableKey: geometry.snapshot.tableKey,
      columns: geometry.columns,
      rows: geometry.rows,
      viewport: geometry.viewport,
      plan,
    });
    observeGeometry(geometry);
    return true;
  };

  function activateTable(tableKey: NodeKey): ActiveTableGeometry | null {
    const editorState = editor.getEditorState();
    const snapshot = readTableDomResizeSnapshot(editor, visibility, tableKey);
    if (snapshot === null || editor.getEditorState() !== editorState) {
      hide();
      return null;
    }
    const geometry = materializeGeometry(snapshot, editorState);
    if (geometry === null || !presentGeometry(geometry)) {
      hide();
      return null;
    }
    return geometry;
  }

  const activateFromTarget = (
    target: EventTarget | null,
  ): ActiveTableGeometry | null => {
    const editorState = editor.getEditorState();
    const snapshot = readTableDomResizeSnapshotForTarget(
      editor,
      visibility,
      target,
    );
    if (snapshot === null || editor.getEditorState() !== editorState) {
      hide();
      return null;
    }
    if (
      active?.snapshot.tableKey === snapshot.tableKey &&
      active.editorState === editorState
    ) {
      return active;
    }
    const geometry = materializeGeometry(snapshot, editorState);
    if (geometry === null || !presentGeometry(geometry)) {
      hide();
      return null;
    }
    return geometry;
  };

  const isGestureCurrent = (session: ResizeGesture): boolean =>
    rootElement !== null &&
    canResizeTable(editor, plan) &&
    editor.getEditorState() === session.editorState &&
    (session.tableElement.currentCSSZoom ?? 1) === session.zoom &&
    rootElement.contains(session.tableElement) &&
    resolveTableElement(editor.getElementByKey(session.tableKey)) ===
      session.tableElement;

  const previewGesture = (event: PointerEvent) => {
    const session = gesture;
    if (session === null || event.pointerId !== session.pointerId) {
      return;
    }
    if (!isGestureCurrent(session)) {
      cancelGesture();
      return;
    }
    event.preventDefault();
    const trackSizes = resizeTrackSizesForPoint(
      session,
      event.clientX,
      event.clientY,
    );
    positionTableResizeGuide(portal!, {
      axis: session.axis,
      boundary: session.trackStart + trackSizes[session.trackIndex]!,
      viewport: session.viewport,
      size: plan.guide.size,
    });
  };

  const completeGesture = (event: PointerEvent) => {
    const session = gesture;
    if (session === null || event.pointerId !== session.pointerId) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const finalTrackSizes = resizeTrackSizesForPoint(
      session,
      event.clientX,
      event.clientY,
    );
    const changed =
      finalTrackSizes[session.trackIndex] !==
      session.initialTrackSizes[session.trackIndex];
    const current = isGestureCurrent(session);
    cancelGesture();
    if (!current || !changed) {
      return;
    }
    // Hit testing and drag guides use viewport pixels. Only logical widths
    // and heights belong in the document, including untouched auto-fit tracks.
    const logicalSizes = finalTrackSizes.map((size) => size / session.zoom);
    const handled =
      session.axis === "column"
        ? editor.dispatchCommand(SET_TABLE_COLUMN_WIDTHS_COMMAND, {
            tableKey: session.tableKey,
            widths: logicalSizes,
            resizedColumnIndex: session.trackIndex,
          })
        : editor.dispatchCommand(SET_TABLE_ROW_HEIGHT_COMMAND, {
            tableKey: session.tableKey,
            rowKey: session.rowKeys[session.trackIndex]!,
            height: logicalSizes[session.trackIndex],
          });
    if (handled) {
      editor.focus();
    }
  };

  function beginGesture(
    event: PointerEvent,
    geometry: ActiveTableGeometry,
    boundary: TableResizeBoundary,
  ): void {
    if (
      event.button !== 0 ||
      gesture !== null ||
      !canResizeTable(editor, plan) ||
      editor.getEditorState() !== geometry.editorState
    ) {
      return;
    }
    const segments =
      boundary.axis === "column" ? geometry.columns : geometry.rows;
    const segment = segments[boundary.trackIndex];
    if (segment === undefined) {
      return;
    }
    const arbiterReceipt = gestureArbiter.tryBegin(
      "resize",
      event.pointerId,
      cancelGesture,
      geometry.tableElement.ownerDocument,
    );
    if (arbiterReceipt === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const captureTarget = asDomElement(event.target);
    const zoom = geometry.tableElement.currentCSSZoom ?? 1;
    gesture = Object.freeze({
      zoom,
      pointerId: event.pointerId,
      arbiterReceipt,
      editorState: geometry.editorState,
      tableKey: geometry.snapshot.tableKey,
      tableElement: geometry.tableElement,
      axis: boundary.axis,
      trackIndex: boundary.trackIndex,
      rowKeys: geometry.snapshot.rowKeys,
      initialTrackSizes: Object.freeze(segments.map(({ size }) => size)),
      trackStart: segment.start,
      startCoordinate:
        boundary.axis === "column" ? event.clientX : event.clientY,
      minimumSize:
        zoom *
        (boundary.axis === "column"
          ? plan.columns.minimumSize
          : plan.rows.minimumSize),
      viewport: geometry.viewport,
      captureTarget,
    });
    captureDomPointer(captureTarget, event.pointerId);
  }

  const geometryScheduler = createDomGeometryScheduler(
    () => rootElement?.ownerDocument.defaultView,
    () => {
      if (disposed || rootElement === null) {
        return;
      }
      // A resize observation queued on hover can run after pointerdown.
      // Revalidate the captured geometry before replacing the active handles.
      if (gesture !== null) {
        onObservedGeometry();
        return;
      }
      const tableKey = active?.snapshot.tableKey;
      if (tableKey === undefined) {
        hide();
      } else {
        activateTable(tableKey);
      }
    },
  );
  const scheduleActiveSync = geometryScheduler.request;

  const onObservedGeometry = () => {
    const session = gesture;
    const previous = active;
    if (session === null || previous === null) {
      scheduleActiveSync();
      return;
    }
    if (!isGestureCurrent(session)) {
      cancelGesture();
      scheduleActiveSync();
      return;
    }
    const editorState = editor.getEditorState();
    const snapshot = readTableDomResizeSnapshot(
      editor,
      visibility,
      previous.snapshot.tableKey,
    );
    const next =
      snapshot === null || editor.getEditorState() !== editorState
        ? null
        : materializeGeometry(snapshot, editorState);
    // ResizeObserver always delivers once after observe(). That delivery is
    // not itself an authority change and must not cancel a valid gesture.
    if (next !== null && equalTableResizeGeometry(previous, next)) {
      return;
    }
    cancelGesture();
    if (next === null || !presentGeometry(next)) {
      hide();
    }
  };

  const installForRoot = (nextRoot: HTMLElement | null) => {
    geometryScheduler.reset();
    rootCleanup();
    viewportCleanup();
    portalCleanup();
    rootCleanup = () => {};
    viewportCleanup = () => {};
    portalCleanup = () => {};
    hide();
    portal?.root.remove();
    portal = null;
    geometryObserver.disconnect();
    rootElement = nextRoot;
    if (nextRoot === null) {
      return;
    }

    const ownerDocument = nextRoot.ownerDocument;
    const view = ownerDocument.defaultView;
    const onRootPointerMove = (event: PointerEvent) => {
      if (gesture === null) {
        activateFromTarget(event.target);
      }
    };
    const onRootPointerDown = (event: PointerEvent) => {
      if (gesture !== null) {
        return;
      }
      const geometry = activateFromTarget(event.target);
      const boundary =
        geometry === null
          ? null
          : findNearestTableResizeBoundary(
              geometry,
              event.clientX,
              event.clientY,
              plan.handleSize,
            );
      if (geometry !== null && boundary !== null) {
        beginGesture(event, geometry, boundary);
      }
    };
    const onCompositionStart = () => hide();
    const onCompositionEnd = () => scheduleActiveSync();
    nextRoot.addEventListener("pointermove", onRootPointerMove);
    nextRoot.addEventListener("pointerdown", onRootPointerDown, true);
    nextRoot.addEventListener("compositionstart", onCompositionStart);
    nextRoot.addEventListener("compositionend", onCompositionEnd);
    rootCleanup = () => {
      nextRoot.removeEventListener("pointermove", onRootPointerMove);
      nextRoot.removeEventListener("pointerdown", onRootPointerDown, true);
      nextRoot.removeEventListener("compositionstart", onCompositionStart);
      nextRoot.removeEventListener("compositionend", onCompositionEnd);
    };

    const onDocumentPointerMove = (event: PointerEvent) => {
      if (gesture !== null) {
        previewGesture(event);
        return;
      }
      if (
        active !== null &&
        !nextRoot.contains(event.target as Node) &&
        !pointInExpandedTableRect(
          event.clientX,
          event.clientY,
          active.viewport,
          plan.handleSize / 2,
        )
      ) {
        hide();
      }
    };
    const onPointerUp = (event: PointerEvent) => completeGesture(event);
    const onPointerCancel = (event: PointerEvent) => {
      if (gesture?.pointerId === event.pointerId) {
        cancelGesture();
      }
    };
    const onLostPointerCapture = (event: PointerEvent) => {
      if (gesture?.pointerId === event.pointerId) {
        cancelGesture();
      }
    };
    const onVisibilityChange = () => {
      if (ownerDocument.visibilityState !== "visible") {
        hide();
      }
    };
    const onViewportMutation = () => {
      cancelGesture();
      scheduleActiveSync();
    };
    ownerDocument.addEventListener("pointermove", onDocumentPointerMove);
    ownerDocument.addEventListener("pointerup", onPointerUp);
    ownerDocument.addEventListener("pointercancel", onPointerCancel);
    ownerDocument.addEventListener(
      "lostpointercapture",
      onLostPointerCapture,
      true,
    );
    ownerDocument.addEventListener("visibilitychange", onVisibilityChange);
    view?.addEventListener("blur", hide);
    const viewportInvalidationCleanup =
      view === null
        ? () => {}
        : registerDomViewportInvalidation(view, onViewportMutation);
    viewportCleanup = () => {
      ownerDocument.removeEventListener("pointermove", onDocumentPointerMove);
      ownerDocument.removeEventListener("pointerup", onPointerUp);
      ownerDocument.removeEventListener("pointercancel", onPointerCancel);
      ownerDocument.removeEventListener(
        "lostpointercapture",
        onLostPointerCapture,
        true,
      );
      ownerDocument.removeEventListener("visibilitychange", onVisibilityChange);
      view?.removeEventListener("blur", hide);
      viewportInvalidationCleanup();
    };
    geometryObserver.attach(nextRoot);
  };

  return registerTableResources(
    () => () => {
      disposed = true;
      releaseTableResources(
        () => geometryScheduler.dispose(),
        () => rootCleanup(),
        () => viewportCleanup(),
        () => portalCleanup(),
        () => geometryObserver.disconnect(),
        () => hide(),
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
    () => editor.registerRootListener((nextRoot) => installForRoot(nextRoot)),
    () =>
      editor.registerUpdateListener(({ editorState }) => {
        if (gesture !== null && editorState !== gesture.editorState) {
          cancelGesture();
        }
        const tableKey = active?.snapshot.tableKey;
        if (tableKey !== undefined) {
          activateTable(tableKey);
        }
      }),
    () =>
      editor.registerEditableListener(() => {
        if (!editor.isEditable()) {
          hide();
        } else {
          scheduleActiveSync();
        }
      }),
  );
}
