import {
  $isListItemNode,
  $isListNode,
  type ListItemNode,
  type ListNode,
  type ListType,
} from "@lexical/list";
import {
  $createParagraphNode,
  $getNodeByKey,
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  mergeRegister,
  type LexicalCommand,
  type LexicalEditor,
  type NodeKey,
  type ParagraphNode,
} from "lexical";

export interface ToggleCheckListItemPayload {
  readonly nodeKey: NodeKey;
  /** Optional explicit target state; omit to toggle the live state. */
  readonly checked?: boolean;
  /** Optional projection receipt used to reject stale marker activation. */
  readonly expectedChecked?: boolean;
}

export interface SetListTypePayload {
  readonly nodeKey: NodeKey;
  readonly listType: ListType;
  readonly start?: number;
  readonly expected?: Readonly<{
    readonly listType?: ListType;
    readonly start?: number;
  }>;
}

export interface UnwrapListPayload {
  readonly nodeKey: NodeKey;
  readonly expected?: Readonly<{
    readonly listType?: ListType;
    readonly start?: number;
  }>;
}

/** Canvas checklist markers and host controllers dispatch this command instead of mutating directly. */
export const TOGGLE_CHECK_LIST_ITEM_COMMAND: LexicalCommand<ToggleCheckListItemPayload> =
  createCommand<ToggleCheckListItemPayload>(
    "@soeditor/list/TOGGLE_CHECK_LIST_ITEM_COMMAND",
  );

/** Update a live ListNode's listType and optional start value with stale-state checks. */
export const SET_LIST_TYPE_COMMAND: LexicalCommand<SetListTypePayload> =
  createCommand<SetListTypePayload>("@soeditor/list/SET_LIST_TYPE_COMMAND");

/** Unwrap one live ListNode into ParagraphNodes, preserving all child content and order. */
export const UNWRAP_LIST_COMMAND: LexicalCommand<UnwrapListPayload> =
  createCommand<UnwrapListPayload>("@soeditor/list/UNWRAP_LIST_COMMAND");

const VALID_LIST_TYPES: ReadonlySet<string> = new Set([
  "bullet",
  "number",
  "check",
]);

/** Convert a ListNode (and any nested lists inside it) into paragraphs in place. */
export function $unwrapListNode(list: ListNode): readonly ParagraphNode[] {
  const paragraphs: ParagraphNode[] = [];
  const collectParagraphs = (currentList: ListNode): void => {
    for (const child of currentList.getChildren()) {
      if (!$isListItemNode(child)) {
        continue;
      }
      const firstChild = child.getFirstChild();
      if (child.getChildrenSize() === 1 && $isListNode(firstChild)) {
        collectParagraphs(firstChild);
        continue;
      }
      const paragraph = $createParagraphNode();
      const format = child.getFormatType();
      if (format !== "") {
        paragraph.setFormat(format);
      }
      const direction = child.getDirection();
      if (direction !== null) {
        paragraph.setDirection(direction);
      }
      const indent = child.getIndent();
      if (indent > 0) {
        paragraph.setIndent(indent);
      }
      for (const itemChild of child.getChildren()) {
        paragraph.append(itemChild);
      }
      paragraphs.push(paragraph);
    }
  };
  collectParagraphs(list);
  for (const paragraph of paragraphs) {
    list.insertBefore(paragraph);
  }
  list.remove();
  return paragraphs;
}

export function registerListCommands(editor: LexicalEditor): () => void {
  return mergeRegister(
    editor.registerCommand(
      TOGGLE_CHECK_LIST_ITEM_COMMAND,
      ({ nodeKey, checked, expectedChecked }) => {
        if (!editor.isEditable()) {
          return false;
        }
        const item = $getNodeByKey(nodeKey);
        if (
          !$isListItemNode(item) ||
          !item.isAttached() ||
          !isToggleableCheckItem(item)
        ) {
          return false;
        }
        const liveChecked = Boolean(item.getChecked());
        if (expectedChecked !== undefined && liveChecked !== expectedChecked) {
          return false;
        }
        if (checked !== undefined) {
          item.setChecked(checked);
        } else {
          item.toggleChecked();
        }
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      SET_LIST_TYPE_COMMAND,
      ({ nodeKey, listType, start, expected }) => {
        if (!editor.isEditable() || !VALID_LIST_TYPES.has(listType)) {
          return false;
        }
        if (
          start !== undefined &&
          (!Number.isSafeInteger(start) || start < 1)
        ) {
          return false;
        }
        const list = $getNodeByKey(nodeKey);
        if (!$isListNode(list) || !list.isAttached()) {
          return false;
        }
        if (!matchesExpectedList(list, expected)) {
          return false;
        }
        const previousType = list.getListType();
        if (previousType !== listType) {
          list.setListType(listType);
          for (const child of list.getChildren()) {
            if (!$isListItemNode(child) || $isListNode(child.getFirstChild())) {
              continue;
            }
            if (listType === "check" && child.getChecked() === undefined) {
              child.setChecked(false);
            } else if (
              listType !== "check" &&
              child.getChecked() !== undefined
            ) {
              child.setChecked(undefined);
            }
          }
        }
        if (start !== undefined && list.getStart() !== start) {
          list.setStart(start);
        }
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      UNWRAP_LIST_COMMAND,
      ({ nodeKey, expected }) => {
        if (!editor.isEditable()) {
          return false;
        }
        const list = $getNodeByKey(nodeKey);
        if (!$isListNode(list) || !list.isAttached()) {
          return false;
        }
        if (!matchesExpectedList(list, expected)) {
          return false;
        }
        $unwrapListNode(list);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
  );
}

function matchesExpectedList(
  list: ListNode,
  expected?: Readonly<{
    readonly listType?: ListType;
    readonly start?: number;
  }>,
): boolean {
  if (expected === undefined) {
    return true;
  }
  if (
    expected.listType !== undefined &&
    list.getListType() !== expected.listType
  ) {
    return false;
  }
  if (expected.start !== undefined && list.getStart() !== expected.start) {
    return false;
  }
  return true;
}

function isToggleableCheckItem(item: ListItemNode): boolean {
  const parent = item.getParent();
  return (
    $isListNode(parent) &&
    parent.getListType() === "check" &&
    !$isListNode(item.getFirstChild())
  );
}
