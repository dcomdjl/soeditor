import { normalizeCanvasColorToken } from "../style/color-token.js";
import {
  throwAdapterProjectionError,
  validateCanvasCommandToken,
  validateOptionalNonNegativeFinite,
  validateSingleLineText,
  validateStyleKeys,
} from "./adapter-projection-boundary.js";
import {
  freezeBlockGridCellChromeStyle,
  freezeGlyphStyle,
  validateColorString,
} from "./projection-style-snapshot.js";
import type {
  CanvasBlockContainerChild,
  CanvasBlockGrid,
  CanvasBlockGridCell,
  CanvasBlockGridColumnSizing,
  CanvasBlockGridControlsConfig,
  CanvasBlockGridControlsStyle,
  CanvasBlockGridResizeAxisConfig,
  CanvasProjectionNode,
} from "./types.js";

/** Snapshot and validate the complete Kernel-owned block-grid DTO boundary. */
export function freezeBlockGridGeometry(
  grid: CanvasBlockGrid,
  children: readonly CanvasBlockContainerChild[],
  adapterId: string,
): Pick<
  CanvasBlockGrid,
  | "columnWidths"
  | "columnSizing"
  | "inlineOverflow"
  | "alignment"
  | "rowHeights"
  | "cells"
  | "cellPadding"
  | "lineHeight"
  | "borderColor"
  | "borderWidth"
  | "selectionCommand"
  | "controls"
  | "resize"
  | "interactionStyle"
  | "forcedBreakBeforeRows"
  | "rowFragmentation"
  | "continuationPrefixRows"
