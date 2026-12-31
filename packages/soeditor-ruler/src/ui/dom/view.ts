import type { LexicalEditor } from "lexical";

import type {
  RulerHandle,
  RulerHorizontalHandle,
  RulerVerticalHandle,
} from "../../model/interaction.js";
import {
  createRulerController,
  type RulerController,
  type RulerControllerState,
  type RulerViewOptionsInput,
} from "../../plugins/ruler/controller.js";
import type {
  RulerGuideViewModel,
  RulerHandleViewModel,
  RulerHorizontalViewModel,
  RulerLabels,
  RulerVerticalViewModel,
  RulerVerticalViewTick,
  RulerViewSegment,
  RulerViewTick,
} from "../../plugins/ruler/view-model.js";

export interface MountRulerViewCommonOptions {
  readonly horizontalRoot: HTMLElement;
  readonly verticalRoot?: HTMLElement;
  /**
   * View-only clipping and guide-line boundary. Defaults to the nearest common
   * owner of the ruler roots.
   */
  readonly layoutRoot?: HTMLElement;
  /**
   * Explicit host container for drag guides and value tooltips. Defaults to
   * `layoutRoot` so overlays remain visible inside fullscreen elements.
   */
  readonly overlayRoot?: HTMLElement;
  /**
   * Optional view-only page locator. Its viewport offset aligns the ruler with
   * the rendered page; PageFormat remains the sole source of page dimensions.
   */
  readonly pageElement?: HTMLElement | (() => HTMLElement | null);
}

export interface MountRulerViewWithControllerOptions extends MountRulerViewCommonOptions {
  readonly controller: RulerController;
}

export interface MountRulerViewWithEditorOptions
  extends MountRulerViewCommonOptions, RulerViewOptionsInput {
  readonly editor: LexicalEditor;
}

export type MountRulerViewOptions =
  MountRulerViewWithControllerOptions | MountRulerViewWithEditorOptions;

export interface RulerViewHandle {
  readonly controller: RulerController;
  readonly horizontalElement: HTMLElement;
  readonly verticalElement: HTMLElement | null;
  getState(): RulerControllerState;
  setViewOptions(options: RulerViewOptionsInput): void;
  refreshLayout(): void;
  dispose(): void;
}

interface HorizontalDom {
  readonly root: HTMLElement;
  readonly viewport: HTMLElement;
  readonly track: HTMLElement;
  readonly segmentsHost: HTMLElement;
  readonly ticksHost: HTMLElement;
  readonly handles: ReadonlyMap<RulerHorizontalHandle, HTMLButtonElement>;
}

interface VerticalDom {
  readonly root: HTMLElement;
  readonly track: HTMLElement;
  readonly topShade: HTMLElement;
  readonly bottomShade: HTMLElement;
  readonly ticksHost: HTMLElement;
  readonly handles: ReadonlyMap<RulerVerticalHandle, HTMLButtonElement>;
}

interface OverlayDom {
  readonly verticalGuide: HTMLElement;
  readonly horizontalGuide: HTMLElement;
  readonly valueTooltip: HTMLElement;
}

interface ActivePointerCapture {
  readonly axis: "horizontal" | "vertical";
  readonly pointerId: number;
  readonly owner: HTMLButtonElement;
}

const HORIZONTAL_HANDLE_ORDER: readonly RulerHorizontalHandle[] = Object.freeze(
  [
    "page-margin-left",
    "paragraph-first-line",
    "paragraph-start",
    "paragraph-end",
    "page-margin-right",
  ],
);

const VERTICAL_HANDLE_ORDER: readonly RulerVerticalHandle[] = Object.freeze([
  "page-margin-top",
  "header-distance",
  "footer-distance",
  "page-margin-bottom",
]);

