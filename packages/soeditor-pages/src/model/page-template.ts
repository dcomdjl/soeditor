/**
 * Word/Google-Docs style header/footer variants and cross-section linking.
 *
 * Every section persists exactly three template variants: `default` paints all
 * pages unless a switch selects another one, `first` paints the section's first
 * page when `differentFirstPage` is on, and `even` paints even physical pages
 * when `differentOddEven` is on. Disabled variants keep their stories (so turning
 * a switch back on restores the content) but are not composed or editable.
 *
 * `linkHeaderToPrevious` and `linkFooterToPrevious` independently control
 * whether this section inherits the effective header/footer story from the
 * preceding section chain. Section 0 always owns its own stories regardless of
 * persisted flags.
 */
export const DEFAULT_PAGE_TEMPLATE_ID = "default";
export const FIRST_PAGE_TEMPLATE_ID = "first";
export const EVEN_PAGE_TEMPLATE_ID = "even";

export const PAGE_TEMPLATE_IDS = Object.freeze([
  DEFAULT_PAGE_TEMPLATE_ID,
  FIRST_PAGE_TEMPLATE_ID,
  EVEN_PAGE_TEMPLATE_ID,
] as const);

export type PageTemplateId = (typeof PAGE_TEMPLATE_IDS)[number];

export const PAGE_TEMPLATE_SLOT_SEPARATOR = "@";

/** Section-persisted header/footer variant and cross-section link switches. */
export interface PageTemplateOptions {
  readonly differentFirstPage: boolean;
  readonly differentOddEven: boolean;
  readonly linkHeaderToPrevious: boolean;
  readonly linkFooterToPrevious: boolean;
}

export type PageTemplateOptionsInput = Partial<PageTemplateOptions>;

export const DEFAULT_PAGE_TEMPLATE_OPTIONS: PageTemplateOptions = Object.freeze(
  {
    differentFirstPage: false,
    differentOddEven: false,
    linkHeaderToPrevious: false,
    linkFooterToPrevious: false,
  },
);

export interface PageTemplateSelectionContext {
  /** Document-wide physical page number, used for odd/even parity. */
  readonly pageNumber: number;
  /** 1-based physical page number within the section. */
  readonly sectionPageNumber: number;
}

const TEMPLATE_OPTION_KEYS = new Set([
  "differentFirstPage",
  "differentOddEven",
  "linkHeaderToPrevious",
  "linkFooterToPrevious",
]);

export function isPageTemplateId(value: unknown): value is PageTemplateId {
  return (
    value === DEFAULT_PAGE_TEMPLATE_ID ||
    value === FIRST_PAGE_TEMPLATE_ID ||
    value === EVEN_PAGE_TEMPLATE_ID
  );
}

export function normalizePageTemplateOptions(
  input: PageTemplateOptionsInput | PageTemplateOptions = {},
): PageTemplateOptions {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Page template options must be an object");
  }
  for (const key of Object.keys(input)) {
    if (!TEMPLATE_OPTION_KEYS.has(key)) {
      throw new TypeError(`Unknown page template option ${key}`);
    }
  }
  const differentFirstPage = input.differentFirstPage ?? false;
  const differentOddEven = input.differentOddEven ?? false;
  const linkHeaderToPrevious = input.linkHeaderToPrevious ?? false;
  const linkFooterToPrevious = input.linkFooterToPrevious ?? false;
  if (
    typeof differentFirstPage !== "boolean" ||
    typeof differentOddEven !== "boolean" ||
    typeof linkHeaderToPrevious !== "boolean" ||
    typeof linkFooterToPrevious !== "boolean"
  ) {
    throw new TypeError("Page template options must be booleans");
  }
  if (
    !differentFirstPage &&
    !differentOddEven &&
    !linkHeaderToPrevious &&
    !linkFooterToPrevious
  ) {
    return DEFAULT_PAGE_TEMPLATE_OPTIONS;
  }
  return Object.freeze({
    differentFirstPage,
    differentOddEven,
    linkHeaderToPrevious,
    linkFooterToPrevious,
  });
}

/** Read the persisted options, or Lexical's omitted default state. */
export function parsePageTemplateOptions(value: unknown): PageTemplateOptions {
  if (value === undefined) {
    return DEFAULT_PAGE_TEMPLATE_OPTIONS;
  }
  return normalizePageTemplateOptions(value as PageTemplateOptionsInput);
}

export function pageTemplateOptionsEqual(
  left: PageTemplateOptions,
  right: PageTemplateOptions,
): boolean {
  return (
    left === right ||
    (left.differentFirstPage === right.differentFirstPage &&
      left.differentOddEven === right.differentOddEven &&
      left.linkHeaderToPrevious === right.linkHeaderToPrevious &&
      left.linkFooterToPrevious === right.linkFooterToPrevious)
  );
}

/** Whether a section's header or footer inherits from the preceding section. */
export function isPageRegionLinkedToPrevious(
  options: PageTemplateOptions,
  kind: "header" | "footer",
  sectionIndex: number,
): boolean {
  if (sectionIndex <= 0) {
    return false;
  }
  return kind === "header"
    ? options.linkHeaderToPrevious
    : options.linkFooterToPrevious;
}

/** Variants that paint pages under the given switches, in canonical order. */
export function enabledPageTemplateIds(
  options: PageTemplateOptions,
): readonly PageTemplateId[] {
  return PAGE_TEMPLATE_IDS.filter(
    (id) =>
      id === DEFAULT_PAGE_TEMPLATE_ID ||
      (id === FIRST_PAGE_TEMPLATE_ID && options.differentFirstPage) ||
      (id === EVEN_PAGE_TEMPLATE_ID && options.differentOddEven),
  );
}

/**
 * Single owner of the Word/Google-Docs selection rule: the first page of a
 * section uses `first` when enabled; otherwise even physical pages use `even`
 * when enabled; everything else uses `default`.
 */
export function selectPageTemplateId(
  options: PageTemplateOptions,
  context: PageTemplateSelectionContext,
): PageTemplateId {
  if (options.differentFirstPage && context.sectionPageNumber === 1) {
    return FIRST_PAGE_TEMPLATE_ID;
  }
  if (options.differentOddEven && context.pageNumber % 2 === 0) {
    return EVEN_PAGE_TEMPLATE_ID;
  }
  return DEFAULT_PAGE_TEMPLATE_ID;
}
