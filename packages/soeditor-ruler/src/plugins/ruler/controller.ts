import type { LexicalEditor } from "lexical";
import {
  getSurfaceCompositionSource,
  isEditorComposing,
} from "@soeditor/core/surface";

import {
  DEFAULT_PAGE_FORMAT,
  normalizePageFormat,
  pageFormatsEqual,
  type PageFormat,
} from "@soeditor/pages";

import {
  SET_RULER_BLOCK_FORMAT_COMMAND,
  SET_RULER_PAGE_FORMAT_COMMAND,
} from "../../editing/commands.js";
import {
  getRulerSnapshot,
  registerRulerSnapshotListener,
  type RulerSnapshot,
} from "../../headless/snapshot.js";
import type { RulerSurfaceCapabilities } from "../../model/capabilities.js";
import {
  DEFAULT_RULER_GEOMETRY_CONFIG,
  type RulerGeometryConfig,
  type RulerPageRegionHeights,
  type RulerUnit,
} from "../../model/geometry.js";
import {
  getRulerHorizontalContentWidth,
  isRulerHorizontalHandle,
  moveRulerHorizontalHandle,
  moveRulerVerticalHandle,
  pointerDeltaToRulerDelta,
  rulerKeyboardStep,
  type RulerHandle,
  type RulerHorizontalHandle,
  type RulerHorizontalValues,
  type RulerVerticalHandle,
  type RulerVerticalValues,
} from "../../model/interaction.js";
import {
  DEFAULT_RULER_LABELS,
  buildRulerViewModel,
  deriveRulerHorizontalValues,
  deriveRulerVerticalValues,
  resolveRulerDirection,
  resolveRulerRegionHeights,
  type RulerLabels,
  type RulerViewModel,
  type RulerViewOptions,
} from "./view-model.js";

export type RulerActionStatus =
  | "started"
  | "committed"
  | "noop"
  | "readonly"
  | "stale"
  | "invalid"
  | "unsupported"
  | "cancelled";

export interface RulerActionResult {
  readonly status: RulerActionStatus;
  readonly handle?: RulerHandle;
  readonly reason?: string;
}

export type RulerStepDirection = "decrease" | "increase" | "reset";

export interface RulerViewOptionsInput {
  readonly surfaceMode?: RulerViewOptions["surfaceMode"];
  readonly zoom?: number;
  readonly unit?: RulerUnit;
  readonly labels?: Partial<RulerLabels>;
  readonly geometry?: Partial<RulerGeometryConfig>;
  readonly fallbackPageFormat?: PageFormat;
}

export interface RulerActiveGesture {
  readonly axis: "horizontal" | "vertical";
  readonly handle: RulerHandle;
  readonly startClient: number;
  readonly trackLength: number;
}

export interface RulerControllerState {
  readonly mounted: boolean;
  readonly disposed: boolean;
  readonly editable: boolean;
  readonly snapshot: RulerSnapshot;
  readonly view: RulerViewOptions;
  readonly capabilities: RulerSurfaceCapabilities;
  readonly activeGesture: RulerActiveGesture | null;
  readonly viewModel: RulerViewModel;
}

export interface RulerController {
  readonly editor: LexicalEditor;
  getState(): RulerControllerState;
  subscribe(listener: () => void): () => void;
  mount(): () => void;
  setViewOptions(options: RulerViewOptionsInput): void;
  beginDrag(
    handle: RulerHandle,
    startClient: number,
    trackLength: number,
  ): RulerActionResult;
  updateDrag(client: number, options?: { readonly fine?: boolean }): void;
  commitDrag(
    client: number,
    options?: { readonly fine?: boolean },
  ): RulerActionResult;
  cancelDrag(reason?: string): RulerActionResult;
  stepHandle(
    handle: RulerHandle,
    direction: RulerStepDirection,
    options?: { readonly fine?: boolean },
  ): RulerActionResult;
  dispose(): void;
}

interface InternalHorizontalGesture {
  readonly axis: "horizontal";
  readonly handle: RulerHorizontalHandle;
  readonly startClient: number;
  readonly trackLength: number;
  readonly values: RulerHorizontalValues;
  readonly format: PageFormat;
  readonly direction: "ltr" | "rtl";
  readonly snapshot: RulerSnapshot;
}

