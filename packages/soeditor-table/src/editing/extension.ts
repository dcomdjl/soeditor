import {
  TableExtension as LexicalTableExtension,
  type TableConfig as LexicalTableConfig,
} from "@lexical/table";
import type { ReadonlySignal } from "@lexical/extension";
import {
  configExtension,
  defineExtension,
  mergeRegister,
  safeCast,
} from "lexical";

import { TableExtension } from "../extension.js";
import { registerTableEditingCommands } from "./register.js";
import type { TableEditingPolicy } from "./policy.js";
import {
  normalizeTableGate,
  registerTablePresentationGate,
} from "../presentation/refresh.js";

export interface TableEditingPluginConfig {
  /**
   * Product-neutral host gate for structure edits; defaults to enabled.
   * Commands read it on every execution and presentation follows changes.
   */
  readonly structureEditing?: ReadonlySignal<boolean>;
}

/**
 * Opt-in Surface-neutral table editing policy.
 *
 * It replaces the official DOM-only Tab handler so DOM and Canvas surfaces use
 * one command policy, and owns structured clipboard/row/column/merge behavior.
 */
export const TableEditingPluginExtension = defineExtension({
  name: "@soeditor/table/Editing",
  config: safeCast<TableEditingPluginConfig>({}),
  dependencies: [
    TableExtension,
    configExtension(LexicalTableExtension, {
      hasTabHandler: false,
    } satisfies Partial<LexicalTableConfig>),
  ],
  build(_editor, config): TableEditingPolicy {
    const gate = normalizeTableGate(
      config.structureEditing,
      true,
      "@soeditor/table/Editing structureEditing",
    );
    return Object.freeze({ isStructureEditingEnabled: () => gate.peek() });
  },
  register(editor, config, state) {
    return mergeRegister(
      registerTableEditingCommands(
        editor,
        state.getDependency(TableExtension).output.visibility,
        state.getOutput(),
      ),
      // Validated in build; an absent gate never changes.
      config.structureEditing === undefined
        ? () => {}
        : registerTablePresentationGate(editor, config.structureEditing),
    );
  },
});
