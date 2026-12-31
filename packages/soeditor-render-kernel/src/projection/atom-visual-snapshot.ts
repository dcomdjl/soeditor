import { normalizeCanvasColorToken } from "../style/color-token.js";
import {
  throwAdapterProjectionError,
  validateOptionalNonNegativeFinite,
  validateSingleLineText,
  validateStyleKeys,
} from "./adapter-projection-boundary.js";
import {
  freezeChromeStyle,
  freezeTextStyle,
  freezeTransientTextStyle,
  snapshotPaint,
  snapshotStroke,
  validateColorString,
  validatePaint,
  validateStroke,
} from "./projection-style-snapshot.js";
import type {
  CanvasAtomGridCellVisual,
  CanvasAtomVectorVisual,
  CanvasAtomVisual,
  CanvasInteraction,
  CanvasNodeBoundaryAnchor,
  CanvasVectorPathCommand,
  CanvasVectorPrimitive,
} from "./types.js";

export interface CanvasAtomVisualSnapshotHooks {
  snapshotSelection(
    selection: CanvasNodeBoundaryAnchor | undefined,
    adapterId: string,
    sourceKey: string,
    partIndex: number,
  ): { readonly selection?: CanvasNodeBoundaryAnchor };
  snapshotInteraction(
    interaction: CanvasInteraction | undefined,
    interactionId: string | undefined,
    adapterId: string,
    sourceKey: string,
    partIndex: number,
  ): {
    readonly interaction?: CanvasInteraction;
    readonly interactionId?: string;
  };
}

