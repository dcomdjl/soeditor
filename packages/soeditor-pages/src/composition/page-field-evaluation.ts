import type { CanvasPaintTextReplacement } from "@soeditor/surface-canvas/extension";

import {
  isPageFieldKind,
  isPageFieldNumberFormat,
} from "../fields/page-field-model.js";
import {
  DEFAULT_PAGE_NUMBERING,
  formatPageNumber,
  type PageNumberFormat,
} from "../model/page-numbering.js";
import type {
  PageFieldSpec,
  PageSectionSpec,
  PagesComposeDiagnostic,
  VisualPage,
} from "./pages-compose-types.js";
import { pageTemplateForId } from "./page-template.js";

export function evaluatePageFields(
  pages: readonly VisualPage[],
  sections: readonly PageSectionSpec[],
  diagnostics: PagesComposeDiagnostic[],
): {
  readonly pages: readonly VisualPage[];
  readonly scannedPages: number;
} {
  const totalPages = pages.length;
  const fieldIndex = buildPageFieldSectionIndex(sections);
  if (fieldIndex.size === 0) {
    return Object.freeze({ pages, scannedPages: 0 });
  }
  for (const page of pages) {
    const section = fieldIndex.get(page.sectionKey);
    if (section === undefined) continue;
    section.totalPages += 1;
    const template =
      page.templateId === null
        ? undefined
        : section.templates.get(page.templateId);
    if (template === undefined || page.isBlank) continue;
    template.logicalPageNumbers.push(page.logicalPageNumber);
    template.sectionPageNumbers.push(page.sectionPageNumber);
  }
  for (const section of sections) {
    const sectionIndex = fieldIndex.get(section.key);
    if (sectionIndex === undefined) continue;
    const sectionFormat = (section.numbering ?? DEFAULT_PAGE_NUMBERING).format;
    for (const field of section.pageFields ?? []) {
      const templateIndex = sectionIndex.templates.get(field.templateId)!;
      if (templateIndex.logicalPageNumbers.length === 0) continue;
      const numberFormat = resolveFieldNumberFormat(field, sectionFormat);
      const longestText = longestFieldValueText(
        field.kind,
        templateIndex,
        totalPages,
        sectionIndex.totalPages,
        numberFormat,
      );
      if (longestText.length > field.reservedDigits) {
        diagnostics.push(
          Object.freeze({
            code: "PAGE_FIELD_CAPACITY" as const,
            sectionKey: section.key,
            nodeKey: field.key,
            message: `Page field ${field.key} reserves ${field.reservedDigits} digits; EditorState keeps only the expression, the complete evaluated value is ${longestText}, and the fixed-width Canvas replacement paints a single-line ellipsis`,
          }),
        );
      }
    }
  }

  return Object.freeze({
    pages: Object.freeze(
      pages.map((page) => {
        if (page.isBlank) {
          return page;
        }
        const section = fieldIndex.get(page.sectionKey);
        const template =
          page.templateId === null
            ? undefined
            : section?.templates.get(page.templateId);
        if (section === undefined || template === undefined) {
          return page;
        }
        let changed = false;
        const placements = page.target.placements.map((placement) => {
          const fields = template.fieldsByFlow.get(placement.flowId);
          if (fields === undefined) {
            return placement;
          }
          changed = true;
          const replacements: CanvasPaintTextReplacement[] = fields.map(
            (field) =>
              Object.freeze({
                atomKey: field.key,
                text: pageFieldText(
                  field,
                  page,
                  totalPages,
                  section.totalPages,
                  section.numberFormat,
                ),
                alignment: field.alignment,
              }),
          );
          return Object.freeze({
            ...placement,
            textReplacements: Object.freeze([
              ...(placement.textReplacements ?? []),
              ...replacements,
            ]),
          });
        });
        if (!changed) return page;
        const target = Object.freeze({
          ...page.target,
          placements: Object.freeze(placements),
        });
        return Object.freeze({ ...page, target });
      }),
    ),
    scannedPages: pages.length,
  });
}

function resolveFieldNumberFormat(
  field: PageFieldSpec,
  sectionFormat: PageNumberFormat,
): PageNumberFormat {
  return field.numberFormat === undefined || field.numberFormat === "inherit"
    ? sectionFormat
    : field.numberFormat;
}

