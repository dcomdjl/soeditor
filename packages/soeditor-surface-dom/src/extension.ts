export { registerDomInlineCaretPolicy } from "./runtime/inline-caret-runtime.js";
export {
  setDomInlineCaretPartBoundaryTarget,
  setDomInlineCaretOwnerTarget,
  SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
} from "./runtime/inline-caret-protocol.js";
export type {
  DomInlineCaretOwnerAccess,
  DomInlineCaretOwnerTarget,
  DomInlineCaretPolicy,
} from "./runtime/inline-caret-protocol.js";
export { resolveDomInlinePointerTarget } from "./runtime/inline-caret-hit.js";
export { canComposeInlineOwnerRange } from "@soeditor/render-kernel";
export type { InlineOwnerNavigationRequest } from "@soeditor/render-kernel";
export { DOM_CONTROLLED_COMPOSITION_UPDATE_TAG } from "./runtime/controlled-composition.js";

export { registerDomAtomResizeInteraction } from "./runtime/atom-resize.js";
export type {
  DomAtomResizeContribution,
  DomAtomResizeTarget,
} from "./runtime/atom-resize.js";

export {
  bindDomPresentationSlot,
  getDomPresentationSlot,
  registerDomInlinePresentationSource,
  SOEDITOR_DOM_PRESENTATION_HOST_ATTRIBUTE,
  SOEDITOR_DOM_PRESENTATION_PART_ATTRIBUTE,
  SOEDITOR_DOM_PRESENTATION_SLOT_ATTRIBUTE,
} from "./runtime/inline-presentation.js";
export type {
  DomInlineDecoration,
  DomInlinePresentation,
  DomInlinePresentationSource,
} from "./runtime/inline-presentation.js";