interface InternalVerticalGesture {
  readonly axis: "vertical";
  readonly handle: RulerVerticalHandle;
  readonly startClient: number;
  readonly trackLength: number;
  readonly values: RulerVerticalValues;
  readonly format: PageFormat;
  readonly snapshot: RulerSnapshot;
}

type InternalGesture = InternalHorizontalGesture | InternalVerticalGesture;

/**
 * Framework-agnostic ruler interaction controller.
 *
 * Creating a controller has no side effects. Call `mount()` to subscribe to
 * editor and Pages updates, and call the returned cleanup function to unmount.
 * A controller may be remounted after unmount; `dispose()` is terminal.
 */
export function createRulerController(
  editor: LexicalEditor,
  initialOptions: RulerViewOptionsInput = {},
): RulerController {
  let view = normalizeViewOptions(initialOptions, undefined);
  let snapshot = getRulerSnapshot(editor);
  let editable = editor.isEditable();
  let mounted = false;
  let disposed = false;
  let mountToken = 0;
  let unmountActive: ((notifyChange: boolean) => void) | null = null;
  let gesture: InternalGesture | null = null;
  let horizontalPreview: RulerHorizontalValues | null = null;
  let verticalPreview: RulerVerticalValues | null = null;
  const listeners = new Set<() => void>();

  const buildState = (): RulerControllerState => {
    const viewModel = buildRulerViewModel({
      snapshot,
      editable,
      view,
      activeHandle: gesture?.handle ?? null,
      horizontalPreview,
      verticalPreview,
    });
    const activeGesture: RulerActiveGesture | null =
      gesture === null
        ? null
        : Object.freeze({
            axis: gesture.axis,
            handle: gesture.handle,
            startClient: gesture.startClient,
            trackLength: gesture.trackLength,
          });
    return Object.freeze({
      mounted,
      disposed,
      editable,
      snapshot,
      view,
      capabilities: viewModel.capabilities,
      activeGesture,
      viewModel,
    });
  };

  let state = buildState();

  const notify = (): void => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  const commitState = (): void => {
    state = buildState();
    notify();
  };

  const clearGestureState = (): boolean => {
    if (
      gesture === null &&
      horizontalPreview === null &&
      verticalPreview === null
    ) {
      return false;
    }
    gesture = null;
    horizontalPreview = null;
    verticalPreview = null;
    return true;
  };

  const resolveHorizontal = (
    active: InternalHorizontalGesture,
    client: number,
    fine: boolean,
  ): RulerHorizontalValues =>
    client === active.startClient
      ? active.values
      : moveRulerHorizontalHandle(
          active.handle,
          pointerDeltaToRulerDelta(
            client - active.startClient,
            active.trackLength,
            active.format.size.width,
          ),
          active.values,
          active.format,
          active.direction,
          view.geometry,
          view.unit,
          fine,
        );

  const resolveVertical = (
    active: InternalVerticalGesture,
    client: number,
    fine: boolean,
  ): RulerVerticalValues =>
    client === active.startClient
      ? active.values
      : moveRulerVerticalHandle(
          active.handle,
          pointerDeltaToRulerDelta(
            client - active.startClient,
            active.trackLength,
            active.format.size.height,
          ),
          active.values,
          active.format,
          view.geometry,
          view.unit,
          fine,
        );

  const dispatchHorizontal = (
    handle: RulerHorizontalHandle,
    sourceSnapshot: RulerSnapshot,
    sourceFormat: PageFormat,
    nextValues: RulerHorizontalValues,
    previousValues: RulerHorizontalValues,
  ): RulerActionResult => {
    if (handle === "page-margin-left" || handle === "page-margin-right") {
      if (sourceSnapshot.page === null) {
        return Object.freeze({
          status: "invalid",
          handle,
          reason: "no-active-page",
        });
      }
      const prevMargin =
        handle === "page-margin-left"
          ? previousValues.pageMarginLeft
          : previousValues.pageMarginRight;
      const nextMargin =
        handle === "page-margin-left"
          ? nextValues.pageMarginLeft
          : nextValues.pageMarginRight;
      if (prevMargin === nextMargin) {
        return Object.freeze({ status: "noop", handle });
      }
      const committed = editor.dispatchCommand(SET_RULER_PAGE_FORMAT_COMMAND, {
        sectionKey: sourceSnapshot.page.sectionKey,
        expectedFormat: sourceSnapshot.page.format,
        patch: {
          margins:
            handle === "page-margin-left"
              ? { left: nextValues.pageMarginLeft }
              : { right: nextValues.pageMarginRight },
        },
      });
      return Object.freeze({
        status: committed ? "committed" : resolveRejectedStatus(editor),
        handle,
      });
    }

    if (sourceSnapshot.block === null) {
      return Object.freeze({
        status: "invalid",
        handle,
        reason: "no-active-block",
      });
    }

    const patch =
      handle === "paragraph-start"
        ? { startIndent: nextValues.startIndent }
        : handle === "paragraph-first-line"
          ? { firstLineIndent: nextValues.firstLineIndent }
          : { endIndent: nextValues.endIndent };

    const unchanged =
      handle === "paragraph-start"
        ? nextValues.startIndent === previousValues.startIndent &&
          sourceSnapshot.block.startIndent !== null
        : handle === "paragraph-first-line"
          ? nextValues.firstLineIndent === previousValues.firstLineIndent &&
            sourceSnapshot.block.firstLineIndent !== null
          : nextValues.endIndent === previousValues.endIndent &&
            sourceSnapshot.block.endIndent !== null;
    if (unchanged) {
      return Object.freeze({ status: "noop", handle });
    }

    const committed = editor.dispatchCommand(SET_RULER_BLOCK_FORMAT_COMMAND, {
      targets: sourceSnapshot.block.targets,
      patch,
      contentWidth: getRulerHorizontalContentWidth(nextValues, sourceFormat),
    });
    return Object.freeze({
      status: committed ? "committed" : resolveRejectedStatus(editor),
      handle,
    });
  };

  const dispatchVertical = (
    handle: RulerVerticalHandle,
    sourceSnapshot: RulerSnapshot,
    sourceFormat: PageFormat,
    nextValues: RulerVerticalValues,
    previousValues: RulerVerticalValues,
  ): RulerActionResult => {
    const page = sourceSnapshot.page;
    if (page === null) {
      return Object.freeze({
        status: "invalid",
        handle,
        reason: "no-active-page",
      });
    }
    const regionHeights = maximumRegionHeights(
      extractRegionHeights(nextValues),
      resolveRulerRegionHeights(snapshot, sourceFormat, view.surfaceMode),
    );
    const unchanged =
      handle === "page-margin-top"
        ? nextValues.pageMarginTop === previousValues.pageMarginTop &&
          nextValues.headerDistance === previousValues.headerDistance
        : handle === "page-margin-bottom"
          ? nextValues.pageMarginBottom === previousValues.pageMarginBottom &&
            nextValues.footerDistance === previousValues.footerDistance
          : handle === "header-distance"
            ? nextValues.headerDistance === previousValues.headerDistance
            : nextValues.footerDistance === previousValues.footerDistance;
    if (unchanged) {
      return Object.freeze({ status: "noop", handle });
    }

    const patch =
      handle === "page-margin-top"
        ? {
            margins: { top: nextValues.pageMarginTop },
            headerDistance: nextValues.headerDistance,
          }
        : handle === "page-margin-bottom"
          ? {
              margins: { bottom: nextValues.pageMarginBottom },
              footerDistance: nextValues.footerDistance,
            }
          : handle === "header-distance"
            ? { headerDistance: nextValues.headerDistance }
            : { footerDistance: nextValues.footerDistance };

    const committed = editor.dispatchCommand(SET_RULER_PAGE_FORMAT_COMMAND, {
      sectionKey: page.sectionKey,
      expectedFormat: page.format,
      regionHeights,
      patch,
    });
    return Object.freeze({
      status: committed ? "committed" : resolveRejectedStatus(editor),
      handle,
    });
  };

  const validateHandleAction = (
    handle: RulerHandle,
  ): RulerActionResult | null => {
    if (disposed) {
      return Object.freeze({
        status: "cancelled",
        handle,
        reason: "disposed",
      });
    }
    if (!editable || !editor.isEditable()) {
      return Object.freeze({
        status: "readonly",
        handle,
        reason: "editor-readonly",
      });
    }
    if (isEditorComposing(editor)) {
      return Object.freeze({
        status: "cancelled",
        handle,
        reason: "composing",
      });
    }
    const handleModel = findHandleViewModel(state.viewModel, handle);
    if (handleModel === undefined) {
      return Object.freeze({
        status: "invalid",
        handle,
        reason: "unknown-handle",
      });
    }
    if (handleModel.unsupported) {
      return Object.freeze({
        status: "unsupported",
        handle,
        reason: "surface-unsupported",
      });
    }
    if (handleModel.hidden || handleModel.disabled) {
      return Object.freeze({
        status: "invalid",
        handle,
        reason: handleModel.hidden ? "handle-hidden" : "handle-disabled",
      });
    }
    return null;
  };

  const mount = (): (() => void) => {
    if (disposed) {
      throw new Error("Ruler controller has been disposed");
    }
    if (mounted) {
      throw new Error("Ruler controller is already mounted");
    }

    const token = ++mountToken;
    let unregisterSnapshot: (() => void) | null = null;
    let unregisterEditable: (() => void) | null = null;
    let unregisterComposition: (() => void) | null = null;

    const releaseSubscriptions = (): void => {
      const errors: unknown[] = [];
      for (const unregister of [
        unregisterComposition,
        unregisterEditable,
        unregisterSnapshot,
      ]) {
        if (unregister === null) {
          continue;
        }
        try {
          unregister();
        } catch (error) {
          errors.push(error);
        }
      }
      unregisterComposition = null;
      unregisterEditable = null;
      unregisterSnapshot = null;
      if (errors.length > 0) {
        throw new AggregateError(
          errors,
          "Ruler controller unmount cleanup failed",
        );
      }
    };

    try {
      let initialDelivery = true;
      unregisterSnapshot = registerRulerSnapshotListener(editor, (next) => {
        if (token !== mountToken || !mounted) {
          if (initialDelivery) {
            snapshot = next;
          }
          return;
        }
        const changedDuringGesture = gesture !== null && next !== snapshot;
        snapshot = next;
        if (changedDuringGesture) {
          clearGestureState();
        }
        commitState();
      });
      initialDelivery = false;
      editable = editor.isEditable();
      unregisterEditable = editor.registerEditableListener((nextEditable) => {
        if (token !== mountToken || !mounted) {
          return;
        }
        if (editable === nextEditable) {
          return;
        }
        editable = nextEditable;
        if (!editable) {
          clearGestureState();
        }
        commitState();
      });
      unregisterComposition = getSurfaceCompositionSource(editor).subscribe(
        () => {
          if (token !== mountToken || !mounted) {
            return;
          }
          if (isEditorComposing(editor) && clearGestureState()) {
            commitState();
          }
        },
      );
    } catch (error) {
      try {
        releaseSubscriptions();
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          "Ruler controller mount and rollback failed",
        );
      }
      throw error;
    }

    mounted = true;
    const teardown = (notifyChange: boolean): void => {
      if (token !== mountToken || !mounted) {
        return;
      }
      mounted = false;
      unmountActive = null;
      clearGestureState();
      try {
        releaseSubscriptions();
      } finally {
        if (notifyChange) {
          commitState();
        }
      }
    };
    unmountActive = teardown;
    commitState();
    return () => teardown(true);
  };

  const setViewOptions = (patch: RulerViewOptionsInput): void => {
    if (disposed) {
      throw new Error("Ruler controller has been disposed");
    }
    const nextView = normalizeViewOptions(patch, view);
    if (viewOptionsEqual(view, nextView) && gesture === null) {
      return;
    }
    view = nextView;
    clearGestureState();
    commitState();
  };

  const beginDrag = (
    handle: RulerHandle,
    startClient: number,
    trackLength: number,
  ): RulerActionResult => {
    const blocked = validateHandleAction(handle);
    if (blocked !== null) {
      return blocked;
    }
    if (gesture !== null) {
      return Object.freeze({
        status: "cancelled",
        handle,
        reason: "drag-already-active",
      });
    }
    if (
      !Number.isFinite(startClient) ||
      !Number.isFinite(trackLength) ||
      trackLength <= 0
    ) {
      return Object.freeze({
        status: "invalid",
        handle,
        reason: "invalid-geometry",
      });
    }

    const format = snapshot.page?.format ?? view.fallbackPageFormat;
    if (isRulerHorizontalHandle(handle)) {
      const values = deriveRulerHorizontalValues(snapshot, format);
      gesture = {
        axis: "horizontal",
        handle,
        startClient,
        trackLength,
        values,
        format,
        direction: resolveRulerDirection(snapshot),
        snapshot,
      };
      horizontalPreview = values;
      verticalPreview = null;
    } else {
      const values = deriveRulerVerticalValues(
        snapshot,
        format,
        view.surfaceMode,
      );
      gesture = {
        axis: "vertical",
        handle,
        startClient,
        trackLength,
        values,
        format,
        snapshot,
      };
      verticalPreview = values;
      horizontalPreview = null;
    }
    commitState();
    return Object.freeze({ status: "started", handle });
  };

  const updateDrag = (
    client: number,
    options: { readonly fine?: boolean } = {},
  ): void => {
    const active = gesture;
    if (disposed || active === null) {
      return;
    }
    if (!Number.isFinite(client)) {
      cancelDrag("invalid-client");
      return;
    }
    const fine = options.fine ?? false;
    try {
      if (active.axis === "horizontal") {
        const next = resolveHorizontal(active, client, fine);
        if (horizontalValuesEqual(horizontalPreview, next)) {
          return;
        }
        horizontalPreview = next;
      } else {
        const next = resolveVertical(active, client, fine);
        if (verticalValuesEqual(verticalPreview, next)) {
          return;
        }
        verticalPreview = next;
      }
    } catch {
      cancelDrag("invalid-preview");
      return;
    }
    commitState();
  };

  const commitDrag = (
    client: number,
    options: { readonly fine?: boolean } = {},
  ): RulerActionResult => {
    const active = gesture;
    if (disposed) {
      return Object.freeze({ status: "cancelled", reason: "disposed" });
    }
    if (active === null) {
      return Object.freeze({ status: "noop" });
    }
    if (!Number.isFinite(client)) {
      clearGestureState();
      commitState();
      return Object.freeze({
        status: "invalid",
        handle: active.handle,
        reason: "invalid-client",
      });
    }
    if (client === active.startClient) {
      clearGestureState();
      commitState();
      return Object.freeze({ status: "noop", handle: active.handle });
    }

    const fine = options.fine ?? false;
    let result: RulerActionResult;
    try {
      if (active.axis === "horizontal") {
        const nextValues = resolveHorizontal(active, client, fine);
        clearGestureState();
        result = dispatchHorizontal(
          active.handle,
          active.snapshot,
          active.format,
          nextValues,
          active.values,
        );
      } else {
        const nextValues = resolveVertical(active, client, fine);
        clearGestureState();
        result = dispatchVertical(
          active.handle,
          active.snapshot,
          active.format,
          nextValues,
          active.values,
        );
      }
    } catch {
      clearGestureState();
      commitState();
      return Object.freeze({
        status: "invalid",
        handle: active.handle,
        reason: "invalid-commit",
      });
    }
    commitState();
    return result;
  };

  const cancelDrag = (reason?: string): RulerActionResult => {
    const active = gesture;
    if (active === null) {
      return Object.freeze({ status: "noop" });
    }
    clearGestureState();
    commitState();
    return Object.freeze({
      status: "cancelled",
      handle: active.handle,
      ...(reason === undefined ? {} : { reason }),
    });
  };

  const stepHandle = (
    handle: RulerHandle,
    direction: RulerStepDirection,
    options: { readonly fine?: boolean } = {},
  ): RulerActionResult => {
    if (gesture !== null) {
      return Object.freeze({
        status: "cancelled",
        handle,
        reason: "drag-active",
      });
    }
    const blocked = validateHandleAction(handle);
    if (blocked !== null) {
      return blocked;
    }

    const fine = options.fine ?? false;
    const step = rulerKeyboardStep(view.unit, fine);
    const format = snapshot.page?.format ?? view.fallbackPageFormat;

    if (isRulerHorizontalHandle(handle)) {
      const textDirection = resolveRulerDirection(snapshot);
      const current = deriveRulerHorizontalValues(snapshot, format);
      const delta = computeHorizontalStepDelta(
        handle,
        direction,
        step,
        current,
        textDirection,
      );
      let next: RulerHorizontalValues;
      try {
        next = moveRulerHorizontalHandle(
          handle,
          delta,
          current,
          format,
          textDirection,
          view.geometry,
          view.unit,
          true,
        );
      } catch {
        return Object.freeze({
          status: "invalid",
          handle,
          reason: "clamp-failed",
        });
      }
      return dispatchHorizontal(handle, snapshot, format, next, current);
    }

    const current = deriveRulerVerticalValues(
      snapshot,
      format,
      view.surfaceMode,
    );
    const delta = computeVerticalStepDelta(handle, direction, step, current);
    let next: RulerVerticalValues;
    try {
      next = moveRulerVerticalHandle(
        handle,
        delta,
        current,
        format,
        view.geometry,
        view.unit,
        true,
      );
    } catch {
      return Object.freeze({
        status: "invalid",
        handle,
        reason: "clamp-failed",
      });
    }
    return dispatchVertical(handle, snapshot, format, next, current);
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    const activeUnmount = unmountActive;
    unmountActive = null;
    let unmountError: unknown = null;
    if (activeUnmount !== null) {
      try {
        activeUnmount(false);
      } catch (error) {
        unmountError = error;
      }
    }
    disposed = true;
    mounted = false;
    mountToken += 1;
    clearGestureState();
    commitState();
    listeners.clear();
    if (unmountError !== null) {
      throw unmountError;
    }
  };

  return Object.freeze({
    editor,
    getState: () => state,
    subscribe(listener: () => void): () => void {
      if (typeof listener !== "function") {
        throw new TypeError("Ruler controller listener must be a function");
      }
      if (disposed) {
        return () => {};
      }
      listeners.add(listener);
      let subscribed = true;
      return () => {
        if (!subscribed) {
          return;
        }
        subscribed = false;
        listeners.delete(listener);
      };
    },
    mount,
    setViewOptions,
    beginDrag,
    updateDrag,
    commitDrag,
    cancelDrag,
    stepHandle,
    dispose,
  });
}