> {
  if (
    !Array.isArray(grid.columnWidths) ||
    grid.columnWidths.length === 0 ||
    !grid.columnWidths.every(
      (width: number) => Number.isFinite(width) && width > 0,
    )
  ) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid must contain one or more positive finite column widths",
    );
  }
  const columnSizing = freezeBlockGridColumnSizing(grid, adapterId);
  if (grid.inlineOverflow !== undefined && grid.inlineOverflow !== "scroll") {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid inlineOverflow must be scroll",
    );
  }
  if (
    grid.alignment !== undefined &&
    grid.alignment !== "start" &&
    grid.alignment !== "center" &&
    grid.alignment !== "end"
  ) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid alignment must be start, center or end",
    );
  }
  if (
    !Array.isArray(grid.rowHeights) ||
    grid.rowHeights.length === 0 ||
    !grid.rowHeights.every(
      (height: number) => Number.isFinite(height) && height >= 0,
    )
  ) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid must contain one or more non-negative finite row heights",
    );
  }
  const slotCount = grid.columnWidths.length * grid.rowHeights.length;
  if (
    !Array.isArray(grid.cells) ||
    grid.cells.length === 0 ||
    grid.cells.length > slotCount
  ) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid must contain between 1 cell and its logical slot count",
    );
  }
  validateOptionalNonNegativeFinite(
    grid.cellPadding,
    "block grid cellPadding",
    adapterId,
    grid.key,
  );
  if (
    grid.lineHeight !== undefined &&
    (!Number.isFinite(grid.lineHeight) || grid.lineHeight <= 0)
  ) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid lineHeight must be a positive finite number",
    );
  }
  if (grid.borderColor !== undefined) {
    validateSingleLineText(
      grid.borderColor,
      "block grid borderColor",
      adapterId,
      grid.key,
    );
    if (grid.borderColor.trim().length === 0) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        "block grid borderColor must not be empty",
      );
    }
    validateColorString(
      grid.borderColor,
      "block grid borderColor",
      adapterId,
      grid.key,
    );
  }
  validateOptionalNonNegativeFinite(
    grid.borderWidth,
    "block grid borderWidth",
    adapterId,
    grid.key,
  );
  if (grid.selectionCommand !== undefined) {
    validateCanvasCommandToken(
      grid.selectionCommand,
      "block grid selectionCommand",
      adapterId,
      grid.key,
    );
  }
  const controls = freezeBlockGridControls(grid, adapterId);
  const resize = freezeBlockGridResize(grid, adapterId);
  const interactionStyle = freezeBlockGridInteractionStyle(grid, adapterId);

  const blockContainerKeys = new Set<string>();
  for (const child of children) {
    collectGridOwnedBlockContainerKeys(child, blockContainerKeys);
  }
  const cellKeys = new Set<string>();
  const cellStarts = new Set<string>();
  const occupiedSlots = new Set<number>();
  const cells = grid.cells.map((cell, index) => {
    if (typeof cell !== "object" || cell === null || Array.isArray(cell)) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        `block grid cell ${index} must be an object`,
      );
    }
    validateStyleKeys(
      cell,
      [
        "key",
        "row",
        "column",
        "rowSpan",
        "columnSpan",
        "verticalAlign",
        "textStyle",
        "chromeStyle",
        "fragmentation",
      ] as const,
      `block grid cell ${index}`,
      adapterId,
      grid.key,
    );
    const rowSpan = cell.rowSpan === undefined ? 1 : cell.rowSpan;
    const columnSpan = cell.columnSpan === undefined ? 1 : cell.columnSpan;
    if (
      !Number.isSafeInteger(cell.row) ||
      cell.row < 0 ||
      !Number.isSafeInteger(cell.column) ||
      cell.column < 0 ||
      !Number.isSafeInteger(rowSpan) ||
      rowSpan <= 0 ||
      !Number.isSafeInteger(columnSpan) ||
      columnSpan <= 0 ||
      cell.row + rowSpan > grid.rowHeights.length ||
      cell.column + columnSpan > grid.columnWidths.length
    ) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        `block grid cell ${index} coordinates and spans must be positive in-bounds integers`,
      );
    }
    if (typeof cell.key !== "string" || cellKeys.has(cell.key)) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        "block grid cell keys must be unique Lexical node keys",
      );
    }
    cellKeys.add(cell.key);
    if (!blockContainerKeys.has(cell.key)) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        `block grid cell key ${cell.key} must reference a descendant block-container projection`,
      );
    }
    const start = `${cell.row}:${cell.column}`;
    if (cellStarts.has(start)) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        `block grid cell start row ${cell.row}, column ${cell.column} must be unique`,
      );
    }
    cellStarts.add(start);
    if (
      cell.verticalAlign !== undefined &&
      cell.verticalAlign !== "start" &&
      cell.verticalAlign !== "center" &&
      cell.verticalAlign !== "end"
    ) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        "block grid cell verticalAlign must be start, center, or end",
      );
    }
    for (let row = cell.row; row < cell.row + rowSpan; row += 1) {
      for (
        let column = cell.column;
        column < cell.column + columnSpan;
        column += 1
      ) {
        const slot = row * grid.columnWidths.length + column;
        if (occupiedSlots.has(slot)) {
          throwAdapterProjectionError(
            adapterId,
            grid.key,
            `block grid cells must not overlap at row ${row}, column ${column}`,
          );
        }
        occupiedSlots.add(slot);
      }
    }
    return Object.freeze({
      key: cell.key,
      row: cell.row,
      column: cell.column,
      ...(cell.rowSpan === undefined ? {} : { rowSpan: cell.rowSpan }),
      ...(cell.columnSpan === undefined ? {} : { columnSpan: cell.columnSpan }),
      ...(cell.verticalAlign === undefined
        ? {}
        : { verticalAlign: cell.verticalAlign }),
      ...(cell.textStyle === undefined
        ? {}
        : {
            textStyle: freezeGlyphStyle(cell.textStyle, adapterId, grid.key),
          }),
      ...(cell.chromeStyle === undefined
        ? {}
        : {
            chromeStyle: freezeBlockGridCellChromeStyle(
              cell.chromeStyle,
              adapterId,
              grid.key,
            ),
          }),
      ...(cell.fragmentation === undefined
        ? {}
        : {
            fragmentation: freezeBlockGridCellFragmentation(
              cell.fragmentation,
              adapterId,
              grid.key,
              cell.key,
            ),
          }),
    });
  });
  if (occupiedSlots.size !== slotCount) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      `block grid cells must cover every logical slot; covered ${occupiedSlots.size} of ${slotCount}`,
    );
  }
  const forcedBreakBeforeRows = freezeBlockGridForcedBreakBeforeRows(
    grid,
    cells,
    adapterId,
  );
  return {
    ...freezeBlockGridRowPagination(grid, adapterId),
    columnWidths: Object.freeze([...grid.columnWidths]),
    ...(columnSizing === undefined ? {} : { columnSizing }),
    ...(grid.inlineOverflow === undefined
      ? {}
      : { inlineOverflow: grid.inlineOverflow }),
    ...(grid.alignment === undefined ? {} : { alignment: grid.alignment }),
    rowHeights: Object.freeze([...grid.rowHeights]),
    cells: Object.freeze(cells) as readonly CanvasBlockGridCell[],
    ...(grid.cellPadding === undefined
      ? {}
      : { cellPadding: grid.cellPadding }),
    ...(grid.lineHeight === undefined ? {} : { lineHeight: grid.lineHeight }),
    ...(grid.borderColor === undefined
      ? {}
      : { borderColor: normalizeCanvasColorToken(grid.borderColor) }),
    ...(grid.borderWidth === undefined
      ? {}
      : { borderWidth: grid.borderWidth }),
    ...(grid.selectionCommand === undefined
      ? {}
      : { selectionCommand: grid.selectionCommand }),
    ...(controls === undefined ? {} : { controls }),
    ...(resize === undefined ? {} : { resize }),
    ...(interactionStyle === undefined ? {} : { interactionStyle }),
    ...(forcedBreakBeforeRows === undefined ? {} : { forcedBreakBeforeRows }),
  };
}

