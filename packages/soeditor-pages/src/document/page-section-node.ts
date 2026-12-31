import {
  $create,
  $createParagraphNode,
  $getDocument,
  $getSlot,
  $getState,
  $getStateChange,
  $setSlot,
  $setState,
  createState,
  ElementNode,
  type DOMExportOutput,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
  type NodeStateJSON,
  type SerializedElementNode,
  type Spread,
} from "lexical";

import {
  PAGE_DOM_ATTRIBUTES,
  SOEDITOR_PAGE_DOM_CLASS_NAMES,
  applyPageGeometryToDOM,
  applyPageSectionStartToDOM,
  createPageDOM,
} from "./dom.js";
import {
  DEFAULT_PAGE_COLUMNS,
  normalizePageColumns,
  pageColumnsEqual,
  pageColumnWidth,
  parsePageColumns,
  type PageColumns,
  type PageColumnsInput,
} from "../model/page-columns.js";
import {
  normalizePageFormat,
  pageFormatsEqual,
  parsePageFormat,
  type PageFormat,
  type PageFormatInput,
} from "../model/page-format.js";
import {
  DEFAULT_PAGE_NUMBERING,
  normalizePageNumbering,
  pageNumberingsEqual,
  parsePageNumbering,
  type PageNumbering,
  type PageNumberingInput,
} from "../model/page-numbering.js";
import {
  DEFAULT_PAGE_SECTION_START,
  normalizePageSectionStart,
  type PageSectionStart,
} from "../model/page-section-start.js";
import {
  PAGE_FOOTER_SLOT,
  PAGE_HEADER_SLOT,
  PAGE_SLOT_NAMES,
  pageTemplateSlotName,
  type PageSlotName,
} from "./page-story.js";
import {
  DEFAULT_PAGE_TEMPLATE_ID,
  enabledPageTemplateIds,
  normalizePageTemplateOptions,
  PAGE_TEMPLATE_IDS,
  pageTemplateOptionsEqual,
  parsePageTemplateOptions,
  type PageTemplateId,
  type PageTemplateOptions,
  type PageTemplateOptionsInput,
} from "../model/page-template.js";
import {
  $createPageRegionNode,
  $isPageRegionNode,
} from "./page-region-node.js";

export {
  PAGE_FOOTER_SLOT,
  PAGE_HEADER_SLOT,
  PAGE_SLOT_NAMES,
} from "./page-story.js";

const pageFormatState = createState("pageFormat", {
  parse: parsePageFormat,
  isEqual: pageFormatsEqual,
});

const pageColumnsState = createState("pageColumns", {
  parse: parsePageColumns,
  isEqual: pageColumnsEqual,
});

const pageSectionStartState = createState("pageSectionStart", {
  parse: normalizePageSectionStart,
});

const pageTemplateOptionsState = createState("pageTemplateOptions", {
  parse: parsePageTemplateOptions,
  isEqual: pageTemplateOptionsEqual,
});

const pageNumberingState = createState("pageNumbering", {
  parse: parsePageNumbering,
  isEqual: pageNumberingsEqual,
});

export interface PageSectionNodeInput {
  /** Physical paper geometry and paper background color. */
  readonly format?: PageFormatInput;
  /** Equal-width body-column layout owned by the section rather than paper. */
  readonly columns?: PageColumnsInput;
  readonly sectionStart?: PageSectionStart;
  /** Word/Google-Docs header/footer variant and cross-section link switches. */
  readonly templateOptions?: PageTemplateOptionsInput;
  /** Section-level page numbering policy (continue/restart, startAt, format). */
  readonly numbering?: PageNumberingInput;
}

export type SerializedPageSectionNode = Spread<
  NodeStateJSON<PageSectionNode>,
  SerializedElementNode
>;

/**
 * A logical paged section. Its normal children are the continuous body flow;
 * header/footer rich text live in isolated named slots. Physical pages are
 * disposable layout results and are never represented by additional nodes.
 */