export function mountRulerView(
  options: MountRulerViewOptions,
): RulerViewHandle {
  validateMountRoot(options.horizontalRoot, "horizontalRoot");
  const ownerDocument = options.horizontalRoot.ownerDocument;
  if (ownerDocument.defaultView === null) {
    throw new Error("Ruler roots must belong to a document with a window");
  }
  const ownerWindow = ownerDocument.defaultView;

  if (options.verticalRoot !== undefined) {
    if (options.verticalRoot === options.horizontalRoot) {
      throw new Error("Ruler roots must be distinct");
    }
    validateMountRoot(options.verticalRoot, "verticalRoot");
    if (options.verticalRoot.ownerDocument !== ownerDocument) {
      throw new Error("Ruler roots must belong to the same document");
    }
  }
  if (options.layoutRoot !== undefined) {
    validateConnectedHost(options.layoutRoot, ownerDocument, "layoutRoot");
  }
  if (options.overlayRoot !== undefined) {
    validateConnectedHost(options.overlayRoot, ownerDocument, "overlayRoot");
  }
  if (
    typeof options.pageElement !== "function" &&
    options.pageElement !== undefined &&
    options.pageElement.ownerDocument !== ownerDocument
  ) {
    throw new Error("Ruler pageElement must belong to the ruler document");
  }

  const ownsController = !("controller" in options);
  const controller = ownsController
    ? createRulerController(options.editor, options)
    : options.controller;

  if (controller.getState().disposed) {
    throw new Error("Ruler controller has been disposed");
  }

  const initialState = controller.getState();
  const horizontal = createHorizontalDom(
    ownerDocument,
    initialState.view.labels,
  );
  const vertical =
    options.verticalRoot === undefined
      ? null
      : createVerticalDom(ownerDocument, initialState.view.labels);

  const layoutRoot =
    options.layoutRoot ??
    commonElementOwner(options.horizontalRoot, options.verticalRoot) ??
    options.horizontalRoot.parentElement ??
    ownerDocument.documentElement;
  const overlayRoot = options.overlayRoot ?? layoutRoot;
  const overlays = createOverlayDom(ownerDocument);

  let activePointer: ActivePointerCapture | null = null;
  let layoutFrame = 0;
  let disposed = false;
  let observedPageElement: HTMLElement | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let unmountOwnedController: (() => void) | null = null;
  let unsubscribeController: (() => void) | null = null;

  const releaseActivePointer = (): void => {
    const active = activePointer;
    activePointer = null;
    if (active !== null) {
      releaseCapture(active.owner, active.pointerId);
    }
  };

  const renderFromState = (state: RulerControllerState): void => {
    if (disposed) {
      return;
    }
    if (state.activeGesture === null && activePointer !== null) {
      releaseActivePointer();
    }
    const { viewModel, view } = state;
    horizontal.root.setAttribute("aria-label", view.labels.horizontalRuler);
    renderHorizontalDom(horizontal, viewModel.horizontal, view.surfaceMode);
    if (vertical !== null) {
      vertical.root.setAttribute("aria-label", view.labels.verticalRuler);
      renderVerticalDom(vertical, viewModel.vertical, view.surfaceMode);
    }
    renderLayout(state);
  };

  const renderLayout = (state = controller.getState()): void => {
    if (disposed) {
      return;
    }
    const pageElement = resolvePageElement(options.pageElement, layoutRoot);
    if (observedPageElement !== pageElement) {
      if (observedPageElement !== null) {
        resizeObserver?.unobserve(observedPageElement);
      }
      observedPageElement = pageElement;
      if (pageElement !== null) {
        resizeObserver?.observe(pageElement);
      }
    }
    alignRulerTracks(
      horizontal,
      vertical,
      pageElement,
      state.viewModel.horizontal,
      state.viewModel.vertical,
    );
    renderGuideOverlay(
      overlays,
      state.viewModel.guide,
      layoutRoot,
      horizontal,
      vertical,
    );
  };

  const scheduleLayout = (): void => {
    if (disposed || layoutFrame !== 0) {
      return;
    }
    layoutFrame = ownerWindow.requestAnimationFrame(() => {
      layoutFrame = 0;
      renderLayout();
    });
  };

  const beginPointer = (
    event: PointerEvent,
    axis: "horizontal" | "vertical",
    track: HTMLElement,
  ): void => {
    const owner = rulerHandleFromEvent(event, track);
    if (
      owner === null ||
      event.button !== 0 ||
      !event.isPrimary ||
      owner.disabled ||
      owner.hidden ||
      activePointer !== null
    ) {
      return;
    }
    const client = axis === "horizontal" ? event.clientX : event.clientY;
    const rect = track.getBoundingClientRect();
    const trackLength = axis === "horizontal" ? rect.width : rect.height;
    if (
      !Number.isFinite(client) ||
      !Number.isFinite(trackLength) ||
      trackLength <= 0
    ) {
      return;
    }
    const handle = owner.dataset.rulerHandle as RulerHandle;
    if (!capturePointer(owner, event.pointerId)) {
      return;
    }
    const result = controller.beginDrag(handle, client, trackLength);
    if (result.status !== "started") {
      releaseCapture(owner, event.pointerId);
      return;
    }
    activePointer = { axis, pointerId: event.pointerId, owner };
    event.preventDefault();
    event.stopPropagation();
    owner.focus({ preventScroll: true });
  };

  const onHorizontalPointerDown = (event: PointerEvent): void => {
    beginPointer(event, "horizontal", horizontal.track);
  };

  const onVerticalPointerDown = (event: PointerEvent): void => {
    if (vertical !== null) {
      beginPointer(event, "vertical", vertical.track);
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    const active = activePointer;
    if (active === null || active.pointerId !== event.pointerId) {
      return;
    }
    event.preventDefault();
    const client = active.axis === "horizontal" ? event.clientX : event.clientY;
    controller.updateDrag(client, { fine: event.altKey });
  };

  const onPointerUp = (event: PointerEvent): void => {
    const active = activePointer;
    if (active === null || active.pointerId !== event.pointerId) {
      return;
    }
    const client = active.axis === "horizontal" ? event.clientX : event.clientY;
    releaseActivePointer();
    if (Number.isFinite(client)) {
      event.preventDefault();
    }
    controller.commitDrag(client, { fine: event.altKey });
  };

  const onPointerCancel = (event: PointerEvent): void => {
    if (activePointer?.pointerId === event.pointerId) {
      releaseActivePointer();
      controller.cancelDrag("pointer-cancel");
    }
  };

  const onLostPointerCapture = (event: PointerEvent): void => {
    if (activePointer?.pointerId === event.pointerId) {
      releaseActivePointer();
      controller.cancelDrag("lost-pointer-capture");
    }
  };

  const onWindowBlur = (): void => {
    if (activePointer !== null) {
      releaseActivePointer();
      controller.cancelDrag("window-blur");
    }
  };

  const onCompositionStart = (): void => {
    if (activePointer !== null) {
      releaseActivePointer();
      controller.cancelDrag("composition-start");
    }
  };

  const onVisibilityChange = (): void => {
    if (ownerDocument.visibilityState === "hidden" && activePointer !== null) {
      releaseActivePointer();
      controller.cancelDrag("visibility-hidden");
    }
  };

  const onWindowKeyDown = (event: KeyboardEvent): void => {
    if (
      event.key === "Escape" &&
      (activePointer !== null || controller.getState().activeGesture !== null)
    ) {
      event.preventDefault();
      releaseActivePointer();
      controller.cancelDrag("escape");
    }
  };

  const onTrackKeyDown = (
    event: KeyboardEvent,
    axis: "horizontal" | "vertical",
    track: HTMLElement,
  ): void => {
    const owner = rulerHandleFromEvent(event, track);
    if (
      owner === null ||
      owner.disabled ||
      owner.hidden ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const direction = keyboardDirection(axis, event.key);
    if (direction === null) {
      return;
    }
    const handle = owner.dataset.rulerHandle as RulerHandle;
    const result = controller.stepHandle(handle, direction, {
      fine: event.altKey,
    });
    if (result.status === "committed" || result.status === "noop") {
      event.preventDefault();
    }
  };

  const onHorizontalKeyDown = (event: KeyboardEvent): void => {
    onTrackKeyDown(event, "horizontal", horizontal.track);
  };

  const onVerticalKeyDown = (event: KeyboardEvent): void => {
    if (vertical !== null) {
      onTrackKeyDown(event, "vertical", vertical.track);
    }
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    releaseActivePointer();
    runCleanup([
      () => unsubscribeController?.(),
      () => {
        if (ownsController) {
          unmountOwnedController = null;
          controller.dispose();
        }
      },
      () => resizeObserver?.disconnect(),
      () => {
        if (layoutFrame !== 0) {
          ownerWindow.cancelAnimationFrame(layoutFrame);
          layoutFrame = 0;
        }
      },
      () =>
        horizontal.track.removeEventListener(
          "pointerdown",
          onHorizontalPointerDown,
        ),
      () =>
        horizontal.track.removeEventListener(
          "lostpointercapture",
          onLostPointerCapture,
        ),
      () =>
        horizontal.track.removeEventListener("keydown", onHorizontalKeyDown),
      () =>
        vertical?.track.removeEventListener(
          "pointerdown",
          onVerticalPointerDown,
        ),
      () =>
        vertical?.track.removeEventListener(
          "lostpointercapture",
          onLostPointerCapture,
        ),
      () => vertical?.track.removeEventListener("keydown", onVerticalKeyDown),
      () => ownerWindow.removeEventListener("pointermove", onPointerMove),
      () => ownerWindow.removeEventListener("pointerup", onPointerUp),
      () => ownerWindow.removeEventListener("pointercancel", onPointerCancel),
      () => ownerWindow.removeEventListener("keydown", onWindowKeyDown),
      () => ownerWindow.removeEventListener("blur", onWindowBlur),
      () => ownerWindow.removeEventListener("resize", scheduleLayout),
      () => ownerDocument.removeEventListener("scroll", scheduleLayout, true),
      () =>
        ownerDocument.removeEventListener(
          "compositionstart",
          onCompositionStart,
          true,
        ),
      () =>
        ownerDocument.removeEventListener(
          "visibilitychange",
          onVisibilityChange,
        ),
      () => horizontal.root.remove(),
      () => vertical?.root.remove(),
      () => overlays.verticalGuide.remove(),
      () => overlays.horizontalGuide.remove(),
      () => overlays.valueTooltip.remove(),
    ]);
  };

  try {
    options.horizontalRoot.append(horizontal.root);
    options.verticalRoot?.append(vertical!.root);
    overlayRoot.append(
      overlays.verticalGuide,
      overlays.horizontalGuide,
      overlays.valueTooltip,
    );

    horizontal.track.addEventListener("pointerdown", onHorizontalPointerDown);
    horizontal.track.addEventListener(
      "lostpointercapture",
      onLostPointerCapture,
    );
    horizontal.track.addEventListener("keydown", onHorizontalKeyDown);
    vertical?.track.addEventListener("pointerdown", onVerticalPointerDown);
    vertical?.track.addEventListener(
      "lostpointercapture",
      onLostPointerCapture,
    );
    vertical?.track.addEventListener("keydown", onVerticalKeyDown);
    ownerWindow.addEventListener("pointermove", onPointerMove, {
      passive: false,
    });
    ownerWindow.addEventListener("pointerup", onPointerUp);
    ownerWindow.addEventListener("pointercancel", onPointerCancel);
    ownerWindow.addEventListener("keydown", onWindowKeyDown);
    ownerWindow.addEventListener("blur", onWindowBlur);
    ownerWindow.addEventListener("resize", scheduleLayout);
    ownerDocument.addEventListener("scroll", scheduleLayout, true);
    ownerDocument.addEventListener(
      "compositionstart",
      onCompositionStart,
      true,
    );
    ownerDocument.addEventListener("visibilitychange", onVisibilityChange);

    const ResizeObserverConstructor = ownerWindow.ResizeObserver;
    resizeObserver =
      ResizeObserverConstructor === undefined
        ? null
        : new ResizeObserverConstructor(scheduleLayout);
    resizeObserver?.observe(options.horizontalRoot);
    if (options.verticalRoot !== undefined) {
      resizeObserver?.observe(options.verticalRoot);
    }
    resizeObserver?.observe(layoutRoot);

    unsubscribeController = controller.subscribe(() => {
      renderFromState(controller.getState());
    });
    if (ownsController) {
      unmountOwnedController = controller.mount();
    }
    renderFromState(controller.getState());
    scheduleLayout();
  } catch (error) {
    try {
      dispose();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Ruler view mount and cleanup failed",
      );
    }
    throw error;
  }

  // Silence unused tracking reference when controller disposal owns unmount.
  void unmountOwnedController;

  return Object.freeze({
    controller,
    horizontalElement: horizontal.root,
    verticalElement: vertical?.root ?? null,
    getState: () => controller.getState(),
    setViewOptions(next: RulerViewOptionsInput): void {
      assertActive(disposed);
      controller.setViewOptions(next);
    },
    refreshLayout(): void {
      assertActive(disposed);
      renderFromState(controller.getState());
    },
    dispose,
  });
}

function createHorizontalDom(
  document: Document,
  labels: RulerLabels,
): HorizontalDom {
  const root = createElement(document, "div", "soeditor-ruler-horizontal");
  root.setAttribute("aria-label", labels.horizontalRuler);
  const corner = createElement(document, "div", "soeditor-ruler-corner");
  corner.setAttribute("aria-hidden", "true");
  const viewport = createElement(
    document,
    "div",
    "soeditor-ruler-horizontal-viewport",
  );
  const track = createElement(
    document,
    "div",
    "soeditor-ruler-horizontal-track",
  );
  const segmentsHost = createElement(
    document,
    "div",
    "soeditor-ruler-segments",
  );
  segmentsHost.setAttribute("aria-hidden", "true");
  const ticksHost = createElement(document, "div", "soeditor-ruler-ticks");
  ticksHost.setAttribute("aria-hidden", "true");
  track.append(segmentsHost, ticksHost);

  const handles = new Map<RulerHorizontalHandle, HTMLButtonElement>();
  for (const id of HORIZONTAL_HANDLE_ORDER) {
    const button = createHandleButton(document, id, "horizontal");
    handles.set(id, button);
    track.append(button);
  }
  viewport.append(track);
  root.append(corner, viewport);
  return { root, viewport, track, segmentsHost, ticksHost, handles };
}

function createVerticalDom(
  document: Document,
  labels: RulerLabels,
): VerticalDom {
  const root = createElement(document, "div", "soeditor-ruler-vertical");
  root.setAttribute("aria-label", labels.verticalRuler);
  const track = createElement(document, "div", "soeditor-ruler-vertical-track");
  const topShade = createElement(
    document,
    "div",
    "soeditor-ruler-page-shade soeditor-ruler-page-shade-top",
  );
  topShade.setAttribute("aria-hidden", "true");
  const bottomShade = createElement(
    document,
    "div",
    "soeditor-ruler-page-shade soeditor-ruler-page-shade-bottom",
  );
  bottomShade.setAttribute("aria-hidden", "true");
  const ticksHost = createElement(document, "div", "soeditor-ruler-ticks");
  ticksHost.setAttribute("aria-hidden", "true");
  track.append(topShade, bottomShade, ticksHost);

  const handles = new Map<RulerVerticalHandle, HTMLButtonElement>();
  for (const id of VERTICAL_HANDLE_ORDER) {
    const button = createHandleButton(document, id, "vertical");
    handles.set(id, button);
    track.append(button);
  }
  root.append(track);
  return { root, track, topShade, bottomShade, ticksHost, handles };
}

function createOverlayDom(document: Document): OverlayDom {
  const verticalGuide = createElement(
    document,
    "div",
    "soeditor-ruler-drag-guide soeditor-ruler-drag-guide-vertical",
  );
  const horizontalGuide = createElement(
    document,
    "div",
    "soeditor-ruler-drag-guide soeditor-ruler-drag-guide-horizontal",
  );
  const valueTooltip = createElement(
    document,
    "div",
    "soeditor-ruler-drag-value",
  );
  verticalGuide.setAttribute("aria-hidden", "true");
  horizontalGuide.setAttribute("aria-hidden", "true");
  valueTooltip.setAttribute("aria-hidden", "true");
  verticalGuide.hidden = true;
  horizontalGuide.hidden = true;
  valueTooltip.hidden = true;
  return { verticalGuide, horizontalGuide, valueTooltip };
}

function renderHorizontalDom(
  dom: HorizontalDom,
  model: RulerHorizontalViewModel,
  surfaceMode: "dom" | "canvas",
): void {
  const dragging = model.handles.some((h) => h.dragging);
  dom.root.dataset.surfaceMode = surfaceMode;
  dom.root.dataset.pageActive = model.pageActive ? "true" : "false";
  dom.root.dataset.direction = model.direction;
  dom.track.dataset.pageActive = model.pageActive ? "true" : "false";
  dom.track.dataset.dragging = dragging ? "true" : "false";
  dom.track.style.width = `${model.scaledLength}px`;
  dom.track.style.maxWidth = "none";

  renderHorizontalSegments(dom.segmentsHost, model.segments);
  renderTicks(dom.ticksHost, model.ticks, "horizontal", model.ticksFingerprint);
  for (const handleModel of model.handles) {
    const button = dom.handles.get(handleModel.id);
    if (button !== undefined) {
      updateHandleButton(button, handleModel);
    }
  }
}

function renderVerticalDom(
  dom: VerticalDom,
  model: RulerVerticalViewModel,
  surfaceMode: "dom" | "canvas",
): void {
  const dragging = model.handles.some((h) => h.dragging);
  dom.root.hidden = !model.visible;
  dom.root.dataset.surfaceMode = surfaceMode;
  dom.root.dataset.pageActive = model.pageActive ? "true" : "false";
  dom.track.dataset.pageActive = model.pageActive ? "true" : "false";
  dom.track.dataset.activeRegion = model.activeRegion;
  dom.track.dataset.dragging = dragging ? "true" : "false";
  dom.track.style.height = `${model.scaledLength}px`;
  dom.topShade.style.height = `${model.marginTopPercent}%`;
  dom.bottomShade.style.height = `${model.marginBottomPercent}%`;

  renderTicks(dom.ticksHost, model.ticks, "vertical", model.ticksFingerprint);
  for (const handleModel of model.handles) {
    const button = dom.handles.get(handleModel.id);
    if (button !== undefined) {
      updateHandleButton(button, handleModel);
    }
  }
}

function renderHorizontalSegments(
  host: HTMLElement,
  segments: readonly RulerViewSegment[],
): void {
  const fingerprint = segments
    .map(
      (s) =>
        `${s.kind}:${s.startPercent.toFixed(4)}:${s.widthPercent.toFixed(4)}`,
    )
    .join("|");
  if (host.dataset.segmentsFingerprint === fingerprint) {
    return;
  }
  const document = host.ownerDocument;
  const existing = [...host.children] as HTMLElement[];
  segments.forEach((segment, index) => {
    const el = existing[index] ?? document.createElement("div");
    el.className = `soeditor-ruler-segment soeditor-ruler-segment-${segment.kind}`;
    el.dataset.rulerSegment = segment.kind;
    if (segment.columnIndex !== undefined) {
      el.dataset.columnIndex = String(segment.columnIndex);
    } else {
      delete el.dataset.columnIndex;
    }
    el.style.left = `${segment.startPercent}%`;
    el.style.width = `${segment.widthPercent}%`;
    if (existing[index] === undefined) {
      host.append(el);
    }
  });
  for (const extra of existing.slice(segments.length)) {
    extra.remove();
  }
  host.dataset.segmentsFingerprint = fingerprint;
}

function renderTicks(
  host: HTMLElement,
  ticks: readonly (RulerViewTick | RulerVerticalViewTick)[],
  axis: "horizontal" | "vertical",
  fingerprint: string,
): void {
  if (host.dataset.rulerTicksFingerprint === fingerprint) {
    return;
  }
  const document = host.ownerDocument;
  const existing = [...host.children] as HTMLElement[];
  ticks.forEach((tick, index) => {
    const el = existing[index] ?? document.createElement("span");
    el.className = "soeditor-ruler-tick";
    el.dataset.level = tick.level;
    el.dataset.major = tick.major ? "true" : "false";
    el.dataset.inMargin = tick.inMargin ? "true" : "false";
    el.setAttribute("aria-hidden", "true");
    if ("region" in tick) {
      el.dataset.rulerRegion = tick.region;
    } else {
      delete el.dataset.rulerRegion;
    }
    if (tick.isOrigin) {
      el.dataset.rulerOrigin = "true";
    } else {
      delete el.dataset.rulerOrigin;
    }
    if (axis === "vertical") {
      el.style.top = `${tick.percent}%`;
      el.style.left = "";
    } else {
      el.style.left = `${tick.percent}%`;
      el.style.top = "";
    }
    const existingLabel = el.firstElementChild;
    if (tick.displayLabel !== null) {
      const label = existingLabel ?? document.createElement("span");
      label.className = "soeditor-ruler-tick-label";
      label.textContent = tick.displayLabel;
      if (existingLabel === null) {
        el.append(label);
      }
    } else {
      existingLabel?.remove();
    }
    if (existing[index] === undefined) {
      host.append(el);
    }
  });
  for (const extra of existing.slice(ticks.length)) {
    extra.remove();
  }
  host.dataset.rulerTicksFingerprint = fingerprint;
}

function createHandleButton(
  document: Document,
  handle: RulerHandle,
  axis: "horizontal" | "vertical",
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.tabIndex = 0;
  button.className = "soeditor-ruler-handle";
  button.dataset.rulerHandle = handle;
  button.dataset.axis = axis;
  button.setAttribute("role", "slider");
  button.setAttribute("aria-orientation", axis);

  const glyph = createElement(document, "span", "soeditor-ruler-handle-glyph");
  glyph.setAttribute("aria-hidden", "true");
  glyph.append(createHandleIcon(document, handle));

  const value = createElement(document, "span", "soeditor-ruler-handle-value");
  value.setAttribute("aria-hidden", "true");

  button.append(glyph, value);
  return button;
}

function createHandleIcon(
  document: Document,
  handle: RulerHandle,
): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(namespace, "svg");
  icon.classList.add("soeditor-ruler-handle-icon");
  icon.dataset.rulerIcon = handle;
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.setAttribute("focusable", "false");
  icon.setAttribute("aria-hidden", "true");

  const appendPath = (d: string, kind: "fill" | "stroke"): void => {
    const path = document.createElementNS(namespace, "path");
    path.setAttribute("d", d);
    path.dataset.paint = kind;
    icon.append(path);
  };

  switch (handle) {
    case "paragraph-first-line":
      // Google Docs blue horizontal bar
      appendPath("M2 5.5h12v4H2Z", "fill");
      break;
    case "paragraph-start":
    case "paragraph-end":
      // Google Docs blue downward pentagon/triangle marker
      appendPath("M2 2.5h12v3.5L8 12.5 2 6Z", "fill");
      break;
    case "page-margin-left":
    case "page-margin-right":
      // Subtle seam indicator (styled flush on margin edge via CSS)
      appendPath("M8 0v16", "stroke");
      break;
    case "page-margin-top":
    case "page-margin-bottom":
      appendPath("M0 8h16", "stroke");
      break;
    case "header-distance":
    case "footer-distance":
      appendPath("M2 6.5h12v3H2Z", "fill");
      break;
  }

  return icon;
}

