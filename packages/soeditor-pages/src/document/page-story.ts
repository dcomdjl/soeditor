import {
  PAGE_TEMPLATE_SLOT_SEPARATOR,
  isPageTemplateId,
  type PageTemplateId,
} from "../model/page-template.js";

export const PAGE_HEADER_SLOT = "header";
export const PAGE_FOOTER_SLOT = "footer";
export const PAGE_SLOT_NAMES = Object.freeze([
  PAGE_HEADER_SLOT,
  PAGE_FOOTER_SLOT,
] as const);

export type PageSlotName = (typeof PAGE_SLOT_NAMES)[number];
export type PageStoryKind = "body" | PageSlotName;

/** Encode every template story with its explicit section-local identity. */
export function pageTemplateSlotName(
  kind: PageSlotName,
  templateId: PageTemplateId,
): string {
  return `${kind}${PAGE_TEMPLATE_SLOT_SEPARATOR}${templateId}`;
}

/** Decode a section slot name into its story kind and owning template id. */
export function parsePageTemplateSlotName(
  slotName: string,
): Readonly<{ kind: PageSlotName; templateId: PageTemplateId }> | null {
  const separatorIndex = slotName.indexOf(PAGE_TEMPLATE_SLOT_SEPARATOR);
  if (separatorIndex <= 0) {
    return null;
  }
  const kind = slotName.slice(0, separatorIndex);
  if (kind !== PAGE_HEADER_SLOT && kind !== PAGE_FOOTER_SLOT) {
    return null;
  }
  const templateId = slotName.slice(separatorIndex + 1);
  if (!isPageTemplateId(templateId)) {
    return null;
  }
  return Object.freeze({ kind, templateId });
}