function freezeBlockGridColumnSizing(
  grid: CanvasBlockGrid,
  adapterId: string,
): CanvasBlockGridColumnSizing | undefined {
  const sizing = grid.columnSizing;
  if (sizing === undefined) {
    return undefined;
  }
  if (typeof sizing !== "object" || sizing === null || Array.isArray(sizing)) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid columnSizing must be an object",
    );
  }
  validateStyleKeys(
    sizing,
    ["mode", "minimumWidth"] as const,
    "block grid columnSizing",
    adapterId,
    grid.key,
  );
  if (
    sizing.mode !== "fit-available" ||
    !Number.isFinite(sizing.minimumWidth) ||
    sizing.minimumWidth <= 0
  ) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid columnSizing must use fit-available with a positive finite minimumWidth",
    );
  }
  return Object.freeze({
    mode: "fit-available",
    minimumWidth: sizing.minimumWidth,
  });
}

function freezeBlockGridRowPagination(
  grid: CanvasBlockGrid,
  adapterId: string,
): Pick<CanvasBlockGrid, "rowFragmentation" | "continuationPrefixRows"> {
  const rows = grid.rowFragmentation;
  if (rows !== undefined) {
    if (rows.length !== grid.rowHeights.length) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        "block grid rowFragmentation must match rowHeights",
      );
    }
    rows.forEach((row) => {
      validateStyleKeys(
        row,
        ["breakInside"],
        "block grid row fragmentation",
        adapterId,
        grid.key,
      );
      if (row.breakInside !== "auto" && row.breakInside !== "avoid") {
        throwAdapterProjectionError(
          adapterId,
          grid.key,
          "block grid row breakInside must be auto or avoid",
        );
      }
    });
  }
  const prefix = grid.continuationPrefixRows;
  if (prefix !== undefined) {
    validateStyleKeys(
      prefix,
      ["startRow", "endRow"],
      "block grid continuation prefix",
      adapterId,
      grid.key,
    );
    if (
      prefix.startRow !== 0 ||
      !Number.isSafeInteger(prefix.endRow) ||
      prefix.endRow <= 0 ||
      prefix.endRow > grid.rowHeights.length
    ) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        "block grid continuation prefix must reference complete leading rows",
      );
    }
  }
  return Object.freeze({
    ...(rows === undefined
      ? {}
      : {
          rowFragmentation: Object.freeze(
            rows.map((row) => Object.freeze({ breakInside: row.breakInside })),
          ),
        }),
    ...(prefix === undefined
      ? {}
      : {
          continuationPrefixRows: Object.freeze({
            startRow: prefix.startRow,
            endRow: prefix.endRow,
          }),
        }),
  });
}

