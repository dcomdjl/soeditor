import {
  $getNearestNodeFromDOMNode,
  $getRoot,
  type LexicalEditor,
} from "lexical";

import {
  PAGE_DOM_ATTRIBUTES,
  pageContentElement,
  pageRegionBarElement,
  pageRegionMirrorElement,
  pageRegionSlotElement,
  pageRegionStripElement,
  pageSectionMarkerElement,
} from "../../document/dom.js";
import {
  $getPageTemplateIds,
  $isPageSectionNode,
  type PageSectionNode,
} from "../../document/page-section-node.js";
import {
  PAGE_FOOTER_SLOT,
  PAGE_HEADER_SLOT,
  type PageSlotName,
} from "../../document/page-story.js";
import { $resolveEffectivePageRegion } from "../../document/section-inheritance.js";
import {
  matchPageSizePreset,
  orientationForSize,
} from "../../model/page-format.js";
import {
  DEFAULT_PAGES_EDITING_POLICY,
  isPageRegionEditingAllowed,
  type PagesEditingPolicy,
} from "../../model/page-policy.js";
import {
  DEFAULT_PAGE_TEMPLATE_ID,
  isPageTemplateId,
  PAGE_TEMPLATE_IDS,
  type PageTemplateId,
} from "../../model/page-template.js";
import {
  $getPagesActiveEditingRegion,
  type PagesActiveEditingRegion,
} from "../../editing/active-region.js";
import {
  formatActiveRegionGuideLabel,
  pageTemplateLabel,
  type PagesLabels,
} from "../../presentation/labels.js";
import type { PagesEditingTarget } from "../../editing/region-editing.js";
import { $selectDOMPageRegionAtPoint } from "./region-selection.js";

export interface PagesDOMRegionActivationOptions {
  readonly labels: PagesLabels;
  readonly editingPolicy?: PagesEditingPolicy;
  readonly showCropMarks?: boolean;
  readonly showBreakMarkers?: boolean;
  readonly showSectionMarkers?: boolean;
  /** Enter one header/footer variant; runs inside an editor update. */
  readonly $enterRegion: (target: PagesEditingTarget) => void;
  /** Return to the body; runs inside an editor update. */
  readonly $exitRegion: () => void;
}

const REGION_KINDS = [PAGE_HEADER_SLOT, PAGE_FOOTER_SLOT] as const;
const ACTION_ATTRIBUTE = "data-soeditor-page-region-action";
const TEMPLATE_ATTRIBUTE = "data-soeditor-page-region-template";
const BAR_SIGNATURE_ATTRIBUTE = "data-soeditor-page-region-bar-state";

const FOCUSABLE_DESCENDANT_SELECTOR = [
  "a[href]",
  "area[href]",
  "button",
  "input",
  "select",
  "textarea",
  "iframe",
  "object",
  "embed",
  "[contenteditable]:not([contenteditable='false'])",
  "[tabindex]",
].join(",");

const EDITABLE_TARGET_SELECTOR = [
  `[${PAGE_DOM_ATTRIBUTES.content}]`,
  `[${PAGE_DOM_ATTRIBUTES.slot}]`,
  `[${PAGE_DOM_ATTRIBUTES.mirror}]`,
].join(",");

const pendingSelectionSync = new WeakMap<LexicalEditor, () => void>();

/** Prepare target editability before Lexical materializes its native selection. */
export function $preparePagesDOMSelection(editor: LexicalEditor): void {
  pendingSelectionSync.get(editor)?.();
}

/**
 * DOM Surface policy for the continuous paper view.
 *
 * Parity with Canvas:
 * - Header/footer regions render real rich-text content in place (or a
 *   read-only mirror of the upstream owner when linked to previous), dimmed
 *   when inactive.
 * - Double-clicking an inactive header/footer enters that story (or its linked
 *   upstream owner) subject to `editingPolicy`.
 * - Double-clicking the inactive body (or pressing Escape / Close) returns to
 *   the body at the clicked caret position.
 * - Single clicks on inactive stories are blocked so controls inside dimmed
 *   regions never fire accidentally.
 */
