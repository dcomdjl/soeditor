import { normalizeCanvasColorToken } from "../style/color-token.js";
import {
  throwAdapterProjectionError,
  validateCanvasCommandToken,
  validateOptionalNonNegativeFinite,
  validateSingleLineText,
  validateStyleKeys,
} from "./adapter-projection-boundary.js";
import {
  freezeAtomVisual,
  type CanvasAtomVisualSnapshotHooks,
} from "./atom-visual-snapshot.js";
import { snapshotInteractionPayload } from "./interaction-payload-snapshot.js";
import {
  freezeChromeStyle,
  freezeInlineFormattingContext,
  freezeTextStyle,
  freezeTransientTextStyle,
  validateColorString,
  validateProjectionVisibility,
} from "./projection-style-snapshot.js";
import type { CanvasAtom } from "./types.js";

export interface CanvasAtomProjectionSnapshotHooks {
  readonly visual: CanvasAtomVisualSnapshotHooks;
  snapshotDecorations?(
    decorations: NonNullable<CanvasAtom["decorations"]>,
    adapterId: string,
    sourceKey: string,
  ): NonNullable<CanvasAtom["decorations"]>;
  snapshotInteraction(
    interaction: NonNullable<CanvasAtom["interaction"]>,
    adapterId: string,
    sourceKey: string,
  ): NonNullable<CanvasAtom["interaction"]>;
}

const DEFAULT_ATOM_RESIZE_HANDLE_SIZE = 10;

/** Snapshot one complete atom after preflight has validated its top-level schema. */
export function snapshotCanvasAtom(
  atom: CanvasAtom,
  adapterId: string,
  hooks: CanvasAtomProjectionSnapshotHooks,
): CanvasAtom {
  validateAtom(atom, adapterId);
  if (
    atom.decorations !== undefined &&
    hooks.snapshotDecorations === undefined
  ) {
    throwAdapterProjectionError(
      adapterId,
      atom.key,
      "atom decorations require source snapshot support",
    );
  }
  return Object.freeze({
    kind: "atom",
    key: atom.key,
    ...(atom.visibility === undefined ? {} : { visibility: atom.visibility }),
    ...(atom.decorations === undefined
      ? {}
      : {
          decorations: hooks.snapshotDecorations!(
            atom.decorations,
            adapterId,
            atom.key,
          ),
        }),
    ...(atom.formattingContext === undefined
      ? {}
      : {
          formattingContext: freezeInlineFormattingContext(
            atom.formattingContext,
            adapterId,
            atom.key,
          ),
        }),
    ...(atom.text === undefined ? {} : { text: atom.text }),
    ...(atom.transientScope === undefined
      ? {}
      : { transientScope: atom.transientScope }),
    ...(atom.width === undefined ? {} : { width: atom.width }),
    ...(atom.relativeSize === undefined
      ? {}
      : { relativeSize: freezeRelativeSize(atom, adapterId) }),
    ...(atom.height === undefined ? {} : { height: atom.height }),
    ...(atom.textStyle === undefined
      ? {}
      : { textStyle: freezeTextStyle(atom.textStyle, adapterId, atom.key) }),
    ...(atom.paintStyle === undefined
      ? {}
      : {
          paintStyle: freezeChromeStyle(atom.paintStyle, adapterId, atom.key),
        }),
    ...(atom.transientStyle === undefined
      ? {}
      : {
          transientStyle: freezeTransientTextStyle(
            atom.transientStyle,
            adapterId,
            atom.key,
          ),
        }),
    ...(atom.flowStyle === undefined
      ? {}
      : {
          flowStyle: freezeAtomFlowStyle(atom.flowStyle, adapterId, atom.key),
        }),
    ...(atom.visual === undefined
      ? {}
      : {
          visual: freezeAtomVisual(
            atom.visual,
            adapterId,
            atom.key,
            hooks.visual,
          ),
        }),
    ...(atom.ownerSelection === undefined
      ? {}
      : { ownerSelection: atom.ownerSelection }),
    ...(atom.interaction === undefined
      ? {}
      : {
          interaction: hooks.snapshotInteraction(
            atom.interaction,
            adapterId,
            atom.key,
          ),
        }),
    ...(atom.resize === undefined
      ? {}
      : { resize: freezeAtomResize(atom.resize, adapterId, atom.key) }),
    ...(atom.interactionStyle === undefined
      ? {}
      : {
          interactionStyle: freezeAtomInteractionStyle(
            atom.interactionStyle,
            adapterId,
            atom.key,
          ),
        }),
    ...(atom.domOverlay === undefined
      ? {}
      : {
          domOverlay: freezeAtomDomOverlay(
            atom.domOverlay,
            adapterId,
            atom.key,
          ),
        }),
  });
}