function updateHandleButton(
  button: HTMLButtonElement,
  model: RulerHandleViewModel,
): void {
  button.dataset.rulerRole = model.kind;
  if (model.axis === "horizontal") {
    button.style.left = `${model.percent}%`;
  } else {
    button.style.top = `${model.percent}%`;
  }
  button.hidden = model.hidden;
  button.disabled = model.disabled;
  button.dataset.dragging = model.dragging ? "true" : "false";
  button.dataset.mixed = model.mixed ? "true" : "false";
  button.dataset.unsupported = model.unsupported ? "true" : "false";
  button.setAttribute("aria-label", model.label);
  button.setAttribute("aria-valuemin", String(model.ariaValueMin));
  button.setAttribute("aria-valuemax", String(model.ariaValueMax));
  if (model.ariaValueNow === null) {
    button.removeAttribute("aria-valuenow");
  } else {
    button.setAttribute("aria-valuenow", String(model.ariaValueNow));
  }
  button.setAttribute("aria-valuetext", model.valueText);
  button.title = model.title;

  const valueElement = button.querySelector<HTMLElement>(
    ".soeditor-ruler-handle-value",
  );
  if (valueElement !== null) {
    valueElement.textContent = model.valueText;
  }
}

function alignRulerTracks(
  horizontal: HorizontalDom,
  vertical: VerticalDom | null,
  pageElement: HTMLElement | null,
  horizontalModel: RulerHorizontalViewModel,
  verticalModel: RulerVerticalViewModel,
): void {
  const pageRect = pageElement?.getBoundingClientRect() ?? null;
  const viewportRect = horizontal.viewport.getBoundingClientRect();
  const horizontalOffset =
    pageRect !== null && Number.isFinite(pageRect.left)
      ? pageRect.left - viewportRect.left
      : Math.max(0, (viewportRect.width - horizontalModel.scaledLength) / 2);

  horizontal.track.style.width = `${horizontalModel.scaledLength}px`;
  horizontal.track.style.transform = `translateX(${horizontalOffset}px)`;

  if (vertical !== null) {
    const verticalRect = vertical.root.getBoundingClientRect();
    const verticalOffset =
      pageRect !== null && Number.isFinite(pageRect.top)
        ? pageRect.top - verticalRect.top
        : 0;
    vertical.track.style.height = `${verticalModel.scaledLength}px`;
    vertical.track.style.transform = `translateY(${verticalOffset}px)`;
  }
}

