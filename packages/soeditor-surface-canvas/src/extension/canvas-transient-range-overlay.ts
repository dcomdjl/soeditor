import type { NodeKey } from "lexical";

import {
  assertCanvasPlainDataGraph,
  normalizeCanvasColorToken,
} from "@soeditor/render-kernel";
import { validateCanvasContributionId } from "./contribution-id.js";

const MAX_LABEL_LENGTH = 512;
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const OVERLAY_KEYS = new Set(["id", "anchor", "focus", "style", "label"]);
const OVERLAY_STYLE_KEYS = new Set(["selectionColor", "caretColor"]);
const OVERLAY_POINT_KEYS = new Set(["key", "offset", "type"]);

/** A durable logical point supplied by an external, read-only presence store. */
export interface CanvasLogicalRangePoint {
  readonly key: NodeKey;
  readonly offset: number;
  readonly type: "text" | "element";
}

/** Paint-only colors for one transient logical range. */
export interface CanvasTransientRangeOverlayStyle {
  readonly selectionColor: string;
  readonly caretColor: string;
}

/**
 * One transient range projected over the current accepted Canvas scene.
 *
 * The range is not a Lexical Selection and is never written to EditorState.
 * Stale or currently unprojectable points are simply omitted from paint.
 */
export interface CanvasTransientRangeOverlay {
  /** Stable within the owning source snapshot. */
  readonly id: string;
  readonly anchor: CanvasLogicalRangePoint;
  readonly focus: CanvasLogicalRangePoint;
  readonly style: CanvasTransientRangeOverlayStyle;
  /** Optional short identity label for Surface-owned native presentation. */
  readonly label?: string;
}

/**
 * Dynamic, editor-lifetime source of read-only logical Canvas overlays.
 * `subscribe` must return an idempotent cleanup.
 */
export interface CanvasTransientRangeOverlaySource {
  /** Globally unique within one editor. */
  readonly id: string;
  getSnapshot(): readonly CanvasTransientRangeOverlay[];
  subscribe(listener: () => void): () => void;
}

/** @internal Validate and deep-snapshot a source contribution. */
export function snapshotCanvasTransientRangeOverlaySource(
  source: CanvasTransientRangeOverlaySource,
): CanvasTransientRangeOverlaySource {
  const id = validateCanvasContributionId(
    source.id,
    "Canvas transient range overlay source id",
  );
  if (typeof source.getSnapshot !== "function") {
    throw new TypeError(
      `Canvas transient range overlay source ${id} getSnapshot must be a function`,
    );
  }
  if (typeof source.subscribe !== "function") {
    throw new TypeError(
      `Canvas transient range overlay source ${id} subscribe must be a function`,
    );
  }
  return Object.freeze({
    id,
    getSnapshot: () => snapshotCanvasTransientRangeOverlays(source),
    subscribe(listener: () => void): () => void {
      if (typeof listener !== "function") {
        throw new TypeError(
          `Canvas transient range overlay source ${id} listener must be a function`,
        );
      }
      const cleanup = source.subscribe(listener);
      if (typeof cleanup !== "function") {
        throw new TypeError(
          `Canvas transient range overlay source ${id} subscribe must return a cleanup function`,
        );
      }
      let active = true;
      return () => {
        if (!active) {
          return;
        }
        active = false;
        cleanup();
      };
    },
  });
}

/** @internal Read and deep-snapshot one current source value. */
export function snapshotCanvasTransientRangeOverlays(
  source: CanvasTransientRangeOverlaySource,
): readonly CanvasTransientRangeOverlay[] {
  const value = source.getSnapshot();
  if (!Array.isArray(value)) {
    throw new TypeError(
      `Canvas transient range overlay source ${source.id} getSnapshot must return an array`,
    );
  }
  assertCanvasPlainDataGraph(value, {
    label: `Canvas transient range overlay source ${source.id} snapshot`,
  });
  const ids = new Set<string>();
  return Object.freeze(
    value.map((overlay, index) => {
      if (overlay === null || typeof overlay !== "object") {
        throw new TypeError(
          `Canvas transient range overlay source ${source.id} item ${index} must be an object`,
        );
      }
      assertExactKeys(
        overlay,
        OVERLAY_KEYS,
        `Canvas transient range overlay source ${source.id} item ${index}`,
      );
      const id = validateCanvasContributionId(
        overlay.id,
        `Canvas transient range overlay source ${source.id} item id`,
      );
      if (ids.has(id)) {
        throw new Error(
          `Canvas transient range overlay source ${source.id} contains duplicate item id ${id}`,
        );
      }
      ids.add(id);
      if (overlay.style === null || typeof overlay.style !== "object") {
        throw new TypeError(
          `Canvas transient range overlay ${source.id}/${id} style must be an object`,
        );
      }
      assertExactKeys(
        overlay.style,
        OVERLAY_STYLE_KEYS,
        `Canvas transient range overlay ${source.id}/${id} style`,
      );
      const label =
        overlay.label === undefined
          ? undefined
          : validateLabel(overlay.label, source.id, id);
      return Object.freeze({
        id,
        anchor: snapshotPoint(overlay.anchor, source.id, id, "anchor"),
        focus: snapshotPoint(overlay.focus, source.id, id, "focus"),
        style: Object.freeze({
          selectionColor: normalizeCanvasColorToken(
            overlay.style.selectionColor,
          ),
          caretColor: normalizeCanvasColorToken(overlay.style.caretColor),
        }),
        ...(label === undefined ? {} : { label }),
      });
    }),
  );
}

function snapshotPoint(
  point: CanvasLogicalRangePoint,
  sourceId: string,
  overlayId: string,
  edge: "anchor" | "focus",
): CanvasLogicalRangePoint {
  if (point === null || typeof point !== "object") {
    throw new TypeError(
      `Canvas transient range overlay ${sourceId}/${overlayId} ${edge} must be an object`,
    );
  }
  assertExactKeys(
    point,
    OVERLAY_POINT_KEYS,
    `Canvas transient range overlay ${sourceId}/${overlayId} ${edge}`,
  );
  if (typeof point.key !== "string" || point.key.length === 0) {
    throw new TypeError(
      `Canvas transient range overlay ${sourceId}/${overlayId} ${edge} key must not be empty`,
    );
  }
  if (!Number.isSafeInteger(point.offset) || point.offset < 0) {
    throw new TypeError(
      `Canvas transient range overlay ${sourceId}/${overlayId} ${edge} offset must be a non-negative safe integer`,
    );
  }
  if (point.type !== "text" && point.type !== "element") {
    throw new TypeError(
      `Canvas transient range overlay ${sourceId}/${overlayId} ${edge} type must be "text" or "element"`,
    );
  }
  return Object.freeze({
    key: point.key,
    offset: point.offset,
    type: point.type,
  });
}

function validateLabel(
  value: unknown,
  sourceId: string,
  overlayId: string,
): string {
  if (
    typeof value !== "string" ||
    value.length > MAX_LABEL_LENGTH ||
    CONTROL_CHARACTERS.test(value)
  ) {
    throw new TypeError(
      `Canvas transient range overlay ${sourceId}/${overlayId} label must be a safe string of at most ${MAX_LABEL_LENGTH} characters`,
    );
  }
  return value;
}

function assertExactKeys(
  value: object,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  const unknown = Object.keys(value).find((key) => !allowed.has(key));
  if (unknown !== undefined) {
    throw new TypeError(`${label} contains unknown field ${unknown}`);
  }
}