function validateAtom(atom: CanvasAtom, adapterId: string): void {
  if (atom.transientScope !== undefined && atom.transientScope !== "owner") {
    throwAdapterProjectionError(
      adapterId,
      atom.key,
      "atom transientScope must be owner when present",
    );
  }
  validateProjectionVisibility(atom.visibility, "atom", adapterId, atom.key);
  if (atom.ownerSelection !== undefined && atom.ownerSelection !== "whole") {
    throwAdapterProjectionError(
      adapterId,
      atom.key,
      "atom ownerSelection must be whole when present",
    );
  }
  if (atom.text !== undefined) {
    validateSingleLineText(atom.text, "atom text", adapterId, atom.key);
    if (atom.text.length === 0) {
      throwAdapterProjectionError(
        adapterId,
        atom.key,
        "atom text must be non-empty when explicitly provided; omit it to use the object-replacement token",
      );
    }
  }
  if (
    atom.visual !== undefined &&
    (atom.text !== undefined || atom.width !== undefined)
  ) {
    throwAdapterProjectionError(
      adapterId,
      atom.key,
      "atom visual owns its fallback and inline geometry; text and width must be omitted",
    );
  }
  validateOptionalNonNegativeFinite(
    atom.width,
    "atom width",
    adapterId,
    atom.key,
  );
  validateOptionalNonNegativeFinite(
    atom.height,
    "atom height",
    adapterId,
    atom.key,
  );
  const baselineAnchorCount = Array.isArray(atom.visual)
    ? atom.visual.reduce(
        (count, part) =>
          typeof part === "object" &&
          part !== null &&
          !Array.isArray(part) &&
          part.kind === "text" &&
          part.baselineAnchor === true
            ? count + 1
            : count,
        0,
      )
    : 0;
  if (atom.flowStyle?.verticalAlignment === "text-baseline") {
    if (atom.visual === undefined || baselineAnchorCount !== 1) {
      throwAdapterProjectionError(
        adapterId,
        atom.key,
        "a text-baseline atom requires exactly one text visual with baselineAnchor true",
      );
    }
  } else if (baselineAnchorCount > 0) {
    throwAdapterProjectionError(
      adapterId,
      atom.key,
      "baselineAnchor is only valid when flowStyle.verticalAlignment is text-baseline",
    );
  }
  if (atom.domOverlay !== undefined) {
    if (atom.visual !== undefined) {
      throwAdapterProjectionError(
        adapterId,
        atom.key,
        "atom domOverlay and visual are mutually exclusive",
      );
    }
    if (
      atom.width === undefined ||
      !Number.isFinite(atom.width) ||
      atom.width <= 0 ||
      atom.height === undefined ||
      !Number.isFinite(atom.height) ||
      atom.height <= 0
    ) {
      throwAdapterProjectionError(
        adapterId,
        atom.key,
        "atom domOverlay requires positive finite width and height",
      );
    }
    if (atom.interaction !== undefined) {
      throwAdapterProjectionError(
        adapterId,
        atom.key,
        "atom domOverlay owns its DOM event path and cannot also declare a Canvas interaction",
      );
    }
  }
}

function freezeAtomDomOverlay(
  overlay: NonNullable<CanvasAtom["domOverlay"]>,
  adapterId: string,
  sourceKey: string,
): NonNullable<CanvasAtom["domOverlay"]> {
  if (
    typeof overlay !== "object" ||
    overlay === null ||
    Array.isArray(overlay)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom domOverlay must be an object",
    );
  }
  validateStyleKeys(
    overlay,
    ["rendererId", "state", "eventMode"] as const,
    "atom DOM overlay",
    adapterId,
    sourceKey,
  );
  if (
    typeof overlay.rendererId !== "string" ||
    overlay.rendererId.trim().length === 0 ||
    /[\r\n]/u.test(overlay.rendererId)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom domOverlay.rendererId must be a non-empty single-line string no longer than 256 UTF-16 units",
    );
  }
  if (
    overlay.eventMode !== undefined &&
    overlay.eventMode !== "isolated" &&
    overlay.eventMode !== "pass-through"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom domOverlay.eventMode must be isolated or pass-through",
    );
  }
  return Object.freeze({
    rendererId: overlay.rendererId,
    state: snapshotInteractionPayload(
      overlay.state,
      adapterId,
      sourceKey,
      "domOverlay.state",
    ),
    eventMode: overlay.eventMode ?? "isolated",
  });
}