function freezeBlockGridCellFragmentation(
  value: NonNullable<CanvasBlockGridCell["fragmentation"]>,
  adapterId: string,
  gridKey: string,
  cellKey: string,
): NonNullable<CanvasBlockGridCell["fragmentation"]> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throwAdapterProjectionError(
      adapterId,
      gridKey,
      `block grid cell ${cellKey} fragmentation must be an object`,
    );
  }
  validateStyleKeys(
    value,
    [
      "breakInside",
      "minimumStartUnits",
      "minimumEndUnits",
      "fragmentEdges",
    ] as const,
    `block grid cell ${cellKey} fragmentation`,
    adapterId,
    gridKey,
  );
  if (value.breakInside !== "auto" && value.breakInside !== "avoid") {
    throwAdapterProjectionError(
      adapterId,
      gridKey,
      `block grid cell ${cellKey} fragmentation breakInside must be auto or avoid`,
    );
  }
  const minimumStartUnits = value.minimumStartUnits ?? 1;
  const minimumEndUnits = value.minimumEndUnits ?? 1;
  if (
    !Number.isSafeInteger(minimumStartUnits) ||
    minimumStartUnits < 1 ||
    !Number.isSafeInteger(minimumEndUnits) ||
    minimumEndUnits < 1
  ) {
    throwAdapterProjectionError(
      adapterId,
      gridKey,
      `block grid cell ${cellKey} fragmentation minimum units must be positive safe integers`,
    );
  }
  const edges = value.fragmentEdges ?? {
    blockStart: "paint" as const,
    blockEnd: "paint" as const,
  };
  if (
    typeof edges !== "object" ||
    edges === null ||
    Array.isArray(edges) ||
    (edges.blockStart !== "paint" && edges.blockStart !== "suppress") ||
    (edges.blockEnd !== "paint" && edges.blockEnd !== "suppress")
  ) {
    throwAdapterProjectionError(
      adapterId,
      gridKey,
      `block grid cell ${cellKey} fragmentation fragmentEdges must declare paint or suppress for blockStart and blockEnd`,
    );
  }
  validateStyleKeys(
    edges,
    ["blockStart", "blockEnd"] as const,
    `block grid cell ${cellKey} fragmentation fragmentEdges`,
    adapterId,
    gridKey,
  );
  return Object.freeze({
    breakInside: value.breakInside,
    minimumStartUnits,
    minimumEndUnits,
    fragmentEdges: Object.freeze({
      blockStart: edges.blockStart,
      blockEnd: edges.blockEnd,
    }),
  });
}

const BLOCK_GRID_CONTROLS_CONFIG_KEYS = [
  "command",
  "railSize",
  "railGap",
  "addButtonSize",
  "dragThreshold",
  "reorder",
  "style",
] as const;

const BLOCK_GRID_CONTROLS_STYLE_KEYS = [
  "railColor",
  "dividerColor",
  "hoverColor",
  "activeColor",
  "activeBorderColor",
  "dropTargetColor",
  "focusRingColor",
  "buttonBackgroundColor",
  "buttonBorderColor",
  "buttonForegroundColor",
] as const satisfies readonly (keyof CanvasBlockGridControlsStyle)[];

