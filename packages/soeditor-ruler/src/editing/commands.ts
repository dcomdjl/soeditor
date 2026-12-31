import {
  $getNodeByKey,
  $isElementNode,
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  type LexicalCommand,
  type LexicalEditor,
} from "lexical";

import {
  $isPageSectionNode,
  getPagesSectionRegionMetrics,
  normalizePageFormat,
  pageFormatsEqual,
  type PageFormat,
  type PageMargins,
} from "@soeditor/pages";

import {
  $getRulerBlockFormat,
  $setRulerBlockFormat,
  normalizeRulerBlockFormat,
  rulerBlockFormatsEqual,
  type RulerBlockFormat,
  type RulerBlockFormatInput,
} from "../model/block-format.js";
import {
  clampHorizontalPageMargins,
  clampPageHeaderFooterDistances,
  clampRulerBlockFormat,
  clampVerticalPageMargins,
  type RulerGeometryConfig,
  type RulerPageRegionHeights,
} from "../model/geometry.js";
import {
  $getRulerBlockContentWidth,
  $getRulerSelectionBlockTargets,
  $getRulerSelectionPageSection,
} from "./selection.js";

export interface RulerExpectedBlockFormat {
  readonly key: string;
  readonly format: RulerBlockFormat;
}

export interface SetRulerBlockFormatPayload {
  readonly targets: readonly RulerExpectedBlockFormat[];
  readonly patch: RulerBlockFormatInput;
  /** Content width used to preserve a minimum editable line width. */
  readonly contentWidth: number;
}

export interface RulerPageFormatPatch {
  readonly margins?: Partial<PageMargins>;
  readonly headerDistance?: number;
  readonly footerDistance?: number;
}

export interface SetRulerPageFormatPayload {
  readonly sectionKey: string;
  readonly expectedFormat: PageFormat;
  readonly patch: RulerPageFormatPatch;
  /** Accepted layout guard used to keep header/footer content on the page. */
  readonly regionHeights?: Partial<RulerPageRegionHeights>;
}

export const SET_RULER_BLOCK_FORMAT_COMMAND: LexicalCommand<SetRulerBlockFormatPayload> =
  createCommand("@soeditor/ruler/SET_RULER_BLOCK_FORMAT_COMMAND");

export const SET_RULER_PAGE_FORMAT_COMMAND: LexicalCommand<SetRulerPageFormatPayload> =
  createCommand("@soeditor/ruler/SET_RULER_PAGE_FORMAT_COMMAND");

export function registerRulerCommands(
  editor: LexicalEditor,
  geometry: RulerGeometryConfig,
): () => void {
  const unregisterBlock = editor.registerCommand(
    SET_RULER_BLOCK_FORMAT_COMMAND,
    (payload) =>
      editor.isEditable() && $applyRulerBlockFormat(payload, geometry),
    COMMAND_PRIORITY_EDITOR,
  );
  const unregisterPageFormat = editor.registerCommand(
    SET_RULER_PAGE_FORMAT_COMMAND,
    (payload) => applyRulerPageFormatCommand(editor, payload, geometry),
    COMMAND_PRIORITY_EDITOR,
  );
  return () => {
    unregisterPageFormat();
    unregisterBlock();
  };
}

function applyRulerPageFormatCommand(
  editor: LexicalEditor,
  payload: SetRulerPageFormatPayload,
  geometry: RulerGeometryConfig,
): boolean {
  if (!editor.isEditable()) {
    return false;
  }
  try {
    return $applyRulerPageFormat(
      payload,
      geometry,
      acceptedRegionHeights(editor, payload.sectionKey),
    );
  } catch {
    return false;
  }
}

export function $applyRulerBlockFormat(
  payload: SetRulerBlockFormatPayload,
  geometry: Pick<RulerGeometryConfig, "minimumTextWidth">,
): boolean {
  try {
    return $applyRulerBlockFormatUnsafe(payload, geometry);
  } catch {
    return false;
  }
}