export function freezeAtomVisual(
  visual: readonly CanvasAtomVisual[],
  adapterId: string,
  sourceKey: string,
  hooks: CanvasAtomVisualSnapshotHooks,
): readonly CanvasAtomVisual[] {
  if (!Array.isArray(visual) || visual.length === 0) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom visual must contain between 1 and 64 segments",
    );
  }
  return Object.freeze(
    visual.map((part, index) => {
      if (typeof part !== "object" || part === null || Array.isArray(part)) {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          `atom visual segment ${index} must be an object`,
        );
      }
      if (part.kind === "text") {
        validateStyleKeys(
          part,
          [
            "kind",
            "text",
            "fallbackText",
            "width",
            "height",
            "alignment",
            "baselineAnchor",
            "selection",
            "interaction",
            "interactionId",
            "focusId",
            "textStyle",
            "paintStyle",
            "transientStyle",
          ] as const,
          `atom visual segment ${index}`,
          adapterId,
          sourceKey,
        );
        validateSingleLineText(
          part.text,
          `atom visual segment ${index} text`,
          adapterId,
          sourceKey,
        );
        if (part.text.length === 0) {
          throwAdapterProjectionError(
            adapterId,
            sourceKey,
            "atom visual text segments must not be empty",
          );
        }
        if (part.fallbackText !== undefined) {
          validateSingleLineText(
            part.fallbackText,
            `atom visual segment ${index} fallbackText`,
            adapterId,
            sourceKey,
          );
        }
        validateOptionalNonNegativeFinite(
          part.width,
          `atom visual segment ${index} width`,
          adapterId,
          sourceKey,
        );
        validateOptionalNonNegativeFinite(
          part.height,
          `atom visual segment ${index} height`,
          adapterId,
          sourceKey,
        );
        if (
          part.alignment !== undefined &&
          part.alignment !== "start" &&
          part.alignment !== "center" &&
          part.alignment !== "end"
        ) {
          throwAdapterProjectionError(
            adapterId,
            sourceKey,
            "atom visual text alignment must be start, center, or end",
          );
        }
        if (part.baselineAnchor !== undefined && part.baselineAnchor !== true) {
          throwAdapterProjectionError(
            adapterId,
            sourceKey,
            "atom visual text baselineAnchor must be true when present",
          );
        }
        return Object.freeze({
          kind: "text",
          text: part.text,
          ...(part.fallbackText === undefined
            ? {}
            : { fallbackText: part.fallbackText }),
          ...(part.width === undefined ? {} : { width: part.width }),
          ...(part.height === undefined ? {} : { height: part.height }),
          ...(part.alignment === undefined
            ? {}
            : { alignment: part.alignment }),
          ...(part.baselineAnchor === undefined
            ? {}
            : { baselineAnchor: part.baselineAnchor }),
          ...hooks.snapshotSelection(
            part.selection,
            adapterId,
            sourceKey,
            index,
          ),
          ...snapshotFocusId(part.focusId, adapterId, sourceKey),
          ...hooks.snapshotInteraction(
            part.interaction,
            part.interactionId,
            adapterId,
            sourceKey,
            index,
          ),
          ...(part.textStyle === undefined
            ? {}
            : {
                textStyle: freezeTextStyle(
                  part.textStyle,
                  adapterId,
                  sourceKey,
                ),
              }),
          ...(part.paintStyle === undefined
            ? {}
            : {
                paintStyle: freezeChromeStyle(
                  part.paintStyle,
                  adapterId,
                  sourceKey,
                ),
              }),
          ...(part.transientStyle === undefined
            ? {}
            : {
                transientStyle: freezeTransientTextStyle(
                  part.transientStyle,
                  adapterId,
                  sourceKey,
                ),
              }),
        });
      }
      if (part.kind === "vector") {
        return freezeAtomVectorVisual(part, index, adapterId, sourceKey, hooks);
      }
      if (part.kind === "grid") {
        if ("width" in part || "height" in part) {
          throwAdapterProjectionError(
            adapterId,
            sourceKey,
            "atom visual grid dimensions must be derived from tracks and cell content",
          );
        }
        validateStyleKeys(
          part,
          [
            "kind",
            "fallbackText",
            "columnWidths",
            "rowHeights",
            "cells",
            "selection",
            "interaction",
            "interactionId",
            "focusId",
            "cellPadding",
            "lineHeight",
            "borderColor",
            "textStyle",
            "paintStyle",
            "transientStyle",
          ] as const,
          `atom visual segment ${index}`,
          adapterId,
          sourceKey,
        );
        validateSingleLineText(
          part.fallbackText,
          `atom visual segment ${index} fallbackText`,
          adapterId,
          sourceKey,
        );
        if (part.fallbackText.trim().length === 0) {
          throwAdapterProjectionError(
            adapterId,
            sourceKey,
            "atom visual grid fallbackText must be a bounded non-empty string",
          );
        }
        if (
          !Array.isArray(part.columnWidths) ||
          part.columnWidths.length === 0 ||
          !part.columnWidths.every(
            (width: number) => Number.isFinite(width) && width > 0,
          )
        ) {
          throwAdapterProjectionError(
            adapterId,
            sourceKey,
            "atom visual grid must contain one or more positive finite column widths",
          );
        }
        if (
          !Array.isArray(part.rowHeights) ||
          part.rowHeights.length === 0 ||
          !part.rowHeights.every(
            (height: number) => Number.isFinite(height) && height >= 0,
          )
        ) {
          throwAdapterProjectionError(
            adapterId,
            sourceKey,
            "atom visual grid must contain one or more non-negative finite row heights",
          );
        }
        validateOptionalNonNegativeFinite(
          part.cellPadding,
          `atom visual segment ${index} cellPadding`,
          adapterId,
          sourceKey,
        );
        if (
          part.lineHeight !== undefined &&
          (!Number.isFinite(part.lineHeight) || part.lineHeight <= 0)
        ) {
          throwAdapterProjectionError(
            adapterId,
            sourceKey,
            "atom visual grid lineHeight must be a positive finite number",
          );
        }
        if (part.borderColor !== undefined) {
          validateSingleLineText(
            part.borderColor,
            `atom visual segment ${index} borderColor`,
            adapterId,
            sourceKey,
          );
          if (part.borderColor.trim().length === 0) {
            throwAdapterProjectionError(
              adapterId,
              sourceKey,
              "atom visual grid borderColor must not be empty",
            );
          }
          validateColorString(
            part.borderColor,
            `atom visual segment ${index} borderColor`,
            adapterId,
            sourceKey,
          );
        }
        if (!Array.isArray(part.cells) || part.cells.length === 0) {
          throwAdapterProjectionError(
            adapterId,
            sourceKey,
            "atom visual grid must contain at least one cell",
          );
        }
        const occupiedSlots = new Set<number>();
        const cells = part.cells.map(
          (cell: CanvasAtomGridCellVisual, cellIndex: number) => {
            if (
              typeof cell !== "object" ||
              cell === null ||
              Array.isArray(cell)
            ) {
              throwAdapterProjectionError(
                adapterId,
                sourceKey,
                `atom visual grid cell ${cellIndex} must be an object`,
              );
            }
            validateStyleKeys(
              cell,
              [
                "row",
                "column",
                "rowSpan",
                "columnSpan",
                "text",
                "verticalAlign",
                "textStyle",
                "paintStyle",
                "collapsedBorderColor",
              ] as const,
              `atom visual grid cell ${cellIndex}`,
              adapterId,
              sourceKey,
            );
            const rowSpan = cell.rowSpan ?? 1;
            const columnSpan = cell.columnSpan ?? 1;
            if (
              !Number.isSafeInteger(cell.row) ||
              cell.row < 0 ||
              !Number.isSafeInteger(cell.column) ||
              cell.column < 0 ||
              !Number.isSafeInteger(rowSpan) ||
              rowSpan <= 0 ||
              !Number.isSafeInteger(columnSpan) ||
              columnSpan <= 0 ||
              cell.row + rowSpan > part.rowHeights.length ||
              cell.column + columnSpan > part.columnWidths.length
            ) {
              throwAdapterProjectionError(
                adapterId,
                sourceKey,
                `atom visual grid cell ${cellIndex} coordinates and spans must be positive in-bounds integers`,
              );
            }
            if (typeof cell.text !== "string") {
              throwAdapterProjectionError(
                adapterId,
                sourceKey,
                `atom visual grid cell ${cellIndex} text must be a string`,
              );
            }
            if (
              cell.verticalAlign !== undefined &&
              cell.verticalAlign !== "start" &&
              cell.verticalAlign !== "center" &&
              cell.verticalAlign !== "end"
            ) {
              throwAdapterProjectionError(
                adapterId,
                sourceKey,
                "atom visual grid cell verticalAlign must be start, center, or end",
              );
            }
            if (cell.collapsedBorderColor !== undefined) {
              validateColorString(
                cell.collapsedBorderColor,
                `atom visual grid cell ${cellIndex} collapsedBorderColor`,
                adapterId,
                sourceKey,
              );
            }
            for (let row = cell.row; row < cell.row + rowSpan; row += 1) {
              for (
                let column = cell.column;
                column < cell.column + columnSpan;
                column += 1
              ) {
                const slot = row * part.columnWidths.length + column;
                if (occupiedSlots.has(slot)) {
                  throwAdapterProjectionError(
                    adapterId,
                    sourceKey,
                    `atom visual grid cells must not overlap at row ${row}, column ${column}`,
                  );
                }
                occupiedSlots.add(slot);
              }
            }
            return Object.freeze({
              row: cell.row,
              column: cell.column,
              ...(cell.rowSpan === undefined ? {} : { rowSpan: cell.rowSpan }),
              ...(cell.columnSpan === undefined
                ? {}
                : { columnSpan: cell.columnSpan }),
              text: cell.text,
              ...(cell.verticalAlign === undefined
                ? {}
                : { verticalAlign: cell.verticalAlign }),
              ...(cell.textStyle === undefined
                ? {}
                : {
                    textStyle: freezeTextStyle(
                      cell.textStyle,
                      adapterId,
                      sourceKey,
                    ),
                  }),
              ...(cell.paintStyle === undefined
                ? {}
                : {
                    paintStyle: freezeChromeStyle(
                      cell.paintStyle,
                      adapterId,
                      sourceKey,
                    ),
                  }),
              ...(cell.collapsedBorderColor === undefined
                ? {}
                : {
                    collapsedBorderColor: normalizeCanvasColorToken(
                      cell.collapsedBorderColor,
                    ),
                  }),
            });
          },
        );
        return Object.freeze({
          kind: "grid",
          fallbackText: part.fallbackText,
          ...hooks.snapshotSelection(
            part.selection,
            adapterId,
            sourceKey,
            index,
          ),
          ...snapshotFocusId(part.focusId, adapterId, sourceKey),
          ...hooks.snapshotInteraction(
            part.interaction,
            part.interactionId,
            adapterId,
            sourceKey,
            index,
          ),
          columnWidths: Object.freeze([...part.columnWidths]),
          rowHeights: Object.freeze([...part.rowHeights]),
          cells: Object.freeze(cells),
          ...(part.cellPadding === undefined
            ? {}
            : { cellPadding: part.cellPadding }),
          ...(part.lineHeight === undefined
            ? {}
            : { lineHeight: part.lineHeight }),
          ...(part.borderColor === undefined
            ? {}
            : {
                borderColor: normalizeCanvasColorToken(part.borderColor),
              }),
          ...(part.textStyle === undefined
            ? {}
            : {
                textStyle: freezeTextStyle(
                  part.textStyle,
                  adapterId,
                  sourceKey,
                ),
              }),
          ...(part.paintStyle === undefined
            ? {}
            : {
                paintStyle: freezeChromeStyle(
                  part.paintStyle,
                  adapterId,
                  sourceKey,
                ),
              }),
          ...(part.transientStyle === undefined
            ? {}
            : {
                transientStyle: freezeTransientTextStyle(
                  part.transientStyle,
                  adapterId,
                  sourceKey,
                ),
              }),
        });
      }
      if (part.kind !== "image") {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          `atom visual segment ${index} kind must be text, image, vector, or grid`,
        );
      }
      validateStyleKeys(
        part,
        [
          "kind",
          "src",
          "alt",
          "width",
          "height",
          "fit",
          "selection",
          "interaction",
          "interactionId",
          "focusId",
          "textStyle",
          "paintStyle",
          "transientStyle",
        ] as const,
        `atom visual segment ${index}`,
        adapterId,
        sourceKey,
      );
      validateSingleLineText(
        part.src,
        `atom visual segment ${index} src`,
        adapterId,
        sourceKey,
      );
      validateSingleLineText(
        part.alt,
        `atom visual segment ${index} alt`,
        adapterId,
        sourceKey,
      );
      if (part.src.trim().length === 0) {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          "atom visual image src must be non-empty and src/alt must be bounded strings",
        );
      }
      if (
        !Number.isFinite(part.width) ||
        part.width <= 0 ||
        !Number.isFinite(part.height) ||
        part.height <= 0
      ) {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          "atom visual image width and height must be positive finite numbers",
        );
      }
      if (
        part.fit !== undefined &&
        part.fit !== "fill" &&
        part.fit !== "contain" &&
        part.fit !== "cover"
      ) {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          "atom visual image fit must be fill, contain, or cover",
        );
      }
      return Object.freeze({
        kind: "image",
        src: part.src,
        alt: part.alt,
        width: part.width,
        height: part.height,
        ...(part.fit === undefined ? {} : { fit: part.fit }),
        ...hooks.snapshotSelection(part.selection, adapterId, sourceKey, index),
        ...snapshotFocusId(part.focusId, adapterId, sourceKey),
        ...hooks.snapshotInteraction(
          part.interaction,
          part.interactionId,
          adapterId,
          sourceKey,
          index,
        ),
        ...(part.textStyle === undefined
          ? {}
          : {
              textStyle: freezeTextStyle(part.textStyle, adapterId, sourceKey),
            }),
        ...(part.paintStyle === undefined
          ? {}
          : {
              paintStyle: freezeChromeStyle(
                part.paintStyle,
                adapterId,
                sourceKey,
              ),
            }),
        ...(part.transientStyle === undefined
          ? {}
          : {
              transientStyle: freezeTransientTextStyle(
                part.transientStyle,
                adapterId,
                sourceKey,
              ),
            }),
      });
    }),
  );
}

