import {
  $getTableRowBreakInside,
  $setTableRowBreakInside,
  DEFAULT_TABLE_VISUAL_THEME,
  TableExtension,
  type TableConfig,
  type TableRowBreakInside,
  type TableVisualTheme,
} from "../src/index.js";
import { TableCanvasPluginExtension } from "../src/plugins/canvas/index.js";
import {
  TableControlsPluginExtension,
  type TableControlsConfig,
} from "../src/plugins/controls/index.js";
import {
  APPEND_TABLE_COLUMN_COMMAND,
  APPEND_TABLE_ROW_COMMAND,
  DELETE_TABLE_COLUMN_COMMAND,
  DELETE_TABLE_ROW_COMMAND,
  INSERT_TABLE_COLUMN_COMMAND,
  INSERT_TABLE_ROW_COMMAND,
  MERGE_TABLE_CELLS_COMMAND,
  SET_TABLE_ROW_BREAK_INSIDE_COMMAND,
  TableEditingPluginExtension,
  UNMERGE_TABLE_CELL_COMMAND,
  type AppendTableColumnCommandPayload,
  type AppendTableRowCommandPayload,
  type DeleteTableColumnCommandPayload,
  type DeleteTableRowCommandPayload,
  type InsertTableColumnCommandPayload,
  type InsertTableRowCommandPayload,
  type MergeTableCellsCommandPayload,
  type SetTableRowBreakInsideCommandPayload,
  type TableCommandSide,
  type UnmergeTableCellCommandPayload,
} from "../src/plugins/editing/index.js";
import { NestedTablePluginExtension } from "../src/plugins/nested/index.js";
import {
  createTableToolbarController,
  type TableToolbarController,
} from "../src/plugins/toolbar/index.js";
import {
  SET_TABLE_COLUMN_WIDTHS_COMMAND,
  SET_TABLE_ROW_HEIGHT_COMMAND,
  TableResizePluginExtension,
  type SetTableColumnWidthsCommandPayload,
  type SetTableRowHeightCommandPayload,
} from "../src/plugins/resize/index.js";

export type TableSmoke = {
  readonly createToolbar: typeof createTableToolbarController;
  readonly toolbar: TableToolbarController;
  readonly extension: typeof TableExtension;
  readonly canvasExtension: typeof TableCanvasPluginExtension;
  readonly controlsExtension: typeof TableControlsPluginExtension;
  readonly editingExtension: typeof TableEditingPluginExtension;
  readonly resizeExtension: typeof TableResizePluginExtension;
  readonly nestedExtension: typeof NestedTablePluginExtension;
  readonly config: TableConfig;
  readonly controlsConfig: TableControlsConfig;
  readonly visualTheme: TableVisualTheme;
  readonly defaultVisualTheme: typeof DEFAULT_TABLE_VISUAL_THEME;
  readonly rowBreakInside: TableRowBreakInside;
  readonly getRowBreakInside: typeof $getTableRowBreakInside;
  readonly setRowBreakInside: typeof $setTableRowBreakInside;
  readonly setRowBreakInsideCommand: typeof SET_TABLE_ROW_BREAK_INSIDE_COMMAND;
  readonly setRowBreakInsidePayload: SetTableRowBreakInsideCommandPayload;
  readonly insertRow: typeof INSERT_TABLE_ROW_COMMAND;
  readonly insertRowPayload: InsertTableRowCommandPayload;
  readonly insertColumn: typeof INSERT_TABLE_COLUMN_COMMAND;
  readonly insertColumnPayload: InsertTableColumnCommandPayload;
  readonly appendRow: typeof APPEND_TABLE_ROW_COMMAND;
  readonly appendRowPayload: AppendTableRowCommandPayload;
  readonly appendColumn: typeof APPEND_TABLE_COLUMN_COMMAND;
  readonly appendColumnPayload: AppendTableColumnCommandPayload;
  readonly deleteRow: typeof DELETE_TABLE_ROW_COMMAND;
  readonly deleteRowPayload: DeleteTableRowCommandPayload;
  readonly deleteColumn: typeof DELETE_TABLE_COLUMN_COMMAND;
  readonly deleteColumnPayload: DeleteTableColumnCommandPayload;
  readonly mergeCells: typeof MERGE_TABLE_CELLS_COMMAND;
  readonly mergeCellsPayload: MergeTableCellsCommandPayload;
  readonly unmergeCell: typeof UNMERGE_TABLE_CELL_COMMAND;
  readonly unmergeCellPayload: UnmergeTableCellCommandPayload;
  readonly setColumnWidths: typeof SET_TABLE_COLUMN_WIDTHS_COMMAND;
  readonly setColumnWidthsPayload: SetTableColumnWidthsCommandPayload;
  readonly setRowHeight: typeof SET_TABLE_ROW_HEIGHT_COMMAND;
  readonly setRowHeightPayload: SetTableRowHeightCommandPayload;
  readonly side: TableCommandSide;
};

type PublicApi = typeof import("../src/index.js");
type CanvasPluginApi = typeof import("../src/plugins/canvas/index.js");
type ControlsPluginApi = typeof import("../src/plugins/controls/index.js");
type EditingPluginApi = typeof import("../src/plugins/editing/index.js");
type ResizePluginApi = typeof import("../src/plugins/resize/index.js");
type NestedPluginApi = typeof import("../src/plugins/nested/index.js");
type AssertFalse<T extends false> = T;
type HasPublicName<Name extends PropertyKey> =
  Extract<Name, keyof PublicApi> extends never ? false : true;