function freezeAtomFlowStyle(
  style: NonNullable<CanvasAtom["flowStyle"]>,
  adapterId: string,
  sourceKey: string,
): NonNullable<CanvasAtom["flowStyle"]> {
  if (typeof style !== "object" || style === null || Array.isArray(style)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom flowStyle must be an object",
    );
  }
  validateStyleKeys(
    style,
    ["textWrap", "alignment", "verticalAlignment"] as const,
    "atom flow style",
    adapterId,
    sourceKey,
  );
  if (style.textWrap !== "inline" && style.textWrap !== "break-text") {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom flowStyle.textWrap must be inline or break-text",
    );
  }
  if (
    style.alignment !== undefined &&
    style.alignment !== "start" &&
    style.alignment !== "center" &&
    style.alignment !== "end"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom flowStyle.alignment must be start, center, or end",
    );
  }
  if (
    style.verticalAlignment !== undefined &&
    style.verticalAlignment !== "middle" &&
    style.verticalAlignment !== "text-baseline"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom flowStyle.verticalAlignment must be middle or text-baseline",
    );
  }
  return Object.freeze({
    textWrap: style.textWrap,
    ...(style.alignment === undefined ? {} : { alignment: style.alignment }),
    ...(style.verticalAlignment === undefined
      ? {}
      : { verticalAlignment: style.verticalAlignment }),
  });
}

function freezeAtomResize(
  resize: NonNullable<CanvasAtom["resize"]>,
  adapterId: string,
  sourceKey: string,
): NonNullable<CanvasAtom["resize"]> {
  if (typeof resize !== "object" || resize === null || Array.isArray(resize)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom resize must be an object",
    );
  }
  validateStyleKeys(
    resize,
    [
      "command",
      "guard",
      "anchor",
      "activation",
      "minimumWidth",
      "minimumHeight",
      "maximumWidth",
      "maximumHeight",
      "preserveAspectRatio",
      "handleSize",
      "handles",
      "handleInset",
    ] as const,
    "atom resize",
    adapterId,
    sourceKey,
  );
  validateCanvasCommandToken(
    resize.command,
    "atom resize command",
    adapterId,
    sourceKey,
  );
  for (const [label, value] of [
    ["minimumWidth", resize.minimumWidth],
    ["minimumHeight", resize.minimumHeight],
  ] as const) {
    if (!Number.isFinite(value) || value <= 0) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        `atom resize ${label} must be a positive finite number`,
      );
    }
  }
  for (const [label, value, minimum] of [
    ["maximumWidth", resize.maximumWidth, resize.minimumWidth],
    ["maximumHeight", resize.maximumHeight, resize.minimumHeight],
  ] as const) {
    if (value !== undefined && (!Number.isFinite(value) || value < minimum)) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        `atom resize ${label} must be finite and not smaller than its minimum`,
      );
    }
  }
  if (
    resize.preserveAspectRatio !== undefined &&
    typeof resize.preserveAspectRatio !== "boolean"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom resize preserveAspectRatio must be boolean",
    );
  }
  if (
    resize.activation !== undefined &&
    resize.activation !== "hover" &&
    resize.activation !== "selection"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom resize activation must be hover or selection",
    );
  }
  if (
    resize.anchor !== undefined &&
    !["start", "center", "end"].includes(resize.anchor)
  )
    throwAdapterProjectionError(adapterId, sourceKey, "invalid resize anchor");
  const handleSize = resize.handleSize ?? DEFAULT_ATOM_RESIZE_HANDLE_SIZE;
  if (!Number.isFinite(handleSize) || handleSize <= 0) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom resize handleSize must be a positive finite number",
    );
  }
  if (resize.handles !== undefined) {
    if (!Array.isArray(resize.handles))
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        "atom resize handles must be an array",
      );
  }
  if (
    resize.handles !== undefined &&
    (resize.handles.length === 0 ||
      resize.handles.some(
        (handle) =>
          !["n", "ne", "e", "se", "s", "sw", "w", "nw"].includes(handle),
      ) ||
      new Set(resize.handles).size !== resize.handles.length)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom resize handles must be unique physical directions",
    );
  }
  if (
    resize.handleInset !== undefined &&
    (!Number.isFinite(resize.handleInset) ||
      resize.handleInset < 0 ||
      resize.handleInset > handleSize / 2)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom resize handleInset must be between zero and half the handle size",
    );
  }
  return Object.freeze({
    command: resize.command,
    ...(resize.anchor === undefined ? {} : { anchor: resize.anchor }),
    ...(resize.guard === undefined
      ? {}
      : { guard: validateResizeGuard(resize.guard, adapterId, sourceKey) }),
    ...(resize.handles === undefined
      ? {}
      : { handles: Object.freeze([...resize.handles]) }),
    ...(resize.handleInset === undefined
      ? {}
      : { handleInset: resize.handleInset }),
    ...(resize.activation === undefined
      ? {}
      : { activation: resize.activation }),
    minimumWidth: resize.minimumWidth,
    minimumHeight: resize.minimumHeight,
    ...(resize.maximumWidth === undefined
      ? {}
      : { maximumWidth: resize.maximumWidth }),
    ...(resize.maximumHeight === undefined
      ? {}
      : { maximumHeight: resize.maximumHeight }),
    preserveAspectRatio: resize.preserveAspectRatio ?? false,
    handleSize,
  });
}

