import type { EditorState, LexicalEditor } from "lexical";

import {
  getPagesSectionRegionMetrics,
  pageFormatsEqual,
  registerPagesLayoutSummaryListener,
  type PageColumns,
  type PageFormat,
} from "@soeditor/pages";

import {
  $getRulerBlockFormat,
  rulerBlockFormatsEqual,
  type RulerBlockFormat,
} from "../model/block-format.js";
import { $getRulerBlockDirection } from "../model/block-target.js";
import type { RulerPageRegionHeights } from "../model/geometry.js";
import {
  $getRulerBlockContentWidth,
  $getRulerSelectionBlockTargets,
  $getRulerSelectionPageRegion,
  $getRulerSelectionPageSection,
  type RulerSelectionPageRegion,
} from "../editing/selection.js";

export interface RulerBlockSelectionSnapshot {
  readonly targets: readonly {
    readonly key: string;
    readonly format: RulerBlockFormat;
  }[];
  readonly startIndent: number | null;
  readonly firstLineIndent: number | null;
  readonly endIndent: number | null;
  readonly direction: "ltr" | "rtl" | "mixed";
  /** Narrowest selected Pages story width; null for entirely unpaged targets. */
  readonly contentWidth: number | null;
}

export interface RulerPageSnapshot {
  readonly sectionKey: string;
  readonly format: PageFormat;
  readonly columns: PageColumns;
  readonly activeRegion: RulerSelectionPageRegion;
  /** Accepted, unzoomed Page region content heights when Canvas has a frame. */
  readonly regionHeights: RulerPageRegionHeights | null;
}

export interface RulerSnapshot {
  readonly block: RulerBlockSelectionSnapshot | null;
  readonly page: RulerPageSnapshot | null;
}

export type RulerSnapshotListener = (snapshot: RulerSnapshot) => void;

export function getRulerSnapshot(editor: LexicalEditor): RulerSnapshot {
  return withAcceptedRegionHeights(
    editor,
    createRulerSnapshot(editor.getEditorState()),
  );
}

export function createRulerSnapshot(editorState: EditorState): RulerSnapshot {
  return editorState.read(() => {
    const targets = $getRulerSelectionBlockTargets();
    const page = $getRulerSelectionPageSection();
    const activeRegion = $getRulerSelectionPageRegion();
    const blockSnapshots = targets.map((node) =>
      Object.freeze({
        key: node.getKey(),
        format: $getRulerBlockFormat(node),
      }),
    );
    const first = blockSnapshots[0]?.format;
    const directions = new Set(
      targets.map((node) => $getRulerBlockDirection(node)),
    );
    const contentWidth = targets.reduce<number | null>((minimum, node) => {
      const width = $getRulerBlockContentWidth(node);
      return minimum === null
        ? width
        : width === null
          ? minimum
          : Math.min(minimum, width);
    }, null);
    return Object.freeze({
      block:
        first === undefined
          ? null
          : Object.freeze({
              targets: Object.freeze(blockSnapshots),
              startIndent: sameFormatField(
                blockSnapshots,
                first.startIndent,
                "startIndent",
              ),
              firstLineIndent: sameFormatField(
                blockSnapshots,
                first.firstLineIndent,
                "firstLineIndent",
              ),
              endIndent: sameFormatField(
                blockSnapshots,
                first.endIndent,
                "endIndent",
              ),
              direction: directions.size === 1 ? [...directions][0]! : "mixed",
              contentWidth,
            }),
      page:
        page === null
          ? null
          : Object.freeze({
              sectionKey: page.getKey(),
              format: page.getPageFormat(),
              columns: page.getPageColumns(),
              activeRegion,
              regionHeights: null,
            }),
    });
  });
}