function $applyRulerBlockFormatUnsafe(
  payload: SetRulerBlockFormatPayload,
  geometry: Pick<RulerGeometryConfig, "minimumTextWidth">,
): boolean {
  if (
    payload.targets.length === 0 ||
    !Number.isFinite(payload.contentWidth) ||
    payload.contentWidth <= 0
  ) {
    return false;
  }
  const selectedKeys = $getRulerSelectionBlockTargets().map((node) =>
    node.getKey(),
  );
  const targetKeys = payload.targets.map(({ key }) => key);
  if (!sameKeys(selectedKeys, targetKeys)) {
    return false;
  }
  const targets = payload.targets.map(({ key, format }) => {
    const node = $getNodeByKey(key);
    return $isElementNode(node) &&
      rulerBlockFormatsEqual($getRulerBlockFormat(node), format)
      ? node
      : null;
  });
  if (targets.some((node) => node === null)) {
    return false;
  }
  const updates: readonly {
    readonly node: NonNullable<(typeof targets)[number]>;
    readonly current: RulerBlockFormat;
    readonly next: RulerBlockFormat;
  }[] = targets.map((node) => {
    const target = node!;
    const contentWidth = Math.min(
      payload.contentWidth,
      $getRulerBlockContentWidth(target) ?? payload.contentWidth,
    );
    const current = $getRulerBlockFormat(target);
    const requested = normalizeRulerBlockFormat({
      ...current,
      ...payload.patch,
    });
    const next = clampRulerBlockFormat(
      requested,
      contentWidth,
      geometry.minimumTextWidth,
      changedBlockFormatField(payload.patch),
    );
    return { node: target, current, next };
  });
  const changed = updates.filter(
    ({ current, next }) => !rulerBlockFormatsEqual(current, next),
  );
  for (const { node, next } of changed) {
    $setRulerBlockFormat(node, next);
  }
  return changed.length > 0;
}

export function $applyRulerPageFormat(
  payload: SetRulerPageFormatPayload,
  geometry: Pick<RulerGeometryConfig, "minimumTextWidth" | "minimumTextHeight">,
  acceptedHeights?: Partial<RulerPageRegionHeights>,
): boolean {
  try {
    return $applyRulerPageFormatUnsafe(payload, geometry, acceptedHeights);
  } catch {
    return false;
  }
}

function $applyRulerPageFormatUnsafe(
  payload: SetRulerPageFormatPayload,
  geometry: Pick<RulerGeometryConfig, "minimumTextWidth" | "minimumTextHeight">,
  acceptedHeights?: Partial<RulerPageRegionHeights>,
): boolean {
  const selectedSection = $getRulerSelectionPageSection();
  const section = $getNodeByKey(payload.sectionKey);
  if (
    !$isPageSectionNode(section) ||
    selectedSection?.getKey() !== section.getKey() ||
    !pageFormatsEqual(section.getPageFormat(), payload.expectedFormat)
  ) {
    return false;
  }
  const current = section.getPageFormat();
  const marginsPatch = payload.patch.margins ?? {};
  const regionHeights = mergeRegionHeights(
    payload.regionHeights,
    acceptedHeights,
    {
      header: Math.max(0, current.margins.top - current.headerDistance),
      footer: Math.max(0, current.margins.bottom - current.footerDistance),
    },
  );
  const requestedDistances = {
    headerDistance: payload.patch.headerDistance ?? current.headerDistance,
    footerDistance: payload.patch.footerDistance ?? current.footerDistance,
  };
  const horizontal = hasHorizontalMarginPatch(marginsPatch)
    ? clampHorizontalPageMargins(
        current,
        {
          left: marginsPatch.left ?? current.margins.left,
          right: marginsPatch.right ?? current.margins.right,
        },
        geometry.minimumTextWidth,
        changedHorizontalEdge(marginsPatch),
        section.getPageColumns(),
      )
    : { left: current.margins.left, right: current.margins.right };
  const vertical = hasVerticalMarginPatch(marginsPatch)
    ? clampVerticalPageMargins(
        current,
        {
          top: marginsPatch.top ?? current.margins.top,
          bottom: marginsPatch.bottom ?? current.margins.bottom,
        },
        geometry.minimumTextHeight,
        changedVerticalEdge(marginsPatch),
        {
          top: requestedDistances.headerDistance + regionHeights.header,
          bottom: requestedDistances.footerDistance + regionHeights.footer,
        },
      )
    : { top: current.margins.top, bottom: current.margins.bottom };
  const nextMargins = { ...current.margins, ...horizontal, ...vertical };
  const changesVerticalGeometry =
    hasVerticalMarginPatch(marginsPatch) ||
    payload.patch.headerDistance !== undefined ||
    payload.patch.footerDistance !== undefined;
  const distances = changesVerticalGeometry
    ? clampPageHeaderFooterDistances(
        { ...current, margins: nextMargins },
        requestedDistances,
        regionHeights,
      )
    : {
        headerDistance: current.headerDistance,
        footerDistance: current.footerDistance,
      };
  const next = normalizePageFormat({
    size: current.size,
    margins: nextMargins,
    headerDistance: distances.headerDistance,
    footerDistance: distances.footerDistance,
  });
  if (pageFormatsEqual(current, next)) {
    return false;
  }
  section.setPageFormat(next);
  return true;
}

