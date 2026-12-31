import {
  DEFAULT_PAGE_TEMPLATE_ID,
  DEFAULT_PAGE_TEMPLATE_OPTIONS,
  selectPageTemplateId,
  type PageTemplateId,
  type PageTemplateSelectionContext,
} from "../model/page-template.js";
import type { PageSectionSpec } from "./pages-compose-types.js";

/**
 * Immutable composition view of one section-local page template.
 *
 * Templates are persisted as section stories; keeping their identity behind
 * this owner lets physical-page placement, fields, and editing consume one
 * selection truth instead of each assuming a single template per section.
 */
export interface PageTemplateSpec {
  readonly id: string;
  readonly headerFlowId: string;
  readonly footerFlowId: string;
}

export function defaultPageTemplateForSection(
  section: PageSectionSpec,
): PageTemplateSpec {
  const template = pageTemplateForId(section, DEFAULT_PAGE_TEMPLATE_ID);
  if (template === null)
    throw new Error(
      `Pages section ${section.key} requires its default template`,
    );
  return template;
}

export function pageTemplateForId(
  section: PageSectionSpec,
  templateId: string,
): PageTemplateSpec | null {
  const template = section.templates.get(templateId);
  if (template === undefined) {
    return null;
  }
  return Object.freeze({
    id: templateId,
    headerFlowId: template.headerFlowId,
    footerFlowId: template.footerFlowId,
  });
}

/**
 * Single owner for choosing the template used by one real physical page. The
 * Word selection rule lives in the model; the spec only carries composed
 * (enabled) variants, so a selected variant is always present.
 */
export function selectPageTemplate(
  section: PageSectionSpec,
  context: PageTemplateSelectionContext,
): PageTemplateSpec & { readonly id: PageTemplateId } {
  const templateId = selectPageTemplateId(
    section.templateOptions ?? DEFAULT_PAGE_TEMPLATE_OPTIONS,
    context,
  );
  const template = pageTemplateForId(section, templateId);
  if (template === null) {
    throw new Error(
      `Pages section ${section.key} selects template ${templateId} without a composed flow`,
    );
  }
  return Object.freeze({ ...template, id: templateId });
}
