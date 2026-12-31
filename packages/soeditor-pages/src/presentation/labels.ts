import {
  PAGE_FIELD_DEFAULT_LABELS,
  type PageFieldKind,
} from "../fields/page-field-model.js";
import type { PageSectionStart } from "../model/page-section-start.js";
import type {
  PageTemplateId,
  PageTemplateOptions,
} from "../model/page-template.js";

/**
 * View-only Pages copy shared by DOM, Canvas, and default UI. It never enters
 * PageSectionNode state or composition geometry.
 */
export interface PagesLabels {
  readonly header: string;
  readonly footer: string;
  /** Variant prefixes; `oddPages` replaces `default` when odd/even differ. */
  readonly firstPage: string;
  readonly evenPages: string;
  readonly oddPages: string;
  /** Cross-section inheritance indicator. */
  readonly linkedToPrevious: string;
  readonly sectionNumber: (sectionNumber: number) => string;
  /** Canvas activation hints on inactive stories. */
  readonly editHeaderHint: string;
  readonly editFooterHint: string;
  readonly editBodyHint: string;
  /** Inline break and region chrome labels. */
  readonly pageBreak: string;
  readonly closeRegion: string;
  readonly emptyRegion: string;
  readonly differentFirstPage: string;
  readonly differentOddEven: string;
  readonly options: string;
  readonly removeHeader: string;
  readonly removeFooter: string;
  readonly pageNumbers: string;
  readonly regionFormat: string;
  readonly sectionStart: Readonly<Record<PageSectionStart, string>>;
  readonly columns: (count: number) => string;
  readonly fields: Readonly<Record<PageFieldKind, string>>;
}

export type PagesLabelsInput = Partial<
  Omit<PagesLabels, "sectionStart" | "fields">
> & {
  readonly sectionStart?: Partial<Record<PageSectionStart, string>>;
  readonly fields?: Partial<Record<PageFieldKind, string>>;
};

export const DEFAULT_PAGES_LABELS: PagesLabels = Object.freeze({
  header: "页眉",
  footer: "页脚",
  firstPage: "首页",
  evenPages: "偶数页",
  oddPages: "奇数页",
  linkedToPrevious: "与上一节相同",
  sectionNumber: (sectionNumber: number) => `第 ${sectionNumber} 节`,
  editHeaderHint: "双击编辑页眉",
  editFooterHint: "双击编辑页脚",
  editBodyHint: "双击编辑正文",
  pageBreak: "分页符",
  closeRegion: "关闭",
  emptyRegion: "（空）",
  differentFirstPage: "首页不同",
  differentOddEven: "奇偶页不同",
  options: "选项",
  removeHeader: "移除页眉",
  removeFooter: "移除页脚",
  pageNumbers: "页码",
  regionFormat: "页眉页脚格式",
  sectionStart: Object.freeze({
    next: "分节符（下一页）",
    odd: "分节符（奇数页）",
    even: "分节符（偶数页）",
  }),
  columns: (count: number) => `${count} 栏`,
  fields: PAGE_FIELD_DEFAULT_LABELS,
});

export function normalizePagesLabels(
  input: PagesLabelsInput | undefined,
): PagesLabels {
  if (input === undefined) return DEFAULT_PAGES_LABELS;
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("@soeditor/pages labels must be an object");
  }
  const labels: PagesLabels = Object.freeze({
    ...DEFAULT_PAGES_LABELS,
    ...input,
    sectionStart: Object.freeze({
      ...DEFAULT_PAGES_LABELS.sectionStart,
      ...input.sectionStart,
    }),
    fields: Object.freeze({
      ...DEFAULT_PAGES_LABELS.fields,
      ...input.fields,
    }),
  });
  for (const [key, value] of Object.entries(labels)) {
    if (key === "columns" || key === "sectionNumber") {
      if (typeof value !== "function") {
        throw new TypeError(`@soeditor/pages labels.${key} must be a function`);
      }
      continue;
    }
    const strings =
      typeof value === "object" ? Object.values(value as object) : [value];
    if (strings.some((text) => typeof text !== "string")) {
      throw new TypeError(`@soeditor/pages labels.${key} must be text`);
    }
  }
  return labels;
}

/** Label of one header/footer variant, following Word/Google-Docs naming. */
export function pageTemplateLabel(
  labels: PagesLabels,
  kind: "header" | "footer",
  templateId: PageTemplateId,
  options: PageTemplateOptions,
): string {
  const base = kind === "header" ? labels.header : labels.footer;
  if (templateId === "first") return `${labels.firstPage}${base}`;
  if (templateId === "even") return `${labels.evenPages}${base}`;
  return options.differentOddEven ? `${labels.oddPages}${base}` : base;
}

/** Rich region identity badge text shown on active Canvas/DOM guides. */
export function formatActiveRegionGuideLabel(input: {
  readonly labels: PagesLabels;
  readonly kind: "header" | "footer";
  readonly templateId: PageTemplateId;
  readonly options: PageTemplateOptions;
  readonly sectionNumber: number;
  readonly sectionCount: number;
  readonly linkedFromPrevious: boolean;
}): string {
  const base = pageTemplateLabel(
    input.labels,
    input.kind,
    input.templateId,
    input.options,
  );
  const parts: string[] = [base];
  if (input.sectionCount > 1) {
    parts.push(input.labels.sectionNumber(input.sectionNumber));
  }
  if (input.linkedFromPrevious) {
    parts.push(input.labels.linkedToPrevious);
  }
  return parts.join(" · ");
}

/** DOM-only CSS strings for labels painted by pseudo-elements. */
export function toPagesLabelCssVariables(
  labels: PagesLabels,
): Readonly<Record<string, string>> {
  const variables: Record<string, string> = {
    "--soeditor-page-label-page-break": cssString(labels.pageBreak),
  };
  for (const [kind, text] of Object.entries(labels.fields)) {
    variables[`--soeditor-page-label-field-${kind}`] = cssString(text);
  }
  return Object.freeze(variables);
}

function cssString(text: string): string {
  return `"${text.replace(/[\\"]/gu, "\\$&").replace(/\n/gu, "\\a ")}"`;
}

const labelsByEditor = new WeakMap<object, PagesLabels>();

/** @internal Associate normalized labels with one editor instance. */
export function registerPagesLabelsForEditor(
  editor: object,
  labels: PagesLabels,
): () => void {
  labelsByEditor.set(editor, labels);
  return () => {
    if (labelsByEditor.get(editor) === labels) {
      labelsByEditor.delete(editor);
    }
  };
}

/** @internal Read the normalized labels registered for an editor, or defaults. */
export function getPagesLabelsForEditor(editor: object): PagesLabels {
  return labelsByEditor.get(editor) ?? DEFAULT_PAGES_LABELS;
}