export function registerPagesDOMRegionActivation(
  editor: LexicalEditor,
  options: PagesDOMRegionActivationOptions,
): () => void {
  const { labels } = options;
  const editingPolicy = options.editingPolicy ?? DEFAULT_PAGES_EDITING_POLICY;
  const showCropMarks = options.showCropMarks !== false;
  const showBreakMarkers = options.showBreakMarkers !== false;
  const showSectionMarkers = options.showSectionMarkers !== false;

  if (pendingSelectionSync.has(editor)) {
    throw new Error("Pages region activation is already registered");
  }
  let disposed = false;
  let rootElement: HTMLElement | null = null;
  let activationGesture = false;
  const inactiveTabIndexes = new Map<HTMLElement, string | null>();

  const $sync = (): void => {
    if (disposed || rootElement === null) return;
    const editable = editor.isEditable();
    const active = $getPagesActiveEditingRegion();
    const inactiveTargets: HTMLElement[] = [];
    const sections = $getRoot().getChildren().filter($isPageSectionNode);
    const sectionCount = sections.length;

    rootElement.setAttribute(
      PAGE_DOM_ATTRIBUTES.cropMarksVisible,
      String(showCropMarks),
    );
    rootElement.setAttribute(
      PAGE_DOM_ATTRIBUTES.showBreakMarkers,
      String(showBreakMarkers),
    );
    rootElement.setAttribute(
      PAGE_DOM_ATTRIBUTES.showSectionMarkers,
      String(showSectionMarkers),
    );

    for (
      let sectionIndex = 0;
      sectionIndex < sections.length;
      sectionIndex += 1
    ) {
      const node = sections[sectionIndex]!;
      const pageDOM = editor.getElementByKey(node.getKey());
      if (pageDOM === null) continue;
      pageDOM.setAttribute("data-soeditor-page-editable", String(editable));
      syncSectionMarker(pageDOM, node, sectionIndex, sectionCount, labels);
      setRegionEditing(
        inactiveTargets,
        pageContentElement(pageDOM),
        editable && active.kind === "body",
      );

      for (const kind of REGION_KINDS) {
        const strip = pageRegionStripElement(pageDOM, kind);
        const mirror = pageRegionMirrorElement(pageDOM, kind);
        const bar = pageRegionBarElement(pageDOM, kind);
        const shown = shownTemplateId(active, node, kind);
        const resolvedDefault = $resolveEffectivePageRegion(
          node,
          kind,
          DEFAULT_PAGE_TEMPLATE_ID,
        );
        const linkedFromPrevious = resolvedDefault.linkedFromPrevious;
        const canEditThisRegion =
          editable &&
          isPageRegionEditingAllowed(editingPolicy, {
            sectionKey: node.getKey(),
            sectionIndex,
            region: kind,
            templateId: shown ?? DEFAULT_PAGE_TEMPLATE_ID,
          }) &&
          (!linkedFromPrevious ||
            isPageRegionEditingAllowed(editingPolicy, {
              sectionKey: resolvedDefault.ownerSection.getKey(),
              sectionIndex: resolvedDefault.ownerSectionIndex,
              region: kind,
              templateId: resolvedDefault.ownerTemplateId,
            }));

        const isActiveLinkedTarget =
          linkedFromPrevious &&
          active.kind === kind &&
          active.sectionKey === resolvedDefault.ownerSection.getKey();

        strip.setAttribute(
          PAGE_DOM_ATTRIBUTES.expanded,
          String(shown !== null),
        );
        strip.setAttribute(
          PAGE_DOM_ATTRIBUTES.linked,
          String(linkedFromPrevious),
        );
        strip.setAttribute(
          PAGE_DOM_ATTRIBUTES.locked,
          String(!canEditThisRegion),
        );

        if (canEditThisRegion && shown === null) {
          strip.title =
            kind === PAGE_HEADER_SLOT
              ? labels.editHeaderHint
              : labels.editFooterHint;
        } else {
          strip.removeAttribute("title");
        }

        for (const templateId of PAGE_TEMPLATE_IDS) {
          const slotElement = pageRegionSlotElement(pageDOM, kind, templateId);
          const isEditingSlot = editable && shown === templateId;
          const isVisibleSlot =
            shown !== null
              ? shown === templateId
              : !linkedFromPrevious && templateId === DEFAULT_PAGE_TEMPLATE_ID;
          slotElement.setAttribute(
            PAGE_DOM_ATTRIBUTES.visible,
            String(isVisibleSlot),
          );
          setRegionEditing(inactiveTargets, slotElement, isEditingSlot);
        }

        if (linkedFromPrevious && shown === null) {
          mirror.hidden = false;
          syncLinkedMirror(
            editor,
            mirror,
            resolvedDefault.ownerSection,
            kind,
            isActiveLinkedTarget
              ? active.templateId
              : resolvedDefault.ownerTemplateId,
          );
        } else {
          mirror.hidden = true;
          if (mirror.childNodes.length > 0) {
            mirror.replaceChildren();
          }
        }

        syncRegionBar(
          bar,
          node,
          sectionIndex,
          sectionCount,
          kind,
          shown,
          linkedFromPrevious,
          editable,
          labels,
        );
      }
    }
    syncInactiveTabIndexes(inactiveTargets, inactiveTabIndexes);
  };

  const sync = (): void => editor.read("latest", $sync);
  pendingSelectionSync.set(editor, $sync);

  const onMouseDown = (event: MouseEvent): void => {
    activationGesture = false;
    const target = eventTargetElement(event.target);
    if (target === null || rootElement?.contains(target) !== true) return;
    if (
      target.closest(`[${PAGE_DOM_ATTRIBUTES.bar}]`) !== null ||
      target.closest(`[${PAGE_DOM_ATTRIBUTES.sectionMarker}]`) !== null
    ) {
      blockNativeEvent(event);
      return;
    }
    const inactive = findInactiveRegionTarget(target, rootElement);
    if (inactive === null) {
      return;
    }
    // Inactive stories never receive a native selection or accidental click.
    blockNativeEvent(event);
    activationGesture = true;
  };

  const onClick = (event: MouseEvent): void => {
    const gesture = activationGesture;
    activationGesture = false;
    if (gesture || eventTargetsInactiveRegion(event, rootElement)) {
      blockNativeEvent(event);
      return;
    }
    const target = eventTargetElement(event.target);
    const bar = target?.closest<HTMLElement>(`[${PAGE_DOM_ATTRIBUTES.bar}]`);
    if (target === null || bar == null || rootElement?.contains(bar) !== true) {
      return;
    }
    blockNativeEvent(event);
    if (!editor.isEditable()) return;
    const actionElement = target.closest<HTMLElement>(`[${ACTION_ATTRIBUTE}]`);
    const pageDOM = bar.closest<HTMLElement>(`[${PAGE_DOM_ATTRIBUTES.page}]`);
    const kind = bar.getAttribute(PAGE_DOM_ATTRIBUTES.bar);
    if (
      actionElement === null ||
      pageDOM === null ||
      (kind !== PAGE_HEADER_SLOT && kind !== PAGE_FOOTER_SLOT)
    ) {
      return;
    }
    const action = actionElement.getAttribute(ACTION_ATTRIBUTE);
    const templateId = actionElement.getAttribute(TEMPLATE_ATTRIBUTE);
    editor.update(
      () => {
        if (action === "exit") {
          options.$exitRegion();
          return;
        }
        const page = $getNearestNodeFromDOMNode(pageDOM);
        if (!$isPageSectionNode(page) || !isPageTemplateId(templateId)) return;
        options.$enterRegion({ sectionKey: page.getKey(), kind, templateId });
      },
      { discrete: true },
    );
    rootElement?.focus({ preventScroll: true });
  };

  const onDoubleClick = (event: MouseEvent): void => {
    const target = eventTargetElement(event.target);
    if (target === null || rootElement?.contains(target) !== true) return;
    if (
      target.closest(`[${PAGE_DOM_ATTRIBUTES.bar}]`) !== null ||
      target.closest(`[${PAGE_DOM_ATTRIBUTES.sectionMarker}]`) !== null
    ) {
      blockNativeEvent(event);
      return;
    }
    const inactive = findInactiveRegionTarget(target, rootElement);
    if (inactive === null) {
      return;
    }
    blockNativeEvent(event);
    if (event.button !== 0 || !editor.isEditable()) {
      return;
    }
    const pageDOM = inactive.closest<HTMLElement>(
      `[${PAGE_DOM_ATTRIBUTES.page}]`,
    );
    if (pageDOM === null) return;

    if (inactive.hasAttribute(PAGE_DOM_ATTRIBUTES.content)) {
      editor.update(
        () => {
          const page = $getNearestNodeFromDOMNode(pageDOM);
          if (!$isPageSectionNode(page)) return;
          $selectDOMPageRegionAtPoint(page, inactive, {
            x: event.clientX,
            y: event.clientY,
          });
          $sync();
        },
        { discrete: true },
      );
      rootElement?.focus({ preventScroll: true });
      return;
    }

    const strip = inactive.closest<HTMLElement>(
      `[${PAGE_DOM_ATTRIBUTES.header}], [${PAGE_DOM_ATTRIBUTES.footer}]`,
    );
    if (strip === null) return;
    if (strip.getAttribute(PAGE_DOM_ATTRIBUTES.locked) === "true") {
      return;
    }
    const kind: PageSlotName = strip.hasAttribute(PAGE_DOM_ATTRIBUTES.header)
      ? PAGE_HEADER_SLOT
      : PAGE_FOOTER_SLOT;
    editor.update(
      () => {
        const page = $getNearestNodeFromDOMNode(pageDOM);
        if (!$isPageSectionNode(page)) return;
        options.$enterRegion({
          sectionKey: page.getKey(),
          kind,
          templateId: DEFAULT_PAGE_TEMPLATE_ID,
        });
      },
      { discrete: true },
    );
    rootElement?.focus({ preventScroll: true });
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!eventTargetsInactiveRegion(event, rootElement)) return;
    if (event.key !== "Tab") event.preventDefault();
    event.stopImmediatePropagation();
  };

  const onBeforeInput = (event: InputEvent): void => {
    if (eventTargetsInactiveRegion(event, rootElement)) blockNativeEvent(event);
  };

  const onFocusIn = (event: FocusEvent): void => {
    if (!eventTargetsInactiveRegion(event, rootElement)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const target = eventTargetElement(event.target);
    if (target !== null && typeof target.blur === "function") target.blur();
  };

  const cleanups: Array<() => void> = [];
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    pendingSelectionSync.delete(editor);
    const errors: unknown[] = [];
    for (const cleanup of [
      ...cleanups.reverse(),
      () => removeRootListeners(rootElement),
      () => restoreTabIndexes(inactiveTabIndexes),
    ]) {
      try {
        cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    rootElement = null;
    activationGesture = false;
    if (errors.length > 0) {
      throw new AggregateError(
        errors,
        "Pages region activation cleanup failed",
      );
    }
  };

  try {
    cleanups.push(
      editor.registerRootListener((root, previousRoot) => {
        removeRootListeners(previousRoot);
        restoreTabIndexes(inactiveTabIndexes);
        rootElement = root;
        activationGesture = false;
        addRootListeners(root);
        sync();
      }),
    );
    cleanups.push(editor.registerUpdateListener(sync));
    cleanups.push(editor.registerEditableListener(sync));
  } catch (error) {
    try {
      dispose();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Pages region activation mount failed",
      );
    }
    throw error;
  }
  return dispose;

  function addRootListeners(root: HTMLElement | null): void {
    root?.addEventListener("mousedown", onMouseDown, true);
    root?.addEventListener("click", onClick, true);
    root?.addEventListener("dblclick", onDoubleClick, true);
    root?.addEventListener("keydown", onKeyDown, true);
    root?.addEventListener("beforeinput", onBeforeInput, true);
    root?.addEventListener("focusin", onFocusIn, true);
  }

  function removeRootListeners(root: HTMLElement | null): void {
    root?.removeEventListener("mousedown", onMouseDown, true);
    root?.removeEventListener("click", onClick, true);
    root?.removeEventListener("dblclick", onDoubleClick, true);
    root?.removeEventListener("keydown", onKeyDown, true);
    root?.removeEventListener("beforeinput", onBeforeInput, true);
    root?.removeEventListener("focusin", onFocusIn, true);
  }
}