export function freezeAtomVectorVisual(
  part: CanvasAtomVectorVisual,
  partIndex: number,
  adapterId: string,
  sourceKey: string,
  hooks: CanvasAtomVisualSnapshotHooks,
): CanvasAtomVectorVisual {
  validateStyleKeys(
    part,
    [
      "kind",
      "fallbackText",
      "width",
      "height",
      "primitives",
      "selection",
      "interaction",
      "interactionId",
      "focusId",
      "paintStyle",
      "transientStyle",
    ] as const,
    `atom visual segment ${partIndex}`,
    adapterId,
    sourceKey,
  );
  validateSingleLineText(
    part.fallbackText,
    `atom visual segment ${partIndex} fallbackText`,
    adapterId,
    sourceKey,
  );
  if (part.fallbackText.trim().length === 0) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom vector fallbackText must be a bounded non-empty string",
    );
  }
  if (
    !Number.isFinite(part.width) ||
    part.width <= 0 ||
    !Number.isFinite(part.height) ||
    part.height <= 0
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom vector width and height must be positive finite numbers",
    );
  }
  if (!Array.isArray(part.primitives)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom vector must contain at most 64 primitives",
    );
  }
  const primitives = Object.freeze(
    part.primitives.map((primitive, primitiveIndex) =>
      freezeVectorPrimitive(
        primitive,
        partIndex,
        primitiveIndex,
        adapterId,
        sourceKey,
      ),
    ),
  );
  return Object.freeze({
    kind: "vector",
    fallbackText: part.fallbackText,
    width: part.width,
    height: part.height,
    ...hooks.snapshotSelection(part.selection, adapterId, sourceKey, partIndex),
    ...snapshotFocusId(part.focusId, adapterId, sourceKey),
    ...hooks.snapshotInteraction(
      part.interaction,
      part.interactionId,
      adapterId,
      sourceKey,
      partIndex,
    ),
    primitives,
    ...(part.paintStyle === undefined
      ? {}
      : {
          paintStyle: freezeChromeStyle(part.paintStyle, adapterId, sourceKey),
        }),
    ...(part.transientStyle === undefined
      ? {}
      : {
          transientStyle: freezeTransientTextStyle(
            part.transientStyle,
            adapterId,
            sourceKey,
          ),
        }),
  });
}