function computeHorizontalStepDelta(
  handle: RulerHorizontalHandle,
  direction: RulerStepDirection,
  step: number,
  values: RulerHorizontalValues,
  textDirection: "ltr" | "rtl",
): number {
  if (direction === "decrease") {
    return -step;
  }
  if (direction === "increase") {
    return step;
  }
  switch (handle) {
    case "page-margin-left":
      return -values.pageMarginLeft;
    case "page-margin-right":
      return values.pageMarginRight;
    case "paragraph-start":
      return textDirection === "rtl" ? values.startIndent : -values.startIndent;
    case "paragraph-first-line":
      return textDirection === "rtl"
        ? values.firstLineIndent
        : -values.firstLineIndent;
    case "paragraph-end":
      return textDirection === "rtl" ? -values.endIndent : values.endIndent;
  }
}

function computeVerticalStepDelta(
  handle: RulerVerticalHandle,
  direction: RulerStepDirection,
  step: number,
  values: RulerVerticalValues,
): number {
  if (direction === "decrease") {
    return -step;
  }
  if (direction === "increase") {
    return step;
  }
  switch (handle) {
    case "page-margin-top":
      return -values.pageMarginTop;
    case "page-margin-bottom":
      return values.pageMarginBottom;
    case "header-distance":
      return -values.headerDistance;
    case "footer-distance":
      return values.footerDistance;
  }
}

