import { setDOMUnmanaged } from "lexical";

import type { PageFormat } from "../model/page-format.js";
import { pageColumnWidth, type PageColumns } from "../model/page-columns.js";
import type { PageSectionStart } from "../model/page-section-start.js";
import {
  DEFAULT_PAGE_TEMPLATE_ID,
  PAGE_TEMPLATE_IDS,
  type PageTemplateId,
} from "../model/page-template.js";
import {
  PAGE_FOOTER_SLOT,
  PAGE_HEADER_SLOT,
  pageTemplateSlotName,
  parsePageTemplateSlotName,
  type PageSlotName,
} from "./page-story.js";

/**
 * DOM Surface shell of one PageSectionNode.
 *
 * DOM renders one continuous, paper-faithful sheet per section: true paper
 * width, shadows, borders, paper background color, corner crop marks, CSS
 * multi-column layout, and pure-CSS header/footer reserve bands whose geometry
 * matches Canvas's `max(margin, distance + regionHeight)` without DOM
 * measurement feedback.
 */
export const SOEDITOR_PAGE_DOM_CLASS_NAMES = Object.freeze({
  page: "soeditor-page",
  sectionMarker: "soeditor-page-section-marker",
  cropMark: "soeditor-page-crop-mark",
  strip: "soeditor-page-region-strip",
  bar: "soeditor-page-region-bar",
  slot: "soeditor-page-region-slot",
  mirror: "soeditor-page-region-mirror",
  content: "soeditor-page-content",
  region: "soeditor-page-region",
});

export const PAGE_DOM_ATTRIBUTES = Object.freeze({
  page: "data-soeditor-page",
  sectionMarker: "data-soeditor-page-section-marker",
  cropMark: "data-soeditor-page-crop-mark",
  cropMarksVisible: "data-soeditor-page-crop-marks",
  showBreakMarkers: "data-soeditor-page-break-markers",
  showSectionMarkers: "data-soeditor-page-section-markers",
  header: "data-soeditor-page-header",
  footer: "data-soeditor-page-footer",
  bar: "data-soeditor-page-region-bar",
  slot: "data-soeditor-page-region-slot",
  mirror: "data-soeditor-page-region-mirror",
  content: "data-soeditor-page-content",
  editing: "data-soeditor-page-region-editing",
  visible: "data-soeditor-page-region-visible",
  expanded: "data-soeditor-page-region-expanded",
  linked: "data-soeditor-page-region-linked",
  locked: "data-soeditor-page-region-locked",
  sectionStart: "data-soeditor-page-section-start",
  columns: "data-soeditor-page-columns",
});

const CROP_MARK_CORNERS = ["tl", "tr", "bl", "br"] as const;

export function createPageDOM(
  document: Document,
  format: PageFormat,
  columns: PageColumns,
  sectionStart: PageSectionStart,
): HTMLElement {
  const page = document.createElement("section");
  page.className = SOEDITOR_PAGE_DOM_CLASS_NAMES.page;
  page.setAttribute(PAGE_DOM_ATTRIBUTES.page, "");

  const marker = document.createElement("div");
  marker.className = SOEDITOR_PAGE_DOM_CLASS_NAMES.sectionMarker;
  marker.setAttribute(PAGE_DOM_ATTRIBUTES.sectionMarker, "");
  marker.contentEditable = "false";
  setDOMUnmanaged(marker);

  const cropMarks = CROP_MARK_CORNERS.map((corner) => {
    const mark = document.createElement("span");
    mark.className = SOEDITOR_PAGE_DOM_CLASS_NAMES.cropMark;
    mark.setAttribute(PAGE_DOM_ATTRIBUTES.cropMark, corner);
    mark.setAttribute("aria-hidden", "true");
    mark.contentEditable = "false";
    setDOMUnmanaged(mark);
    return mark;
  });

  const content = document.createElement("div");
  content.className = SOEDITOR_PAGE_DOM_CLASS_NAMES.content;
  content.setAttribute(PAGE_DOM_ATTRIBUTES.content, "");

  page.append(
    marker,
    ...cropMarks,
    createRegionStrip(document, PAGE_HEADER_SLOT),
    content,
    createRegionStrip(document, PAGE_FOOTER_SLOT),
  );
  applyPageGeometryToDOM(page, format, columns);
  applyPageSectionStartToDOM(page, sectionStart);
  return page;
}

function createRegionStrip(
  document: Document,
  kind: PageSlotName,
): HTMLElement {
  const strip = document.createElement(kind);
  strip.className = SOEDITOR_PAGE_DOM_CLASS_NAMES.strip;
  strip.setAttribute(PAGE_DOM_ATTRIBUTES[kind], "");
  strip.setAttribute(PAGE_DOM_ATTRIBUTES.expanded, "false");
  strip.setAttribute(PAGE_DOM_ATTRIBUTES.linked, "false");

  const bar = document.createElement("div");
  bar.className = SOEDITOR_PAGE_DOM_CLASS_NAMES.bar;
  bar.setAttribute(PAGE_DOM_ATTRIBUTES.bar, kind);
  bar.contentEditable = "false";
  setDOMUnmanaged(bar);

  const mirror = document.createElement("div");
  mirror.className = SOEDITOR_PAGE_DOM_CLASS_NAMES.mirror;
  mirror.setAttribute(PAGE_DOM_ATTRIBUTES.mirror, kind);
  mirror.contentEditable = "false";
  mirror.hidden = true;
  setDOMUnmanaged(mirror);

  const slots = PAGE_TEMPLATE_IDS.map((templateId) => {
    const slot = document.createElement("div");
    slot.className = SOEDITOR_PAGE_DOM_CLASS_NAMES.slot;
    slot.setAttribute(
      PAGE_DOM_ATTRIBUTES.slot,
      pageTemplateSlotName(kind, templateId),
    );
    slot.setAttribute(PAGE_DOM_ATTRIBUTES.editing, "false");
    slot.setAttribute(
      PAGE_DOM_ATTRIBUTES.visible,
      String(templateId === DEFAULT_PAGE_TEMPLATE_ID),
    );
    return slot;
  });

  // Header guide bar sits directly below header content; footer guide bar sits
  // directly above footer content (matching Canvas & Google Docs).
  if (kind === PAGE_HEADER_SLOT) {
    strip.append(...slots, mirror, bar);
  } else {
    strip.append(bar, ...slots, mirror);
  }
  return strip;
}