function freezeAtomInteractionStyle(
  style: NonNullable<CanvasAtom["interactionStyle"]>,
  adapterId: string,
  sourceKey: string,
): NonNullable<CanvasAtom["interactionStyle"]> {
  if (typeof style !== "object" || style === null || Array.isArray(style)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom interactionStyle must be an object",
    );
  }
  validateStyleKeys(
    style,
    ["resizeOutlineColor", "resizeHandleColor"] as const,
    "atom interaction style",
    adapterId,
    sourceKey,
  );
  const normalized: {
    resizeOutlineColor?: string;
    resizeHandleColor?: string;
  } = {};
  for (const key of ["resizeOutlineColor", "resizeHandleColor"] as const) {
    const value = style[key];
    if (value === undefined) {
      continue;
    }
    validateColorString(
      value,
      `atom interactionStyle.${key}`,
      adapterId,
      sourceKey,
    );
    normalized[key] = normalizeCanvasColorToken(value);
  }
  return Object.freeze(normalized);
}

function freezeRelativeSize(
  atom: CanvasAtom,
  adapterId: string,
): NonNullable<CanvasAtom["relativeSize"]> {
  const size = atom.relativeSize!;
  validateStyleKeys(
    size,
    ["widthFraction", "aspectRatio", "maximumWidthFraction"],
    "relative atom size",
    adapterId,
    atom.key,
  );
  if (
    !Number.isFinite(size.widthFraction) ||
    size.widthFraction <= 0 ||
    size.widthFraction > 1 ||
    !Number.isFinite(size.aspectRatio) ||
    size.aspectRatio <= 0 ||
    atom.visual?.length !== 1 ||
    (atom.visual[0]!.kind !== "image" && atom.visual[0]!.kind !== "vector")
  )
    throwAdapterProjectionError(
      adapterId,
      atom.key,
      "relativeSize requires a positive ratio, width fraction in (0,1], and one non-text visual",
    );
  if (
    size.maximumWidthFraction !== undefined &&
    (!Number.isFinite(size.maximumWidthFraction) ||
      size.maximumWidthFraction < size.widthFraction)
  )
    throwAdapterProjectionError(
      adapterId,
      atom.key,
      "relative maximum width must not be smaller than its width fraction",
    );
  return Object.freeze({ ...size });
}

function validateResizeGuard(
  value: unknown,
  adapterId: string,
  sourceKey: string,
): string {
  if (typeof value !== "string" || value.length === 0)
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "resize guard must be a bounded nonempty string",
    );
  return value as string;
}