function renderGuideOverlay(
  overlays: OverlayDom,
  guide: RulerGuideViewModel | null,
  layoutRoot: HTMLElement,
  horizontal: HorizontalDom,
  vertical: VerticalDom | null,
): void {
  overlays.verticalGuide.hidden = true;
  overlays.horizontalGuide.hidden = true;
  overlays.valueTooltip.hidden = true;
  if (guide === null) {
    return;
  }

  const track =
    guide.axis === "horizontal" ? horizontal.track : vertical?.track;
  if (track === undefined) {
    return;
  }
  const trackRect = track.getBoundingClientRect();
  const layoutRect = layoutRoot.getBoundingClientRect();
  const client =
    guide.axis === "horizontal"
      ? trackRect.left + (guide.percent / 100) * trackRect.width
      : trackRect.top + (guide.percent / 100) * trackRect.height;

  overlays.valueTooltip.textContent = guide.valueText;
  overlays.valueTooltip.hidden = false;
  overlays.valueTooltip.dataset.axis = guide.axis;

  if (guide.axis === "horizontal") {
    const rulerRect = horizontal.root.getBoundingClientRect();
    const top = Math.max(rulerRect.bottom, layoutRect.top);
    const bottom = Math.max(top, layoutRect.bottom);
    overlays.verticalGuide.hidden = false;
    overlays.verticalGuide.style.left = `${client}px`;
    overlays.verticalGuide.style.top = `${top}px`;
    overlays.verticalGuide.style.height = `${bottom - top}px`;
    overlays.valueTooltip.style.left = `${client}px`;
    overlays.valueTooltip.style.top = `${rulerRect.bottom + 4}px`;
    return;
  }

  const rulerRect = vertical?.root.getBoundingClientRect();
  const left = Math.max(rulerRect?.right ?? layoutRect.left, layoutRect.left);
  const right = Math.max(left, layoutRect.right);
  overlays.horizontalGuide.hidden = false;
  overlays.horizontalGuide.style.left = `${left}px`;
  overlays.horizontalGuide.style.top = `${client}px`;
  overlays.horizontalGuide.style.width = `${right - left}px`;
  overlays.valueTooltip.style.left = `${left + 8}px`;
  overlays.valueTooltip.style.top = `${client}px`;
}