export function registerRulerSnapshotListener(
  editor: LexicalEditor,
  listener: RulerSnapshotListener,
): () => void {
  if (typeof listener !== "function") {
    throw new TypeError("Ruler snapshot listener must be a function");
  }
  let previous = getRulerSnapshot(editor);
  const publish = (next: RulerSnapshot): void => {
    if (active && !rulerSnapshotsEqual(previous, next)) {
      previous = next;
      listener(next);
    }
  };
  let unregisterEditor = () => {};
  let unregisterPages = () => {};
  let active = true;
  const unregister = (): void => {
    if (!active) {
      return;
    }
    active = false;
    const errors: unknown[] = [];
    for (const unregister of [unregisterPages, unregisterEditor]) {
      try {
        unregister();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, "Ruler snapshot cleanup failed");
    }
  };
  try {
    unregisterEditor = editor.registerUpdateListener(({ editorState }) => {
      // An accepted Pages summary belongs to the previous Canvas presentation
      // until the Pages publisher emits again. Clear it on every EditorState
      // revision so a gesture cannot treat stale layout geometry as current.
      publish(createRulerSnapshot(editorState));
    });
    unregisterPages = registerPagesLayoutSummaryListener(editor, () => {
      publish(getRulerSnapshot(editor));
    });
    listener(previous);
  } catch (listenerError) {
    try {
      unregister();
    } catch (cleanupError) {
      throw new AggregateError(
        [listenerError, cleanupError],
        "Ruler initial snapshot delivery and cleanup failed",
      );
    }
    throw listenerError;
  }
  return unregister;
}

function withAcceptedRegionHeights(
  editor: LexicalEditor,
  snapshot: RulerSnapshot,
): RulerSnapshot {
  const page = snapshot.page;
  if (page === null) {
    return snapshot;
  }
  const metrics = getPagesSectionRegionMetrics(editor, page.sectionKey);
  if (metrics === null) {
    return snapshot;
  }
  return Object.freeze({
    ...snapshot,
    page: Object.freeze({
      ...page,
      regionHeights: Object.freeze({
        ...(metrics.bodyTop === undefined ? {} : { bodyTop: metrics.bodyTop }),
        ...(metrics.bodyBottom === undefined
          ? {}
          : { bodyBottom: metrics.bodyBottom }),
        header: metrics.headerHeight,
        footer: metrics.footerHeight,
      }),
    }),
  });
}

function sameFormatField(
  targets: RulerBlockSelectionSnapshot["targets"],
  value: number,
  field: keyof RulerBlockFormat,
): number | null {
  return targets.every((target) => target.format[field] === value)
    ? value
    : null;
}

function rulerSnapshotsEqual(
  left: RulerSnapshot,
  right: RulerSnapshot,
): boolean {
  if (left === right) {
    return true;
  }
  if (
    left.page?.sectionKey !== right.page?.sectionKey ||
    left.page?.columns.count !== right.page?.columns.count ||
    left.page?.columns.gap !== right.page?.columns.gap ||
    (left.page !== null &&
      right.page !== null &&
      !pageFormatsEqual(left.page.format, right.page.format)) ||
    (left.page === null) !== (right.page === null)
  ) {
    return false;
  }
  if (
    left.block?.direction !== right.block?.direction ||
    left.block?.contentWidth !== right.block?.contentWidth ||
    left.block?.startIndent !== right.block?.startIndent ||
    left.block?.firstLineIndent !== right.block?.firstLineIndent ||
    left.block?.endIndent !== right.block?.endIndent ||
    left.block?.targets.length !== right.block?.targets.length
  ) {
    return false;
  }
  if (left.page?.activeRegion !== right.page?.activeRegion) {
    return false;
  }
  if (
    left.page?.regionHeights?.bodyTop !== right.page?.regionHeights?.bodyTop ||
    left.page?.regionHeights?.bodyBottom !==
      right.page?.regionHeights?.bodyBottom ||
    left.page?.regionHeights?.header !== right.page?.regionHeights?.header ||
    left.page?.regionHeights?.footer !== right.page?.regionHeights?.footer ||
    (left.page?.regionHeights === null) !== (right.page?.regionHeights === null)
  ) {
    return false;
  }
  return (
    left.block?.targets.every((target, index) => {
      const candidate = right.block?.targets[index];
      return (
        candidate?.key === target.key &&
        rulerBlockFormatsEqual(candidate.format, target.format)
      );
    }) ?? right.block === null
  );
}
