import { createCommand, type LexicalCommand } from "lexical";

import type {
  OutlineActionResult,
  OutlineHeadingLevel,
  OutlineMoveDirection,
  OutlineMovePosition,
  OutlineRemoveMode,
  OutlineSelectionPlacement,
} from "../model/types.js";

export interface NavigateOutlineHeadingPayload {
  readonly key: string;
  readonly placement?: OutlineSelectionPlacement;
  readonly preserveDOMFocus?: boolean;
  readonly onResult?: (result: OutlineActionResult) => void;
}

export interface RenameOutlineHeadingPayload {
  readonly key: string;
  readonly text: string;
  readonly expectedText?: string;
  readonly preserveDOMFocus?: boolean;
  readonly onResult?: (result: OutlineActionResult) => void;
}

export interface SetOutlineHeadingLevelPayload {
  readonly key: string;
  readonly level: OutlineHeadingLevel;
  readonly includeSubtree?: boolean;
  readonly expectedLevel?: OutlineHeadingLevel;
  readonly preserveDOMFocus?: boolean;
  readonly onResult?: (result: OutlineActionResult) => void;
}

export interface RemoveOutlineHeadingPayload {
  readonly key: string;
  readonly mode?: OutlineRemoveMode;
  readonly expectedText?: string;
  readonly preserveDOMFocus?: boolean;
  readonly onResult?: (result: OutlineActionResult) => void;
}

export interface MoveOutlineSectionPayload {
  readonly sourceKey: string;
  readonly targetKey?: string;
  readonly position?: OutlineMovePosition;
  readonly direction?: OutlineMoveDirection;
  readonly preserveDOMFocus?: boolean;
  readonly onResult?: (result: OutlineActionResult) => void;
}

export const NAVIGATE_OUTLINE_HEADING_COMMAND: LexicalCommand<NavigateOutlineHeadingPayload> =
  createCommand("@soeditor/outline/NAVIGATE_OUTLINE_HEADING_COMMAND");

export const RENAME_OUTLINE_HEADING_COMMAND: LexicalCommand<RenameOutlineHeadingPayload> =
  createCommand("@soeditor/outline/RENAME_OUTLINE_HEADING_COMMAND");

export const SET_OUTLINE_HEADING_LEVEL_COMMAND: LexicalCommand<SetOutlineHeadingLevelPayload> =
  createCommand("@soeditor/outline/SET_OUTLINE_HEADING_LEVEL_COMMAND");

export const REMOVE_OUTLINE_HEADING_COMMAND: LexicalCommand<RemoveOutlineHeadingPayload> =
  createCommand("@soeditor/outline/REMOVE_OUTLINE_HEADING_COMMAND");

export const MOVE_OUTLINE_SECTION_COMMAND: LexicalCommand<MoveOutlineSectionPayload> =
  createCommand("@soeditor/outline/MOVE_OUTLINE_SECTION_COMMAND");