function keyboardDirection(
  axis: "horizontal" | "vertical",
  key: string,
): "decrease" | "increase" | "reset" | null {
  if (key === "Home") {
    return "reset";
  }
  if (axis === "horizontal") {
    if (key === "ArrowLeft") return "decrease";
    if (key === "ArrowRight") return "increase";
    return null;
  }
  if (key === "ArrowUp") return "decrease";
  if (key === "ArrowDown") return "increase";
  return null;
}

function resolvePageElement(
  input: MountRulerViewCommonOptions["pageElement"],
  layoutRoot: HTMLElement,
): HTMLElement | null {
  let resolved: HTMLElement | null | undefined;
  try {
    resolved = typeof input === "function" ? input() : input;
  } catch {
    return null;
  }
  return resolved?.isConnected === true &&
    resolved.ownerDocument === layoutRoot.ownerDocument
    ? resolved
    : null;
}

function commonElementOwner(
  horizontalRoot: HTMLElement,
  verticalRoot: HTMLElement | undefined,
): HTMLElement | null {
  if (verticalRoot === undefined) {
    return horizontalRoot.parentElement;
  }
  let candidate: HTMLElement | null = horizontalRoot.parentElement;
  while (candidate !== null && !candidate.contains(verticalRoot)) {
    candidate = candidate.parentElement;
  }
  return candidate;
}