export class PageSectionNode extends ElementNode {
  $config() {
    return this.config("page-section", {
      extends: ElementNode,
      slots: PAGE_SLOT_NAMES,
      stateConfigs: [
        pageFormatState,
        pageColumnsState,
        pageSectionStartState,
        pageTemplateOptionsState,
        pageNumberingState,
      ],
    });
  }

  static getType(): string {
    return "page-section";
  }

  static clone(node: PageSectionNode): PageSectionNode {
    return new PageSectionNode(node.getKey());
  }

  static importJSON(
    serializedNode: SerializedPageSectionNode,
  ): PageSectionNode {
    return $create(PageSectionNode).updateFromJSON(serializedNode);
  }

  constructor(key?: NodeKey) {
    super(key);
  }

  createDOM(_config: EditorConfig): HTMLElement {
    return createPageDOM(
      $getDocument(),
      this.getPageFormat(),
      this.getPageColumns(),
      this.getSectionStart(),
    );
  }

  updateDOM(previous: PageSectionNode, dom: HTMLElement): false {
    if (
      $getStateChange(this, previous, pageFormatState) !== null ||
      $getStateChange(this, previous, pageColumnsState) !== null
    ) {
      applyPageGeometryToDOM(dom, this.getPageFormat(), this.getPageColumns());
    }
    const sectionStartChange = $getStateChange(
      this,
      previous,
      pageSectionStartState,
    );
    if (sectionStartChange !== null) {
      applyPageSectionStartToDOM(dom, sectionStartChange[0]);
    }
    return false;
  }

  exportDOM(): DOMExportOutput {
    const element = $getDocument().createElement("section");
    element.className = SOEDITOR_PAGE_DOM_CLASS_NAMES.page;
    element.setAttribute(PAGE_DOM_ATTRIBUTES.page, "");
    applyPageGeometryToDOM(
      element,
      this.getPageFormat(),
      this.getPageColumns(),
    );
    applyPageSectionStartToDOM(element, this.getSectionStart());
    return { element };
  }

  isInline(): false {
    return false;
  }

  /**
   * The section body is a logical document root: its direct children are the
   * paged block flow, while the real RootNode only owns PageSectionNode
   * siblings. Declaring that boundary lets standard Lexical block insertion
   * commands stay inside the active section instead of escaping to RootNode.
   */
  isShadowRoot(): true {
    return true;
  }

  canBeEmpty(): false {
    return false;
  }

  canInsertTextBefore(): false {
    return false;
  }

  canInsertTextAfter(): false {
    return false;
  }

  getPageFormat(): PageFormat {
    return $getState(this, pageFormatState);
  }

  setPageFormat(input: PageFormatInput | PageFormat): this {
    const format = normalizePageFormat(input);
    pageColumnWidth(format, this.getPageColumns());
    return $setState(this, pageFormatState, format) as this;
  }

  getPageColumns(): PageColumns {
    return $getState(this, pageColumnsState);
  }

  setPageColumns(input: PageColumnsInput | PageColumns): this {
    const columns = normalizePageColumns(input);
    pageColumnWidth(this.getPageFormat(), columns);
    return $setState(this, pageColumnsState, columns) as this;
  }

  getSectionStart(): PageSectionStart {
    return $getState(this, pageSectionStartState);
  }

  setSectionStart(value: PageSectionStart): this {
    return $setState(
      this,
      pageSectionStartState,
      normalizePageSectionStart(value),
    ) as this;
  }

  getPageTemplateOptions(): PageTemplateOptions {
    return $getState(this, pageTemplateOptionsState);
  }

  /** Merge the given switches into the current ones; omitted switches keep their value. */
  setPageTemplateOptions(
    input: PageTemplateOptionsInput | PageTemplateOptions,
  ): this {
    normalizePageTemplateOptions(input);
    const options = normalizePageTemplateOptions({
      ...this.getPageTemplateOptions(),
      ...pickDefinedOptions(input),
    });
    return $setState(this, pageTemplateOptionsState, options) as this;
  }

  getPageNumbering(): PageNumbering {
    return $getState(this, pageNumberingState);
  }

