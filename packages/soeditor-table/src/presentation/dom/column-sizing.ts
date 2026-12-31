import {
  $getNodeByKey,
  $getRoot,
  $isElementNode,
  mergeRegister,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
} from "lexical";
import { $isTableNode, TableNode } from "@lexical/table";

import type { TableLayoutPolicy } from "../../config/types.js";
import { createTableColumnSizingPlan } from "../../layout/column-sizing.js";
import { resolveTableElement } from "./geometry.js";
import { SOEDITOR_TABLE_DOM_CLASS_NAMES } from "./theme.js";

const COLUMN_SIZING_ATTRIBUTE = "data-soeditor-table-column-sizing";
const AUTO_MINIMUM_INLINE_SIZE_VARIABLE =
  "--soeditor-table-auto-minimum-inline-size";

interface PreviousTableSizingDomState {
  readonly attribute: string | null;
  readonly minimumInlineSize: string;
  readonly minimumInlineSizePriority: string;
}

/**
 * Compile the Table column-sizing plan into reconciled DOM presentation.
 *
 * The runtime writes only Table-owned transient DOM metadata. It never reads
 * measured DOM widths back into Lexical or Canvas, and it restores any prior
 * inline state when a table/root/extension is released.
 */
export function registerTableDomColumnSizing(
  editor: LexicalEditor,
  policy: TableLayoutPolicy,
): () => void {
  const previousByElement = new Map<HTMLElement, PreviousTableSizingDomState>();
  const elementByKey = new Map<NodeKey, HTMLElement>();
  let disposed = false;
  let rootRevision = 0;

  const restoreElement = (element: HTMLElement): void => {
    const previous = previousByElement.get(element);
    if (previous === undefined) {
      return;
    }
    if (previous.attribute === null) {
      element.removeAttribute(COLUMN_SIZING_ATTRIBUTE);
    } else {
      element.setAttribute(COLUMN_SIZING_ATTRIBUTE, previous.attribute);
    }
    if (previous.minimumInlineSize.length === 0) {
      element.style.removeProperty(AUTO_MINIMUM_INLINE_SIZE_VARIABLE);
    } else {
      element.style.setProperty(
        AUTO_MINIMUM_INLINE_SIZE_VARIABLE,
        previous.minimumInlineSize,
        previous.minimumInlineSizePriority,
      );
    }
    previousByElement.delete(element);
  };

  const releaseKey = (key: NodeKey): void => {
    const element = elementByKey.get(key);
    if (element !== undefined) {
      elementByKey.delete(key);
      restoreElement(element);
    }
  };

  const bindElement = (key: NodeKey, element: HTMLElement): void => {
    const previousElement = elementByKey.get(key);
    if (previousElement !== undefined && previousElement !== element) {
      restoreElement(previousElement);
    }
    elementByKey.set(key, element);
    if (!previousByElement.has(element)) {
      previousByElement.set(element, {
        attribute: element.getAttribute(COLUMN_SIZING_ATTRIBUTE),
        minimumInlineSize: element.style.getPropertyValue(
          AUTO_MINIMUM_INLINE_SIZE_VARIABLE,
        ),
        minimumInlineSizePriority: element.style.getPropertyPriority(
          AUTO_MINIMUM_INLINE_SIZE_VARIABLE,
        ),
      });
    }
  };

  const syncTable = (table: TableNode): void => {
    const element = resolveTableElement(editor.getElementByKey(table.getKey()));
    if (element === null) {
      return;
    }
    const owner = element.closest<HTMLElement>(
      `.${SOEDITOR_TABLE_DOM_CLASS_NAMES.scrollableWrapper}`,
    );
    if (owner === null) {
      releaseKey(table.getKey());
      return;
    }
    bindElement(table.getKey(), owner);
    const plan = createTableColumnSizingPlan(
      {
        tableKey: table.getKey(),
        columnCount: table.getColumnCount(),
        columnWidths: table.getColWidths(),
      },
      policy,
    );
    owner.setAttribute(
      COLUMN_SIZING_ATTRIBUTE,
      plan.mode === "fit-available" ? "auto" : "fixed",
    );
    if (plan.mode === "fit-available") {
      owner.style.setProperty(
        AUTO_MINIMUM_INLINE_SIZE_VARIABLE,
        `${plan.minimumWidth * plan.preferredWidths.length}px`,
      );
    } else {
      owner.style.removeProperty(AUTO_MINIMUM_INLINE_SIZE_VARIABLE);
    }
  };

  const syncKey = (key: NodeKey): void => {
    const node = $getNodeByKey(key);
    if (!$isTableNode(node) || !node.isAttached()) {
      releaseKey(key);
      return;
    }
    syncTable(node);
  };

  const syncTree = (node: LexicalNode): void => {
    if ($isTableNode(node)) {
      syncTable(node);
    }
    if ($isElementNode(node)) {
      for (const child of node.getChildren()) {
        syncTree(child);
      }
    }
  };

  const syncAll = (): void => {
    if (disposed || editor.getRootElement() === null) {
      return;
    }
    editor.read("latest", () => syncTree($getRoot()));
  };

  const restoreAll = (): void => {
    for (const element of previousByElement.keys()) {
      restoreElement(element);
    }
    elementByKey.clear();
  };

  return mergeRegister(
    editor.registerMutationListener(
      TableNode,
      (mutations) => {
        editor.read("latest", () => {
          for (const [key, mutation] of mutations) {
            if (mutation === "destroyed") {
              releaseKey(key);
            } else {
              syncKey(key);
            }
          }
        });
      },
      { skipInitialization: false },
    ),
    editor.registerRootListener((nextRoot) => {
      rootRevision += 1;
      const revision = rootRevision;
      if (nextRoot === null) {
        restoreAll();
        return;
      }
      queueMicrotask(() => {
        if (!disposed && revision === rootRevision) {
          syncAll();
        }
      });
    }),
    () => {
      disposed = true;
      rootRevision += 1;
      restoreAll();
    },
  );
}