function pageFieldText(
  field: PageFieldSpec,
  page: VisualPage,
  totalPages: number,
  sectionPageTotal: number,
  sectionFormat: PageNumberFormat,
): string {
  const format = resolveFieldNumberFormat(field, sectionFormat);
  switch (field.kind) {
    case "page-number":
      return formatPageNumber(page.logicalPageNumber, format);
    case "total-pages":
      return formatPageNumber(totalPages, format);
    case "section-page-number":
      return formatPageNumber(page.sectionPageNumber, format);
    case "section-total-pages":
      return formatPageNumber(sectionPageTotal, format);
  }
}

function longestFieldValueText(
  kind: PageFieldSpec["kind"],
  templateIndex: TemplateFieldIndex,
  totalPages: number,
  sectionPageTotal: number,
  format: PageNumberFormat,
): string {
  if (kind === "total-pages") {
    return formatPageNumber(totalPages, format);
  }
  if (kind === "section-total-pages") {
    return formatPageNumber(sectionPageTotal, format);
  }
  const values =
    kind === "section-page-number"
      ? templateIndex.sectionPageNumbers
      : templateIndex.logicalPageNumbers;
  let longest = "";
  for (const value of values) {
    const formatted = formatPageNumber(value, format);
    if (formatted.length >= longest.length) {
      longest = formatted;
    }
  }
  return longest;
}

export function validatePageFields(section: PageSectionSpec): void {
  const fields = section.pageFields ?? [];
  const seenKeys = new Set<string>();
  for (const field of fields) {
    // Shared linked stories may be referenced across enabled variants of the
    // same section, so deduplicate key per (templateId, region, key).
    const scopedKey = `${field.templateId}:${field.region}:${field.key}`;
    if (field.key.length === 0 || seenKeys.has(scopedKey)) {
      throw new Error(
        `Pages section ${section.key} has a missing or duplicated page field key`,
      );
    }
    seenKeys.add(scopedKey);
    if (
      !isPageFieldKind(field.kind) ||
      !Number.isInteger(field.reservedDigits) ||
      field.reservedDigits < 1 ||
      field.reservedDigits > 12 ||
      (field.alignment !== "start" &&
        field.alignment !== "center" &&
        field.alignment !== "end") ||
      (field.numberFormat !== undefined &&
        !isPageFieldNumberFormat(field.numberFormat)) ||
      (field.region !== "header" && field.region !== "footer") ||
      typeof field.templateId !== "string" ||
      field.templateId.length === 0 ||
      field.templateId.length > 128
    ) {
      throw new Error(
        `Pages section ${section.key} has an invalid page field ${field.key}`,
      );
    }
    if (pageTemplateForId(section, field.templateId) === null) {
      throw new Error(
        `Pages section ${section.key} page field ${field.key} references unknown template ${field.templateId}`,
      );
    }
  }
}

interface TemplateFieldIndex {
  readonly fieldsByFlow: Map<string, PageFieldSpec[]>;
  readonly logicalPageNumbers: number[];
  readonly sectionPageNumbers: number[];
}

interface SectionFieldIndex {
  totalPages: number;
  readonly numberFormat: PageNumberFormat;
  readonly templates: Map<string, TemplateFieldIndex>;
}

function buildPageFieldSectionIndex(
  sections: readonly PageSectionSpec[],
): Map<string, SectionFieldIndex> {
  const index = new Map<string, SectionFieldIndex>();
  for (const section of sections) {
    const fields = section.pageFields ?? [];
    if (fields.length === 0) {
      continue;
    }
    const templates = new Map<string, TemplateFieldIndex>();
    for (const field of fields) {
      const templateIndex = templates.get(field.templateId) ?? {
        fieldsByFlow: new Map<string, PageFieldSpec[]>(),
        logicalPageNumbers: [],
        sectionPageNumbers: [],
      };
      const template = pageTemplateForId(section, field.templateId)!;
      const flowId =
        field.region === "header"
          ? template.headerFlowId
          : template.footerFlowId;
      const flowFields = templateIndex.fieldsByFlow.get(flowId) ?? [];
      flowFields.push(field);
      templateIndex.fieldsByFlow.set(flowId, flowFields);
      templates.set(field.templateId, templateIndex);
    }
    index.set(section.key, {
      totalPages: 0,
      numberFormat: (section.numbering ?? DEFAULT_PAGE_NUMBERING).format,
      templates,
    });
  }
  return index;
}