function acceptedRegionHeights(
  editor: LexicalEditor,
  sectionKey: string,
): RulerPageRegionHeights | undefined {
  try {
    const metrics = getPagesSectionRegionMetrics(editor, sectionKey);
    return metrics === null
      ? undefined
      : {
          header: metrics.headerHeight,
          footer: metrics.footerHeight,
        };
  } catch {
    return undefined;
  }
}

function mergeRegionHeights(
  requested: Partial<RulerPageRegionHeights> | undefined,
  accepted: Partial<RulerPageRegionHeights> | undefined,
  fallback: RulerPageRegionHeights,
): RulerPageRegionHeights {
  return Object.freeze({
    header: maximumNonNegativeFinite(
      requested?.header,
      accepted?.header,
      fallback.header,
      "header height",
    ),
    footer: maximumNonNegativeFinite(
      requested?.footer,
      accepted?.footer,
      fallback.footer,
      "footer height",
    ),
  });
}

function maximumNonNegativeFinite(
  first: number | undefined,
  second: number | undefined,
  fallback: number,
  name: string,
): number {
  const values = [first, second].filter(
    (value): value is number => value !== undefined,
  );
  if (
    !Number.isFinite(fallback) ||
    fallback < 0 ||
    values.some((value) => !Number.isFinite(value) || value < 0)
  ) {
    throw new RangeError(`${name} must be non-negative and finite`);
  }
  return values.length === 0 ? fallback : Math.max(...values);
}

function sameKeys(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((key, index) => key === right[index])
  );
}

function changedBlockFormatField(
  patch: RulerBlockFormatInput,
): keyof RulerBlockFormat | undefined {
  const fields = (
    ["startIndent", "firstLineIndent", "endIndent"] as const
  ).filter((field) => patch[field] !== undefined);
  return fields.length === 1 ? fields[0] : undefined;
}

function hasHorizontalMarginPatch(margins: Partial<PageMargins>): boolean {
  return margins.left !== undefined || margins.right !== undefined;
}

function hasVerticalMarginPatch(margins: Partial<PageMargins>): boolean {
  return margins.top !== undefined || margins.bottom !== undefined;
}

function changedHorizontalEdge(
  margins: Partial<PageMargins>,
): "left" | "right" | undefined {
  const changesLeft = margins.left !== undefined;
  const changesRight = margins.right !== undefined;
  return changesLeft === changesRight
    ? undefined
    : changesLeft
      ? "left"
      : "right";
}

function changedVerticalEdge(
  margins: Partial<PageMargins>,
): "top" | "bottom" | undefined {
  const changesTop = margins.top !== undefined;
  const changesBottom = margins.bottom !== undefined;
  return changesTop === changesBottom
    ? undefined
    : changesTop
      ? "top"
      : "bottom";
}