function shownTemplateId(
  active: PagesActiveEditingRegion,
  page: PageSectionNode,
  kind: PageSlotName,
): PageTemplateId | null {
  return active.kind === kind && active.sectionKey === page.getKey()
    ? active.templateId
    : null;
}

function syncSectionMarker(
  pageDOM: HTMLElement,
  page: PageSectionNode,
  sectionIndex: number,
  sectionCount: number,
  labels: PagesLabels,
): void {
  const format = page.getPageFormat();
  const columns = page.getPageColumns();
  const preset = matchPageSizePreset(format.size);
  const orientation =
    orientationForSize(format.size) === "landscape" ? "横向" : "纵向";
  const sizeLabel =
    preset !== null
      ? `${preset} ${orientation}`
      : `${Math.round(format.size.width)} × ${Math.round(format.size.height)} px`;
  const parts: string[] = [];
  if (sectionCount > 1) {
    parts.push(labels.sectionNumber(sectionIndex + 1));
  }
  parts.push(labels.sectionStart[page.getSectionStart()], sizeLabel);
  if (columns.count > 1) {
    parts.push(labels.columns(columns.count));
  }
  const marker = pageSectionMarkerElement(pageDOM);
  marker.setAttribute("data-soeditor-page-section-index", String(sectionIndex));
  setText(marker, parts.join(" · "));
}