type HasExactPublicNames<Actual, Expected extends PropertyKey> =
  Exclude<keyof Actual, Expected> extends never
    ? Exclude<Expected, keyof Actual> extends never
      ? true
      : false
    : false;
type AssertTrue<T extends true> = T;

export type CanvasAdapterIsNotPublic = AssertFalse<
  HasPublicName<
    | "createTableCanvasNodeAdapter"
    | "TableCanvasNodeAdapter"
    | "TableRowCanvasNodeAdapter"
    | "TableCellCanvasNodeAdapter"
  >
>;
export type CanvasSelectionCommandIsNotPublic = AssertFalse<
  HasPublicName<"SET_CANVAS_TABLE_SELECTION_COMMAND">
>;
export type ManualThemeAssemblyIsNotPublic = AssertFalse<
  HasPublicName<"createTableDomTheme" | "SOEDITOR_TABLE_DOM_CLASS_NAMES">
>;
export type InternalDefaultsAreNotPublic = AssertFalse<
  HasPublicName<
    | "DEFAULT_TABLE_CONFIG"
    | "normalizeTableConfig"
    | "normalizeTableVisualTheme"
  >
>;
// Official Lexical nodes and commands come from `@lexical/table` directly.
export type LexicalTableIsNotReExported = AssertFalse<
  HasPublicName<
    | "TableNode"
    | "TableRowNode"
    | "TableCellNode"
    | "$isTableNode"
    | "$createTableNodeWithDimensions"
    | "INSERT_TABLE_COMMAND"
  >
>;
export type OptionalPluginRuntimeIsNotPublicFromRoot = AssertFalse<
  HasPublicName<
    | "TableCanvasPluginExtension"
    | "$getTableEditingState"
    | "SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND"
    | "TableControlsPluginExtension"
    | "TableEditingPluginExtension"
    | "TableResizePluginExtension"
    | "NestedTablePluginExtension"
    | "INSERT_TABLE_ROW_COMMAND"
    | "INSERT_TABLE_COLUMN_COMMAND"
    | "APPEND_TABLE_ROW_COMMAND"
    | "APPEND_TABLE_COLUMN_COMMAND"
    | "MOVE_TABLE_ROW_COMMAND"
    | "MOVE_TABLE_COLUMN_COMMAND"
    | "DELETE_TABLE_ROW_COMMAND"
    | "DELETE_TABLE_COLUMN_COMMAND"
    | "MERGE_TABLE_CELLS_COMMAND"
    | "UNMERGE_TABLE_CELL_COMMAND"
    | "SET_TABLE_COLUMN_WIDTHS_COMMAND"
    | "SET_TABLE_ROW_HEIGHT_COMMAND"
    | "SET_TABLE_ROW_BREAK_INSIDE_COMMAND"
  >
>;
export type ManualOfficialRuntimeIsNotPublic = AssertFalse<
  HasPublicName<
    | "TableImportExtension"
    | "$computeTableMap"
    | "$computeTableMapSkipCellCheck"
    | "registerTablePlugin"
    | "registerTableSelectionObserver"
  >
>;
export type CanvasPluginHasOnlyItsExtension = AssertTrue<
  HasExactPublicNames<CanvasPluginApi, "TableCanvasPluginExtension">
>;
export type EditingPluginHasOnlyOwnedRuntime = AssertTrue<
  HasExactPublicNames<
    EditingPluginApi,
    | "SET_TABLE_ROW_PROPERTIES_COMMAND"
    | "SET_TABLE_PROPERTIES_COMMAND"
    | "SET_TABLE_CELL_PROPERTIES_COMMAND"
    | "CLEAR_TABLE_CELL_CONTENTS_COMMAND"
    | "DELETE_TABLE_COMMAND"
    | "INSERT_TABLE_PARAGRAPH_COMMAND"
    | "TableEditingPluginExtension"
    | "$getTableEditingState"
    | "SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND"
    | "SET_TABLE_ROW_BREAK_INSIDE_COMMAND"
    | "INSERT_TABLE_ROW_COMMAND"
    | "INSERT_TABLE_COLUMN_COMMAND"
    | "APPEND_TABLE_ROW_COMMAND"
    | "APPEND_TABLE_COLUMN_COMMAND"
    | "DELETE_TABLE_ROW_COMMAND"
    | "DELETE_TABLE_COLUMN_COMMAND"
    | "MERGE_TABLE_CELLS_COMMAND"
    | "UNMERGE_TABLE_CELL_COMMAND"
  >
>;
export type ControlsPluginHasOnlyOwnedRuntime = AssertTrue<
  HasExactPublicNames<
    ControlsPluginApi,
    "TableControlsPluginExtension" | "TABLE_CONTROLS_ACTION_COMMAND"
  >
>;
export type ResizePluginHasOnlyOwnedRuntime = AssertTrue<
  HasExactPublicNames<
    ResizePluginApi,
    | "TableResizePluginExtension"
    | "SET_TABLE_COLUMN_WIDTHS_COMMAND"
    | "SET_TABLE_ROW_HEIGHT_COMMAND"
  >
>;
export type NestedPluginHasOnlyItsExtension = AssertTrue<
  HasExactPublicNames<NestedPluginApi, "NestedTablePluginExtension">
>;

import {
  mountTableControlsDom,
  mountTableResizeDom,
  type TableDomMountOptions,
} from "../src/ui/dom/index.js";
import type { LexicalEditor } from "lexical";
export function typecheckIndependentTableViews(
  editor: LexicalEditor,
  host: TableDomMountOptions,
): readonly [() => void, () => void] {
  return [
    mountTableControlsDom(editor, host),
    mountTableResizeDom(editor, host),
  ];
}