function findHandleViewModel(viewModel: RulerViewModel, handle: RulerHandle) {
  return (
    viewModel.horizontal.handles.find((item) => item.id === handle) ??
    viewModel.vertical.handles.find((item) => item.id === handle)
  );
}

function resolveRejectedStatus(editor: LexicalEditor): RulerActionStatus {
  return editor.isEditable() ? "stale" : "readonly";
}

function extractRegionHeights(
  values: RulerVerticalValues,
): RulerPageRegionHeights {
  return Object.freeze({
    header: values.headerHeight ?? 0,
    footer: values.footerHeight ?? 0,
  });
}

function maximumRegionHeights(
  first: RulerPageRegionHeights,
  second: RulerPageRegionHeights,
): RulerPageRegionHeights {
  return Object.freeze({
    header: Math.max(first.header, second.header),
    footer: Math.max(first.footer, second.footer),
  });
}

function normalizeViewOptions(
  input: RulerViewOptionsInput,
  previous: RulerViewOptions | undefined,
): RulerViewOptions {
  const zoom = input.zoom ?? previous?.zoom ?? 100;
  if (!Number.isFinite(zoom) || zoom <= 0) {
    throw new RangeError("Ruler zoom must be positive and finite");
  }
  const geometry = Object.freeze({
    ...(previous?.geometry ?? DEFAULT_RULER_GEOMETRY_CONFIG),
    ...input.geometry,
  });
  if (
    !Number.isFinite(geometry.minimumTextWidth) ||
    geometry.minimumTextWidth <= 0 ||
    !Number.isFinite(geometry.minimumTextHeight) ||
    geometry.minimumTextHeight <= 0
  ) {
    throw new RangeError(
      "Ruler minimum text dimensions must be positive and finite",
    );
  }
  const labels = Object.freeze({
    ...(previous?.labels ?? DEFAULT_RULER_LABELS),
    ...input.labels,
  });
  const fallbackPageFormat = normalizePageFormat(
    input.fallbackPageFormat ??
      previous?.fallbackPageFormat ??
      DEFAULT_PAGE_FORMAT,
  );
  return Object.freeze({
    surfaceMode: input.surfaceMode ?? previous?.surfaceMode ?? "dom",
    zoom,
    unit: input.unit ?? previous?.unit ?? "centimeter",
    labels,
    geometry,
    fallbackPageFormat,
  });
}