/**
 * Mirror the rendered upstream header/footer DOM into a non-interactive
 * unmanaged container for sections linked to previous, keeping DOM appearance
 * faithful without duplicating Lexical state.
 */
function syncLinkedMirror(
  editor: LexicalEditor,
  mirror: HTMLElement,
  ownerSection: PageSectionNode,
  kind: PageSlotName,
  ownerTemplateId: PageTemplateId,
): void {
  const ownerPageDOM = editor.getElementByKey(ownerSection.getKey());
  if (ownerPageDOM === null) {
    mirror.replaceChildren();
    return;
  }
  const ownerSlot = pageRegionSlotElement(ownerPageDOM, kind, ownerTemplateId);
  const signature = ownerSlot.innerHTML;
  if (mirror.getAttribute("data-soeditor-mirror-sig") === signature) {
    return;
  }
  mirror.setAttribute("data-soeditor-mirror-sig", signature);
  const clone = ownerSlot.cloneNode(true) as HTMLElement;
  sanitizeMirrorSubtree(clone);
  mirror.replaceChildren(...Array.from(clone.childNodes));
}

function sanitizeMirrorSubtree(root: HTMLElement): void {
  const elements = [
    root,
    ...Array.from(root.querySelectorAll<HTMLElement>("*")),
  ];
  for (const element of elements) {
    element.removeAttribute("id");
    element.removeAttribute("contenteditable");
    element.removeAttribute("data-lexical-editor");
    element.setAttribute("tabindex", "-1");
    element.setAttribute("aria-hidden", "true");
  }
}