/**
 * Compile PageFormat and PageColumns into pure CSS custom properties so DOM
 * sheet geometry mirrors Canvas margins, header/footer reserves, paper color,
 * and multi-column layout without any JS measurement.
 */
export function applyPageGeometryToDOM(
  element: HTMLElement,
  format: PageFormat,
  columns: PageColumns,
): void {
  const textWidth =
    format.size.width - format.margins.left - format.margins.right;
  element.style.setProperty("--soeditor-page-text-width", `${textWidth}px`);
  element.style.setProperty(
    "--soeditor-page-body-width",
    `${pageColumnWidth(format, columns)}px`,
  );
  element.style.setProperty(
    "--soeditor-page-inset-left",
    `${format.margins.left}px`,
  );
  element.style.setProperty(
    "--soeditor-page-inset-right",
    `${format.margins.right}px`,
  );
  element.style.setProperty(
    "--soeditor-page-margin-top",
    `${format.margins.top}px`,
  );
  element.style.setProperty(
    "--soeditor-page-margin-bottom",
    `${format.margins.bottom}px`,
  );
  element.style.setProperty(
    "--soeditor-page-header-distance",
    `${format.headerDistance}px`,
  );
  element.style.setProperty(
    "--soeditor-page-footer-distance",
    `${format.footerDistance}px`,
  );
  element.style.setProperty(
    "--soeditor-page-column-count",
    String(columns.count),
  );
  element.style.setProperty("--soeditor-page-column-gap", `${columns.gap}px`);
  element.setAttribute(PAGE_DOM_ATTRIBUTES.columns, String(columns.count));
  if (format.pageColor !== null) {
    element.style.setProperty(
      "--soeditor-page-section-surface",
      format.pageColor,
    );
  } else {
    element.style.removeProperty("--soeditor-page-section-surface");
  }
}

export function applyPageSectionStartToDOM(
  element: HTMLElement,
  sectionStart: PageSectionStart,
): void {
  element.setAttribute(PAGE_DOM_ATTRIBUTES.sectionStart, sectionStart);
}

export function pageContentElement(host: HTMLElement): HTMLElement {
  return requiredDirectChild(host, PAGE_DOM_ATTRIBUTES.content);
}

export function pageSectionMarkerElement(host: HTMLElement): HTMLElement {
  return requiredDirectChild(host, PAGE_DOM_ATTRIBUTES.sectionMarker);
}

export function pageRegionStripElement(
  host: HTMLElement,
  kind: PageSlotName,
): HTMLElement {
  return requiredDirectChild(host, PAGE_DOM_ATTRIBUTES[kind]);
}

export function pageRegionBarElement(
  host: HTMLElement,
  kind: PageSlotName,
): HTMLElement {
  return requiredDirectChild(
    pageRegionStripElement(host, kind),
    PAGE_DOM_ATTRIBUTES.bar,
  );
}

export function pageRegionMirrorElement(
  host: HTMLElement,
  kind: PageSlotName,
): HTMLElement {
  return requiredDirectChild(
    pageRegionStripElement(host, kind),
    PAGE_DOM_ATTRIBUTES.mirror,
  );
}

export function pageRegionSlotElement(
  host: HTMLElement,
  kind: PageSlotName,
  templateId: PageTemplateId,
): HTMLElement {
  const slotName = pageTemplateSlotName(kind, templateId);
  for (const child of pageRegionStripElement(host, kind).children) {
    if (
      isHTMLElement(child) &&
      child.getAttribute(PAGE_DOM_ATTRIBUTES.slot) === slotName
    ) {
      return child;
    }
  }
  throw new Error(`Page DOM is missing its ${slotName} slot`);
}

/** Lexical slot target of one persisted header/footer story. */
export function pageSlotTargetElement(
  host: HTMLElement,
  slotName: string,
): HTMLElement | null {
  const template = parsePageTemplateSlotName(slotName);
  return template === null
    ? null
    : pageRegionSlotElement(host, template.kind, template.templateId);
}

function requiredDirectChild(
  host: HTMLElement,
  attribute: string,
): HTMLElement {
  for (const child of host.children) {
    if (isHTMLElement(child) && child.hasAttribute(attribute)) {
      return child;
    }
  }
  throw new Error(`Page DOM is missing its ${attribute} target`);
}

function isHTMLElement(node: Element): node is HTMLElement {
  return node instanceof node.ownerDocument.defaultView!.HTMLElement;
}
