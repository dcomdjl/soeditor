export {
  createTextFormatToolbarController,
  type TextFormatToolbarController,
  type TextFormatToolbarSnapshot,
  type TextFormatToolbarMountOptions,
  type TextFormatCommitResult,
  type TextFormatToolbarActionResult,
} from "./controller.js";
export type { TextFormatToolbarRect } from "./geometry.js";

import type { TextFormat } from "../../editing/format.js";
import type {
  TextFormatToolbarSnapshot,
  TextFormatCommitResult,
  TextFormatToolbarActionResult,
} from "./controller.js";
import type { TextFormatToolbarRect } from "./geometry.js";

export interface TextFormatToolbarViewProps {
  readonly snapshot: TextFormatToolbarSnapshot;
  readonly ownerId: string;
  readonly anchorContextElement: HTMLElement;
  getAnchorRect(): TextFormatToolbarRect | null;
  onFormat(format: TextFormat): TextFormatCommitResult;
  onAction(id: string): TextFormatToolbarActionResult;
  onClose(): void;
}