function freezeBlockGridControls(
  grid: CanvasBlockGrid,
  adapterId: string,
): CanvasBlockGrid["controls"] {
  const controls = grid.controls;
  if (controls === undefined) {
    return undefined;
  }
  if (
    typeof controls !== "object" ||
    controls === null ||
    Array.isArray(controls)
  ) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid controls must be an object",
    );
  }
  validateStyleKeys(
    controls,
    BLOCK_GRID_CONTROLS_CONFIG_KEYS,
    "block grid controls",
    adapterId,
    grid.key,
  );
  validateCanvasCommandToken(
    controls.command,
    "block grid controls command",
    adapterId,
    grid.key,
  );
  validatePositiveFiniteControlSize(
    controls.railSize,
    "railSize",
    adapterId,
    grid.key,
  );
  validateNonNegativeFiniteControlSize(
    controls.railGap,
    "railGap",
    adapterId,
    grid.key,
  );
  validatePositiveFiniteControlSize(
    controls.addButtonSize,
    "addButtonSize",
    adapterId,
    grid.key,
  );
  validateNonNegativeFiniteControlSize(
    controls.dragThreshold,
    "dragThreshold",
    adapterId,
    grid.key,
  );
  if (typeof controls.reorder !== "boolean") {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid controls reorder must be a boolean",
    );
  }
  const style = freezeBlockGridControlsStyle(controls, adapterId, grid.key);
  return Object.freeze({
    command: controls.command,
    railSize: controls.railSize,
    railGap: controls.railGap,
    addButtonSize: controls.addButtonSize,
    dragThreshold: controls.dragThreshold,
    reorder: controls.reorder,
    style,
  });
}

function freezeBlockGridControlsStyle(
  controls: CanvasBlockGridControlsConfig,
  adapterId: string,
  sourceKey: string,
): CanvasBlockGridControlsStyle {
  const { style } = controls;
  if (typeof style !== "object" || style === null || Array.isArray(style)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "block grid controls style must be an object",
    );
  }
  validateStyleKeys(
    style,
    BLOCK_GRID_CONTROLS_STYLE_KEYS,
    "block grid controls style",
    adapterId,
    sourceKey,
  );
  const normalized = {} as Record<keyof CanvasBlockGridControlsStyle, string>;
  for (const key of BLOCK_GRID_CONTROLS_STYLE_KEYS) {
    const value = style[key];
    if (typeof value !== "string") {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        `block grid controls style.${key} must be a color string`,
      );
    }
    validateColorString(
      value,
      `block grid controls style.${key}`,
      adapterId,
      sourceKey,
    );
    normalized[key] = normalizeCanvasColorToken(value);
  }
  return Object.freeze(normalized);
}

function validatePositiveFiniteControlSize(
  value: number,
  name: string,
  adapterId: string,
  sourceKey: string,
): void {
  if (!Number.isFinite(value) || value <= 0) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `block grid controls ${name} must be a positive finite number`,
    );
  }
}

function validateNonNegativeFiniteControlSize(
  value: number,
  name: string,
  adapterId: string,
  sourceKey: string,
): void {
  if (!Number.isFinite(value) || value < 0) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `block grid controls ${name} must be a non-negative finite number`,
    );
  }
}

function freezeBlockGridInteractionStyle(
  grid: CanvasBlockGrid,
  adapterId: string,
): CanvasBlockGrid["interactionStyle"] {
  const style = grid.interactionStyle;
  if (style === undefined) {
    return undefined;
  }
  if (typeof style !== "object" || style === null || Array.isArray(style)) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid interactionStyle must be an object",
    );
  }
  validateStyleKeys(
    style,
    ["selectionBackgroundColor", "resizeGuideColor"] as const,
    "block grid interaction style",
    adapterId,
    grid.key,
  );
  const normalized: {
    selectionBackgroundColor?: string;
    resizeGuideColor?: string;
  } = {};
  for (const key of ["selectionBackgroundColor", "resizeGuideColor"] as const) {
    const value = style[key];
    if (value === undefined) {
      continue;
    }
    validateColorString(
      value,
      `block grid interactionStyle.${key}`,
      adapterId,
      grid.key,
    );
    normalized[key] = normalizeCanvasColorToken(value);
  }
  return Object.freeze(normalized);
}

