import { DEFAULT_PAGE_TEMPLATE_ID } from "../model/page-template.js";
import type {
  PageSectionComposeArtifact,
  PageSectionSpec,
  PagesComposeDiagnostic,
} from "./pages-compose-types.js";
import type { PageSectionFragmentationGeometry } from "./section-fragmentation.js";

/**
 * Converts accepted section/flow extents into Pages-owned page diagnostics.
 * Region diagnostics are reported per persisted template so an overflowing
 * additional template story is surfaced even while another template paints.
 */
export function sectionOverflowDiagnostics(
  section: PageSectionSpec,
  artifact: PageSectionComposeArtifact,
  geometries: ReadonlyMap<string, PageSectionFragmentationGeometry>,
): readonly PagesComposeDiagnostic[] {
  const geometry = geometries.get(DEFAULT_PAGE_TEMPLATE_ID)!;
  const diagnostics: PagesComposeDiagnostic[] = [];
  if (
    artifact.bodyFragmentation.flow.metrics.inlineSize >
    geometry.bodyColumnWidth
  ) {
    diagnostics.push(
      Object.freeze({
        code: "PAGE_BODY_INLINE_OVERFLOW" as const,
        sectionKey: section.key,
        message: `Page body in section ${section.key} exceeds the configured content width`,
      }),
    );
  }
  for (const [templateId, template] of artifact.templateFlows) {
    const templateGeometry = geometries.get(templateId)!;
    const label =
      templateId === DEFAULT_PAGE_TEMPLATE_ID ? "" : ` template ${templateId}`;
    if (template.headerHeight > templateGeometry.headerRegionHeight) {
      diagnostics.push(
        Object.freeze({
          code: "PAGE_HEADER_OVERFLOW" as const,
          sectionKey: section.key,
          message: `Page header${label} in section ${section.key} exceeds the configured top-margin region`,
        }),
      );
    }
    if (template.headerFlow.metrics.inlineSize > geometry.pageContentWidth) {
      diagnostics.push(
        Object.freeze({
          code: "PAGE_HEADER_INLINE_OVERFLOW" as const,
          sectionKey: section.key,
          message: `Page header${label} in section ${section.key} exceeds the configured content width`,
        }),
      );
    }
    if (template.footerHeight > templateGeometry.footerRegionHeight) {
      diagnostics.push(
        Object.freeze({
          code: "PAGE_FOOTER_OVERFLOW" as const,
          sectionKey: section.key,
          message: `Page footer${label} in section ${section.key} exceeds the configured bottom-margin region`,
        }),
      );
    }
    if (template.footerFlow.metrics.inlineSize > geometry.pageContentWidth) {
      diagnostics.push(
        Object.freeze({
          code: "PAGE_FOOTER_INLINE_OVERFLOW" as const,
          sectionKey: section.key,
          message: `Page footer${label} in section ${section.key} exceeds the configured content width`,
        }),
      );
    }
  }
  return Object.freeze(diagnostics);
}
