import {
  DEFAULT_PAGE_FIELD_ALIGNMENT,
  DEFAULT_PAGE_FIELD_NUMBER_FORMAT,
  DEFAULT_PAGE_FIELD_RESERVED_DIGITS,
  isPageFieldAlignment,
  isPageFieldKind,
  isPageFieldNumberFormat,
  PAGE_FIELD_DEFAULT_LABELS,
  type PageFieldDefinition,
} from "./page-field-model.js";

export const PAGE_FIELD_DOM_ATTRIBUTE = "data-soeditor-page-field";
export const PAGE_FIELD_RESERVED_DIGITS_DOM_ATTRIBUTE =
  "data-soeditor-page-field-reserved-digits";
export const PAGE_FIELD_ALIGNMENT_DOM_ATTRIBUTE =
  "data-soeditor-page-field-alignment";
export const PAGE_FIELD_NUMBER_FORMAT_DOM_ATTRIBUTE =
  "data-soeditor-page-field-number-format";
export const SOEDITOR_PAGE_FIELD_DOM_CLASS_NAME = "soeditor-page-field";

export function pageFieldDefinitionFromDOM(
  element: Element,
): PageFieldDefinition | null {
  const kind = element.getAttribute(PAGE_FIELD_DOM_ATTRIBUTE);
  if (!isPageFieldKind(kind)) {
    return null;
  }
  const rawReservedDigits = element.getAttribute(
    PAGE_FIELD_RESERVED_DIGITS_DOM_ATTRIBUTE,
  );
  const parsedReservedDigits =
    rawReservedDigits === null ? NaN : Number(rawReservedDigits);
  const reservedDigits =
    Number.isInteger(parsedReservedDigits) &&
    parsedReservedDigits >= 1 &&
    parsedReservedDigits <= 12
      ? parsedReservedDigits
      : DEFAULT_PAGE_FIELD_RESERVED_DIGITS;
  const rawAlignment = element.getAttribute(PAGE_FIELD_ALIGNMENT_DOM_ATTRIBUTE);
  const alignment = isPageFieldAlignment(rawAlignment)
    ? rawAlignment
    : DEFAULT_PAGE_FIELD_ALIGNMENT;
  const rawFormat = element.getAttribute(
    PAGE_FIELD_NUMBER_FORMAT_DOM_ATTRIBUTE,
  );
  const numberFormat = isPageFieldNumberFormat(rawFormat)
    ? rawFormat
    : DEFAULT_PAGE_FIELD_NUMBER_FORMAT;
  return Object.freeze({ kind, reservedDigits, alignment, numberFormat });
}

export function applyPageFieldToDOM(
  element: HTMLElement,
  definition: PageFieldDefinition,
): void {
  element.className = SOEDITOR_PAGE_FIELD_DOM_CLASS_NAME;
  element.setAttribute(PAGE_FIELD_DOM_ATTRIBUTE, definition.kind);
  element.setAttribute(
    PAGE_FIELD_RESERVED_DIGITS_DOM_ATTRIBUTE,
    String(definition.reservedDigits),
  );
  element.setAttribute(
    PAGE_FIELD_ALIGNMENT_DOM_ATTRIBUTE,
    definition.alignment,
  );
  element.setAttribute(
    PAGE_FIELD_NUMBER_FORMAT_DOM_ATTRIBUTE,
    definition.numberFormat,
  );
  const label = PAGE_FIELD_DEFAULT_LABELS[definition.kind];
  element.setAttribute("aria-label", label);
  element.title = label;
  element.textContent = "";
}