function viewOptionsEqual(
  left: RulerViewOptions,
  right: RulerViewOptions,
): boolean {
  return (
    left.surfaceMode === right.surfaceMode &&
    left.zoom === right.zoom &&
    left.unit === right.unit &&
    left.geometry.minimumTextWidth === right.geometry.minimumTextWidth &&
    left.geometry.minimumTextHeight === right.geometry.minimumTextHeight &&
    pageFormatsEqual(left.fallbackPageFormat, right.fallbackPageFormat) &&
    labelsEqual(left.labels, right.labels)
  );
}

function labelsEqual(left: RulerLabels, right: RulerLabels): boolean {
  return (
    left.horizontalRuler === right.horizontalRuler &&
    left.verticalRuler === right.verticalRuler &&
    left.pageMarginLeft === right.pageMarginLeft &&
    left.pageMarginRight === right.pageMarginRight &&
    left.pageMarginTop === right.pageMarginTop &&
    left.pageMarginBottom === right.pageMarginBottom &&
    left.paragraphStart === right.paragraphStart &&
    left.paragraphFirstLine === right.paragraphFirstLine &&
    left.paragraphEnd === right.paragraphEnd &&
    left.headerDistance === right.headerDistance &&
    left.footerDistance === right.footerDistance &&
    left.mixedValue === right.mixedValue &&
    left.unsupportedInCanvas === right.unsupportedInCanvas
  );
}

function horizontalValuesEqual(
  left: RulerHorizontalValues | null,
  right: RulerHorizontalValues,
): boolean {
  return (
    left !== null &&
    left.pageMarginLeft === right.pageMarginLeft &&
    left.pageMarginRight === right.pageMarginRight &&
    left.startIndent === right.startIndent &&
    left.firstLineIndent === right.firstLineIndent &&
    left.endIndent === right.endIndent
  );
}

function verticalValuesEqual(
  left: RulerVerticalValues | null,
  right: RulerVerticalValues,
): boolean {
  return (
    left !== null &&
    left.pageMarginTop === right.pageMarginTop &&
    left.pageMarginBottom === right.pageMarginBottom &&
    left.headerDistance === right.headerDistance &&
    left.footerDistance === right.footerDistance
  );
}