function rulerHandleFromEvent(
  event: Event,
  track: HTMLElement,
): HTMLButtonElement | null {
  const target = event.target;
  const view = track.ownerDocument.defaultView;
  if (view === null || !(target instanceof view.Element)) {
    return null;
  }
  const button = target.closest<HTMLButtonElement>("button[data-ruler-handle]");
  return button !== null && track.contains(button) ? button : null;
}

function validateMountRoot(root: HTMLElement, name: string): void {
  if (!root.isConnected) {
    throw new Error(`Ruler ${name} must be connected`);
  }
  if (root.childNodes.length > 0) {
    throw new Error(`Ruler ${name} must be empty`);
  }
}

function validateConnectedHost(
  element: HTMLElement,
  ownerDocument: Document,
  name: string,
): void {
  if (!element.isConnected) {
    throw new Error(`Ruler ${name} must be connected`);
  }
  if (element.ownerDocument !== ownerDocument) {
    throw new Error(`Ruler ${name} must belong to the ruler document`);
  }
}

function createElement<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const output = document.createElement(tag);
  output.className = className;
  return output;
}

function capturePointer(owner: HTMLButtonElement, pointerId: number): boolean {
  try {
    owner.setPointerCapture?.(pointerId);
    return true;
  } catch {
    return false;
  }
}

function releaseCapture(owner: HTMLButtonElement, pointerId: number): void {
  try {
    if (owner.hasPointerCapture?.(pointerId)) {
      owner.releasePointerCapture(pointerId);
    }
  } catch {
    // Browsers may release capture before pointerup reaches the window.
  }
}

function assertActive(disposed: boolean): void {
  if (disposed) {
    throw new Error("Ruler view has been disposed");
  }
}

function runCleanup(cleanups: readonly (() => void)[]): void {
  const errors: unknown[] = [];
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, "Ruler view cleanup failed");
  }
}
