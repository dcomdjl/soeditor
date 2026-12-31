import {
  isPageNumberFormat,
  type PageNumberFormat,
} from "../model/page-numbering.js";

export type PageFieldKind =
  "page-number" | "total-pages" | "section-page-number" | "section-total-pages";
export type PageFieldAlignment = "start" | "center" | "end";
export type PageFieldNumberFormat = PageNumberFormat | "inherit";

export interface PageFieldInput {
  readonly kind: PageFieldKind;
  /** Decimal digit capacity reserved in the shared header/footer flow. */
  readonly reservedDigits?: number;
  readonly alignment?: PageFieldAlignment;
  /** Optional override for number formatting; `"inherit"` follows section policy. */
  readonly numberFormat?: PageFieldNumberFormat;
}

export interface PageFieldDefinition {
  readonly kind: PageFieldKind;
  readonly reservedDigits: number;
  readonly alignment: PageFieldAlignment;
  readonly numberFormat: PageFieldNumberFormat;
}

export const DEFAULT_PAGE_FIELD_RESERVED_DIGITS = 4;
export const DEFAULT_PAGE_FIELD_ALIGNMENT: PageFieldAlignment = "end";
export const DEFAULT_PAGE_FIELD_NUMBER_FORMAT: PageFieldNumberFormat =
  "inherit";

export function normalizePageFieldInput(
  input: PageFieldInput,
): PageFieldDefinition {
  return parsePageFieldDefinition({
    kind: input.kind,
    reservedDigits: input.reservedDigits ?? DEFAULT_PAGE_FIELD_RESERVED_DIGITS,
    alignment: input.alignment ?? DEFAULT_PAGE_FIELD_ALIGNMENT,
    numberFormat: input.numberFormat ?? DEFAULT_PAGE_FIELD_NUMBER_FORMAT,
  });
}

export function parsePageFieldDefinition(
  input: Readonly<Record<string, unknown>>,
): PageFieldDefinition {
  const kind = input.kind;
  if (!isPageFieldKind(kind)) {
    throw new Error(`Unsupported page field kind: ${String(kind)}`);
  }
  const reservedDigits = input.reservedDigits;
  if (
    typeof reservedDigits !== "number" ||
    !Number.isInteger(reservedDigits) ||
    reservedDigits < 1 ||
    reservedDigits > 12
  ) {
    throw new RangeError(
      "Page field reservedDigits must be an integer from 1 to 12",
    );
  }
  const alignment = input.alignment;
  if (!isPageFieldAlignment(alignment)) {
    throw new Error(`Unsupported page field alignment: ${String(alignment)}`);
  }
  const rawFormat = input.numberFormat ?? DEFAULT_PAGE_FIELD_NUMBER_FORMAT;
  if (!isPageFieldNumberFormat(rawFormat)) {
    throw new Error(
      `Unsupported page field numberFormat: ${String(rawFormat)}`,
    );
  }
  return Object.freeze({
    kind,
    reservedDigits,
    alignment,
    numberFormat: rawFormat,
  });
}

export function pageFieldDefinitionsEqual(
  left: PageFieldDefinition,
  right: PageFieldDefinition,
): boolean {
  return (
    left === right ||
    (left.kind === right.kind &&
      left.reservedDigits === right.reservedDigits &&
      left.alignment === right.alignment &&
      left.numberFormat === right.numberFormat)
  );
}

const PAGE_FIELD_EXPRESSIONS: Readonly<Record<PageFieldKind, string>> =
  Object.freeze({
    "page-number": "{PAGE}",
    "total-pages": "{NUMPAGES}",
    "section-page-number": "{SECTIONPAGE}",
    "section-total-pages": "{SECTIONPAGES}",
  });

/** Default human-readable field names; hosts override them via Pages labels. */
export const PAGE_FIELD_DEFAULT_LABELS: Readonly<
  Record<PageFieldKind, string>
> = Object.freeze({
  "page-number": "页码",
  "total-pages": "总页数",
  "section-page-number": "节页码",
  "section-total-pages": "节总页数",
});

export function pageFieldExpressionText(kind: PageFieldKind): string {
  return PAGE_FIELD_EXPRESSIONS[kind];
}

export function isPageFieldKind(value: unknown): value is PageFieldKind {
  return (
    value === "page-number" ||
    value === "total-pages" ||
    value === "section-page-number" ||
    value === "section-total-pages"
  );
}

export function isPageFieldAlignment(
  value: unknown,
): value is PageFieldAlignment {
  return value === "start" || value === "center" || value === "end";
}

export function isPageFieldNumberFormat(
  value: unknown,
): value is PageFieldNumberFormat {
  return value === "inherit" || isPageNumberFormat(value);
}