function freezeBlockGridForcedBreakBeforeRows(
  grid: CanvasBlockGrid,
  cells: readonly CanvasBlockGridCell[],
  adapterId: string,
): CanvasBlockGrid["forcedBreakBeforeRows"] {
  const rows = grid.forcedBreakBeforeRows;
  if (rows === undefined) {
    return undefined;
  }
  if (!Array.isArray(rows)) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid forcedBreakBeforeRows must be an array",
    );
  }
  let previousRow = 0;
  for (const beforeRow of rows) {
    if (
      !Number.isSafeInteger(beforeRow) ||
      beforeRow <= previousRow ||
      beforeRow >= grid.rowHeights.length
    ) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        "block grid forcedBreakBeforeRows must be strictly increasing in-bounds row indexes",
      );
    }
    if (
      cells.some(
        (cell) =>
          cell.row < beforeRow && cell.row + (cell.rowSpan ?? 1) > beforeRow,
      )
    ) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        `block grid forced break before row ${beforeRow} crosses a spanning cell`,
      );
    }
    previousRow = beforeRow;
  }
  return Object.freeze([...rows]);
}

const DEFAULT_BLOCK_GRID_RESIZE_HANDLE_SIZE = 8;

function freezeBlockGridResize(
  grid: CanvasBlockGrid,
  adapterId: string,
): CanvasBlockGrid["resize"] {
  const resize = grid.resize;
  if (resize === undefined) {
    return undefined;
  }
  if (typeof resize !== "object" || resize === null || Array.isArray(resize)) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid resize must be an object",
    );
  }
  validateStyleKeys(
    resize,
    ["command", "columns", "rows", "handleSize"],
    "block grid resize",
    adapterId,
    grid.key,
  );
  validateCanvasCommandToken(
    resize.command,
    "block grid resize command",
    adapterId,
    grid.key,
  );
  if (resize.columns === undefined && resize.rows === undefined) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid resize must enable columns, rows, or both",
    );
  }
  const freezeAxis = (
    axis: CanvasBlockGridResizeAxisConfig | undefined,
    label: "columns" | "rows",
  ) => {
    if (axis === undefined) {
      return undefined;
    }
    if (typeof axis !== "object" || axis === null || Array.isArray(axis)) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        `block grid resize ${label} must be an object`,
      );
    }
    validateStyleKeys(
      axis,
      ["minimumSize", "maximumTotalSize"],
      `block grid resize ${label}`,
      adapterId,
      grid.key,
    );
    if (!Number.isFinite(axis.minimumSize) || axis.minimumSize < 0) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        `block grid resize ${label} minimumSize must be a non-negative finite number`,
      );
    }
    if (
      axis.maximumTotalSize !== undefined &&
      axis.maximumTotalSize !== "available-inline-size"
    ) {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        `block grid resize ${label} maximumTotalSize must be available-inline-size when provided`,
      );
    }
    if (label === "rows" && axis.maximumTotalSize === "available-inline-size") {
      throwAdapterProjectionError(
        adapterId,
        grid.key,
        "block grid resize rows cannot use an inline-size total constraint",
      );
    }
    return Object.freeze({
      minimumSize: axis.minimumSize,
      ...(axis.maximumTotalSize === undefined
        ? {}
        : { maximumTotalSize: axis.maximumTotalSize }),
    });
  };
  const columns = freezeAxis(resize.columns, "columns");
  const rows = freezeAxis(resize.rows, "rows");
  const handleSize = resize.handleSize ?? DEFAULT_BLOCK_GRID_RESIZE_HANDLE_SIZE;
  if (!Number.isFinite(handleSize) || handleSize <= 0) {
    throwAdapterProjectionError(
      adapterId,
      grid.key,
      "block grid resize handleSize must be a positive finite number",
    );
  }
  return Object.freeze({
    command: resize.command,
    ...(columns === undefined ? {} : { columns }),
    ...(rows === undefined ? {} : { rows }),
    handleSize,
  });
}

function collectGridOwnedBlockContainerKeys(
  projection: CanvasProjectionNode,
  keys: Set<string>,
): void {
  // A nested grid establishes a new ownership scope. Its cell containers are
  // validated by that grid and cannot be claimed by an ancestor grid.
  if (projection.kind === "block-grid") {
    return;
  }
  if (projection.kind === "block-container") {
    keys.add(projection.key);
  }
  if (
    projection.kind === "inline" ||
    projection.kind === "block" ||
    projection.kind === "block-container"
  ) {
    projection.children.forEach((child) =>
      collectGridOwnedBlockContainerKeys(child, keys),
    );
  }
}