/**
 * Active-only region guide bar. Hidden when inactive so DOM paper stays clean
 * like Canvas; when active, displays identity badge, variant tabs (when multi-
 * variant switches are enabled), and Close button.
 */
function syncRegionBar(
  bar: HTMLElement,
  page: PageSectionNode,
  sectionIndex: number,
  sectionCount: number,
  kind: PageSlotName,
  shown: PageTemplateId | null,
  linkedFromPrevious: boolean,
  editable: boolean,
  labels: PagesLabels,
): void {
  if (shown === null) {
    const signature = "hidden";
    if (bar.getAttribute(BAR_SIGNATURE_ATTRIBUTE) === signature) return;
    bar.setAttribute(BAR_SIGNATURE_ATTRIBUTE, signature);
    bar.replaceChildren();
    return;
  }

  const options = page.getPageTemplateOptions();
  const templateIds = $getPageTemplateIds(page);
  const badgeText = formatActiveRegionGuideLabel({
    labels,
    kind,
    templateId: shown,
    options,
    sectionNumber: sectionIndex + 1,
    sectionCount,
    linkedFromPrevious,
  });
  const tabs = templateIds.map((templateId) => ({
    templateId,
    label: pageTemplateLabel(labels, kind, templateId, options),
  }));
  const signature = JSON.stringify([
    "expanded",
    editable,
    shown,
    badgeText,
    tabs,
    labels.closeRegion,
  ]);
  if (bar.getAttribute(BAR_SIGNATURE_ATTRIBUTE) === signature) return;

  const doc = bar.ownerDocument;
  const children: HTMLElement[] = [];

  const badge = doc.createElement("span");
  badge.className = "soeditor-page-region-badge";
  badge.textContent = badgeText;
  children.push(badge);

  if (tabs.length > 1) {
    for (const tab of tabs) {
      const button = actionButton(doc, "enter", tab.label, editable);
      button.setAttribute(TEMPLATE_ATTRIBUTE, tab.templateId);
      button.setAttribute("aria-pressed", String(tab.templateId === shown));
      children.push(button);
    }
  }
  children.push(actionButton(doc, "exit", labels.closeRegion, editable));

  bar.setAttribute(BAR_SIGNATURE_ATTRIBUTE, signature);
  bar.replaceChildren(...children);
}

