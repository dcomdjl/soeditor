import type { ReadonlySignal } from "@lexical/extension";
import { defineExtension, mergeRegister, safeCast } from "lexical";

import { TableExtension } from "../../extension.js";
import { registerTableResizeCommands } from "./commands.js";
import { createTableResizePlan, type TableResizePlan } from "./plan.js";
import {
  normalizeTableGate,
  registerTablePresentationGate,
} from "../../presentation/refresh.js";

export interface TableResizePluginConfig {
  /**
   * Product-neutral host capability gate. Defaults to enabled. Business
   * workflow names stay outside the Table domain; hosts only answer whether
   * resize is currently allowed; presentation follows changes.
   */
  readonly enabled?: ReadonlySignal<boolean>;
}

/**
 * Opt-in persisted dimensions plus one Surface-neutral interaction plan.
 * Canvas DTO compilation is owned by `src/canvas`, not this Extension.
 */
export const TableResizePluginExtension = defineExtension({
  name: "@soeditor/table/Resize",
  config: safeCast<TableResizePluginConfig>({}),
  dependencies: [TableExtension],
  build(_editor, config, state): TableResizePlan {
    const tableConfig = state.getDependency(TableExtension).output;
    const gate = normalizeTableGate(
      config.enabled,
      true,
      "@soeditor/table/Resize enabled",
    );
    return createTableResizePlan({
      isEnabled: () => gate.peek(),
      minimumAutoColumnWidth: tableConfig.layout.minimumAutoColumnWidth,
      minimumColumnWidth: tableConfig.layout.minimumColumnWidth,
      minimumRowHeight: tableConfig.layout.minimumRowHeight,
      guideColor: tableConfig.presentation.interaction.accent,
    });
  },
  register(editor, config, state) {
    return mergeRegister(
      registerTableResizeCommands(editor, state.getOutput()),
      // Validated in build; an absent gate never changes.
      config.enabled === undefined
        ? () => {}
        : registerTablePresentationGate(editor, config.enabled),
    );
  },
});