function freezeVectorPrimitive(
  primitive: CanvasVectorPrimitive,
  partIndex: number,
  primitiveIndex: number,
  adapterId: string,
  sourceKey: string,
): CanvasVectorPrimitive {
  const label = `atom vector segment ${partIndex} primitive ${primitiveIndex}`;
  if (
    typeof primitive !== "object" ||
    primitive === null ||
    Array.isArray(primitive)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be an object`,
    );
  }
  validateVectorPrimitivePaint(primitive, label, adapterId, sourceKey);
  if (primitive.kind === "ellipse") {
    validateStyleKeys(
      primitive,
      [
        "kind",
        "x",
        "y",
        "width",
        "height",
        "fill",
        "stroke",
        "opacity",
      ] as const,
      label,
      adapterId,
      sourceKey,
    );
    validateNormalizedVectorCoordinate(
      primitive.x,
      `${label} x`,
      adapterId,
      sourceKey,
    );
    validateNormalizedVectorCoordinate(
      primitive.y,
      `${label} y`,
      adapterId,
      sourceKey,
    );
    if (
      !Number.isFinite(primitive.width) ||
      primitive.width <= 0 ||
      !Number.isFinite(primitive.height) ||
      primitive.height <= 0 ||
      primitive.x + primitive.width > 1 ||
      primitive.y + primitive.height > 1
    ) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        `${label} ellipse bounds must be positive and contained in [0, 1]`,
      );
    }
    return Object.freeze({
      kind: "ellipse",
      x: primitive.x,
      y: primitive.y,
      width: primitive.width,
      height: primitive.height,
      ...(primitive.fill === undefined
        ? {}
        : { fill: snapshotPaint(primitive.fill) }),
      ...(primitive.stroke === undefined
        ? {}
        : { stroke: snapshotStroke(primitive.stroke) }),
      ...(primitive.opacity === undefined
        ? {}
        : { opacity: primitive.opacity }),
    });
  }
  if (primitive.kind !== "path") {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} kind must be path or ellipse`,
    );
  }
  if (
    !Array.isArray(primitive.commands) ||
    primitive.commands.length < 2 ||
    primitive.commands[0]?.kind !== "move-to"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} path requires 2-256 commands beginning with move-to`,
    );
  }
  validateStyleKeys(
    primitive,
    ["kind", "commands", "fill", "stroke", "opacity"] as const,
    label,
    adapterId,
    sourceKey,
  );
  const commands = Object.freeze(
    primitive.commands.map((command, commandIndex) =>
      freezeVectorPathCommand(
        command,
        `${label} command ${commandIndex}`,
        adapterId,
        sourceKey,
      ),
    ),
  );
  return Object.freeze({
    kind: "path",
    commands,
    ...(primitive.fill === undefined
      ? {}
      : { fill: snapshotPaint(primitive.fill) }),
    ...(primitive.stroke === undefined
      ? {}
      : { stroke: snapshotStroke(primitive.stroke) }),
    ...(primitive.opacity === undefined ? {} : { opacity: primitive.opacity }),
  });
}

function validateVectorPrimitivePaint(
  primitive: CanvasVectorPrimitive,
  label: string,
  adapterId: string,
  sourceKey: string,
): void {
  if (primitive.fill === undefined && primitive.stroke === undefined) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} requires fill or stroke`,
    );
  }
  validatePaint(primitive.fill, `${label} fill`, adapterId, sourceKey);
  validateStroke(primitive.stroke, `${label} stroke`, adapterId, sourceKey);
  if (
    primitive.opacity !== undefined &&
    (!Number.isFinite(primitive.opacity) ||
      primitive.opacity < 0 ||
      primitive.opacity > 1)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} opacity must be inside [0, 1]`,
    );
  }
}

function freezeVectorPathCommand(
  command: CanvasVectorPathCommand,
  label: string,
  adapterId: string,
  sourceKey: string,
): CanvasVectorPathCommand {
  if (
    typeof command !== "object" ||
    command === null ||
    Array.isArray(command)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be an object`,
    );
  }
  if (command.kind === "close") {
    validateStyleKeys(command, ["kind"], label, adapterId, sourceKey);
    return Object.freeze({ kind: "close" });
  }
  if (command.kind === "move-to" || command.kind === "line-to") {
    validateStyleKeys(command, ["kind", "x", "y"], label, adapterId, sourceKey);
    validateNormalizedVectorCoordinate(
      command.x,
      `${label} x`,
      adapterId,
      sourceKey,
    );
    validateNormalizedVectorCoordinate(
      command.y,
      `${label} y`,
      adapterId,
      sourceKey,
    );
    return Object.freeze({ kind: command.kind, x: command.x, y: command.y });
  }
  if (command.kind === "quadratic-curve-to") {
    validateStyleKeys(
      command,
      ["kind", "controlX", "controlY", "x", "y"],
      label,
      adapterId,
      sourceKey,
    );
    for (const [name, value] of [
      ["controlX", command.controlX],
      ["controlY", command.controlY],
      ["x", command.x],
      ["y", command.y],
    ] as const) {
      validateNormalizedVectorCoordinate(
        value,
        `${label} ${name}`,
        adapterId,
        sourceKey,
      );
    }
    return Object.freeze({
      kind: "quadratic-curve-to",
      controlX: command.controlX,
      controlY: command.controlY,
      x: command.x,
      y: command.y,
    });
  }
  if (command.kind === "cubic-curve-to") {
    validateStyleKeys(
      command,
      ["kind", "control1X", "control1Y", "control2X", "control2Y", "x", "y"],
      label,
      adapterId,
      sourceKey,
    );
    for (const [name, value] of [
      ["control1X", command.control1X],
      ["control1Y", command.control1Y],
      ["control2X", command.control2X],
      ["control2Y", command.control2Y],
      ["x", command.x],
      ["y", command.y],
    ] as const) {
      validateNormalizedVectorCoordinate(
        value,
        `${label} ${name}`,
        adapterId,
        sourceKey,
      );
    }
    return Object.freeze({
      kind: "cubic-curve-to",
      control1X: command.control1X,
      control1Y: command.control1Y,
      control2X: command.control2X,
      control2Y: command.control2Y,
      x: command.x,
      y: command.y,
    });
  }
  throwAdapterProjectionError(
    adapterId,
    sourceKey,
    `${label} has an unsupported command kind`,
  );
}

function validateNormalizedVectorCoordinate(
  value: number,
  label: string,
  adapterId: string,
  sourceKey: string,
): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be finite and inside [0, 1]`,
    );
  }
}

function snapshotFocusId(
  focusId: string | undefined,
  adapterId: string,
  sourceKey: string,
): Readonly<{ focusId?: string }> {
  if (focusId === undefined) return {};
  if (
    typeof focusId !== "string" ||
    focusId.length === 0 ||
    /[\r\n]/u.test(focusId)
  )
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom focusId must be a non-empty single-line string up to 128 characters",
    );
  return { focusId };
}