function actionButton(
  document: Document,
  action: "enter" | "exit",
  label: string,
  editable: boolean,
): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.tabIndex = -1;
  button.disabled = !editable;
  button.setAttribute(ACTION_ATTRIBUTE, action);
  button.textContent = label;
  return button;
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function setRegionEditing(
  inactiveTargets: HTMLElement[],
  target: HTMLElement,
  active: boolean,
): void {
  target.setAttribute(PAGE_DOM_ATTRIBUTES.editing, String(active));
  if (active) {
    target.removeAttribute("contenteditable");
  } else {
    target.setAttribute("contenteditable", "false");
    inactiveTargets.push(target);
  }
}

function syncInactiveTabIndexes(
  inactiveTargets: readonly HTMLElement[],
  inactiveTabIndexes: Map<HTMLElement, string | null>,
): void {
  for (const [element, tabIndex] of inactiveTabIndexes) {
    if (!inactiveTargets.some((target) => target.contains(element))) {
      restoreTabIndex(element, tabIndex);
      inactiveTabIndexes.delete(element);
    }
  }
  for (const target of inactiveTargets) {
    for (const element of target.querySelectorAll<HTMLElement>(
      FOCUSABLE_DESCENDANT_SELECTOR,
    )) {
      if (!inactiveTabIndexes.has(element)) {
        inactiveTabIndexes.set(element, element.getAttribute("tabindex"));
      }
      element.setAttribute("tabindex", "-1");
    }
  }
}

function restoreTabIndexes(
  inactiveTabIndexes: Map<HTMLElement, string | null>,
): void {
  for (const [element, tabIndex] of inactiveTabIndexes) {
    restoreTabIndex(element, tabIndex);
  }
  inactiveTabIndexes.clear();
}

function restoreTabIndex(element: HTMLElement, tabIndex: string | null): void {
  if (tabIndex === null) element.removeAttribute("tabindex");
  else element.setAttribute("tabindex", tabIndex);
}

/**
 * Find the inactive editable region (body content, header/footer strip, slot,
 * or linked mirror) containing `target`, if any.
 */
function findInactiveRegionTarget(
  target: HTMLElement,
  root: HTMLElement | null,
): HTMLElement | null {
  if (root === null || !root.contains(target)) {
    return null;
  }
  const region = target.closest<HTMLElement>(EDITABLE_TARGET_SELECTOR);
  if (region !== null && root.contains(region)) {
    if (region.hasAttribute(PAGE_DOM_ATTRIBUTES.mirror)) {
      return region;
    }
    return region.getAttribute(PAGE_DOM_ATTRIBUTES.editing) === "true"
      ? null
      : region;
  }
  // Clicking the empty whitespace of a header/footer strip also targets it.
  const strip = target.closest<HTMLElement>(
    `[${PAGE_DOM_ATTRIBUTES.header}], [${PAGE_DOM_ATTRIBUTES.footer}]`,
  );
  if (
    strip !== null &&
    root.contains(strip) &&
    strip.getAttribute(PAGE_DOM_ATTRIBUTES.expanded) !== "true"
  ) {
    return strip;
  }
  return null;
}

function eventTargetsInactiveRegion(
  event: Event,
  root: HTMLElement | null,
): boolean {
  const target = eventTargetElement(event.target);
  return target !== null && findInactiveRegionTarget(target, root) !== null;
}

function eventTargetElement(target: EventTarget | null): HTMLElement | null {
  return target !== null && (target as Node).nodeType === 1
    ? (target as HTMLElement)
    : null;
}

function blockNativeEvent(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}