  /** Merge the given numbering properties into the current policy. */
  setPageNumbering(input: PageNumberingInput | PageNumbering): this {
    normalizePageNumbering(input);
    const numbering = normalizePageNumbering({
      ...this.getPageNumbering(),
      ...pickDefinedNumbering(input),
    });
    return $setState(this, pageNumberingState, numbering) as this;
  }
}

export function $createPageSectionNode(
  input: PageSectionNodeInput = {},
): PageSectionNode {
  const {
    format = {},
    columns = DEFAULT_PAGE_COLUMNS,
    sectionStart = DEFAULT_PAGE_SECTION_START,
    templateOptions = {},
    numbering = DEFAULT_PAGE_NUMBERING,
  } = input;
  const page = $create(PageSectionNode)
    .setPageFormat(format)
    .setPageColumns(columns)
    .setSectionStart(sectionStart)
    .setPageTemplateOptions(templateOptions)
    .setPageNumbering(numbering);
  for (const templateId of PAGE_TEMPLATE_IDS) {
    $setSlot(
      page,
      pageTemplateSlotName(PAGE_HEADER_SLOT, templateId),
      $createPageRegionNode(),
    );
    $setSlot(
      page,
      pageTemplateSlotName(PAGE_FOOTER_SLOT, templateId),
      $createPageRegionNode(),
    );
  }
  page.append($createParagraphNode());
  return page;
}

export function $isPageSectionNode(
  node: LexicalNode | null | undefined,
): node is PageSectionNode {
  return node instanceof PageSectionNode;
}

export function $getPageHeader(page: PageSectionNode): ElementNode {
  return $getPageTemplateHeader(page, DEFAULT_PAGE_TEMPLATE_ID);
}

export function $getPageFooter(page: PageSectionNode): ElementNode {
  return $getPageTemplateFooter(page, DEFAULT_PAGE_TEMPLATE_ID);
}

/** Variants enabled by the section's switches, `default` first. */
export function $getPageTemplateIds(
  page: PageSectionNode,
): readonly PageTemplateId[] {
  return enabledPageTemplateIds(page.getPageTemplateOptions());
}

export function $getPageTemplateHeader(
  page: PageSectionNode,
  templateId: PageTemplateId,
): ElementNode {
  return getRequiredPageRegion(
    page,
    pageTemplateSlotName(PAGE_HEADER_SLOT, templateId),
  );
}

export function $getPageTemplateFooter(
  page: PageSectionNode,
  templateId: PageTemplateId,
): ElementNode {
  return getRequiredPageRegion(
    page,
    pageTemplateSlotName(PAGE_FOOTER_SLOT, templateId),
  );
}

function pickDefinedOptions(
  input: PageTemplateOptionsInput,
): PageTemplateOptionsInput {
  const result: {
    differentFirstPage?: boolean;
    differentOddEven?: boolean;
    linkHeaderToPrevious?: boolean;
    linkFooterToPrevious?: boolean;
  } = {};
  if (input.differentFirstPage !== undefined) {
    result.differentFirstPage = input.differentFirstPage;
  }
  if (input.differentOddEven !== undefined) {
    result.differentOddEven = input.differentOddEven;
  }
  if (input.linkHeaderToPrevious !== undefined) {
    result.linkHeaderToPrevious = input.linkHeaderToPrevious;
  }
  if (input.linkFooterToPrevious !== undefined) {
    result.linkFooterToPrevious = input.linkFooterToPrevious;
  }
  return result;
}

function pickDefinedNumbering(input: PageNumberingInput): PageNumberingInput {
  const result: {
    mode?: PageNumbering["mode"];
    startAt?: number;
    format?: PageNumbering["format"];
  } = {};
  if (input.mode !== undefined) {
    result.mode = input.mode;
  }
  if (input.startAt !== undefined) {
    result.startAt = input.startAt;
  }
  if (input.format !== undefined) {
    result.format = input.format;
  }
  return result;
}

function getRequiredPageRegion(
  page: PageSectionNode,
  slotName: PageSlotName | string,
): ElementNode {
  const region = $getSlot(page, slotName);
  if (!$isPageRegionNode(region)) {
    throw new Error(
      `PageSectionNode ${page.getKey()} is missing its ${slotName} region`,
    );
  }
  return region;
}
