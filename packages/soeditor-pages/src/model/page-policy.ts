import type { PageTemplateId } from "./page-template.js";

/**
 * Pure context supplied to OEM editing-policy callbacks.
 *
 * Policies are evaluated synchronously at command and Surface-activation
 * boundaries so OEM hosts (such as EMR template-design vs. clinician-authoring
 * modes) can dynamically lock headers/footers or page setup without recreating
 * the editor.
 */
export interface PagesPolicyContext {
  readonly sectionKey: string;
  readonly sectionIndex: number;
  readonly region?: "body" | "header" | "footer";
  readonly templateId?: PageTemplateId;
}

export interface PagesEditingPolicy {
  /** Whether the user may enter or edit the section's header story. */
  readonly canEditHeader?: (context: PagesPolicyContext) => boolean;
  /** Whether the user may enter or edit the section's footer story. */
  readonly canEditFooter?: (context: PagesPolicyContext) => boolean;
  /** Whether the user may change paper size, margins, orientation, columns, or template switches. */
  readonly canModifyPageSetup?: (context: PagesPolicyContext) => boolean;
  /** Whether the user may insert or merge sections. */
  readonly canModifySections?: (context: PagesPolicyContext) => boolean;
  /** Whether the user may insert or remove explicit page breaks. */
  readonly canEditPageBreaks?: (context: PagesPolicyContext) => boolean;
}

export const DEFAULT_PAGES_EDITING_POLICY: PagesEditingPolicy = Object.freeze(
  {},
);

export function normalizePagesEditingPolicy(
  policy: PagesEditingPolicy | undefined,
): PagesEditingPolicy {
  if (policy === undefined) {
    return DEFAULT_PAGES_EDITING_POLICY;
  }
  if (policy === null || typeof policy !== "object" || Array.isArray(policy)) {
    throw new TypeError("@soeditor/pages editingPolicy must be an object");
  }
  for (const key of Object.keys(policy) as (keyof PagesEditingPolicy)[]) {
    if (
      key !== "canEditHeader" &&
      key !== "canEditFooter" &&
      key !== "canModifyPageSetup" &&
      key !== "canModifySections" &&
      key !== "canEditPageBreaks"
    ) {
      throw new TypeError(
        `@soeditor/pages editingPolicy has unknown key ${String(key)}`,
      );
    }
    const handler = policy[key];
    if (handler !== undefined && typeof handler !== "function") {
      throw new TypeError(
        `@soeditor/pages editingPolicy.${key} must be a function`,
      );
    }
  }
  return Object.freeze({ ...policy });
}

function evaluatePolicy(
  predicate: ((context: PagesPolicyContext) => boolean) | undefined,
  context: PagesPolicyContext,
): boolean {
  if (predicate === undefined) {
    return true;
  }
  try {
    return predicate(Object.freeze({ ...context })) === true;
  } catch {
    // Fail closed when a host policy callback throws.
    return false;
  }
}

export function isPageRegionEditingAllowed(
  policy: PagesEditingPolicy,
  context: PagesPolicyContext & { readonly region: "header" | "footer" },
): boolean {
  return evaluatePolicy(
    context.region === "header" ? policy.canEditHeader : policy.canEditFooter,
    context,
  );
}

export function isPageSetupModificationAllowed(
  policy: PagesEditingPolicy,
  context: PagesPolicyContext,
): boolean {
  return evaluatePolicy(policy.canModifyPageSetup, context);
}

export function isPageSectionModificationAllowed(
  policy: PagesEditingPolicy,
  context: PagesPolicyContext,
): boolean {
  return evaluatePolicy(policy.canModifySections, context);
}

export function isPageBreakEditingAllowed(
  policy: PagesEditingPolicy,
  context: PagesPolicyContext,
): boolean {
  return evaluatePolicy(policy.canEditPageBreaks, context);
}
