import { $isLinkNode, type LinkNode } from "@lexical/link";
import {
  $getNodeByKey,
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  mergeRegister,
  type LexicalCommand,
  type LexicalEditor,
  type NodeKey,
} from "lexical";

import {
  $getLinkSnapshot,
  type LinkSnapshot,
} from "../model/link-attributes.js";

export interface UpdateLinkPayload {
  readonly nodeKey: NodeKey;
  readonly url?: string;
  readonly target?: string | null;
  readonly rel?: string | null;
  readonly title?: string | null;
  /** Optional stale-state guard checked against live LinkNode attributes. */
  readonly expected?: Partial<LinkSnapshot>;
}

export interface UnwrapLinkPayload {
  readonly nodeKey: NodeKey;
  /** Optional stale-state guard checked against live LinkNode attributes. */
  readonly expected?: Partial<LinkSnapshot>;
}

/** Update attributes of one live LinkNode with optional URL and stale-state checks. */
export const UPDATE_LINK_COMMAND: LexicalCommand<UpdateLinkPayload> =
  createCommand<UpdateLinkPayload>("@soeditor/link/UPDATE_LINK_COMMAND");

/** Remove one live LinkNode wrapper while preserving its inline children in place. */
export const UNWRAP_LINK_COMMAND: LexicalCommand<UnwrapLinkPayload> =
  createCommand<UnwrapLinkPayload>("@soeditor/link/UNWRAP_LINK_COMMAND");

/** Unwrap a LinkNode in place, preserving all child nodes and surrounding flow. */
export function $unwrapLinkNode(link: LinkNode): void {
  for (const child of link.getChildren()) {
    link.insertBefore(child);
  }
  link.remove();
}

export function registerLinkCommands(
  editor: LexicalEditor,
  validateUrl?: (url: string) => boolean,
): () => void {
  return mergeRegister(
    editor.registerCommand(
      UPDATE_LINK_COMMAND,
      (payload) => {
        if (!editor.isEditable()) {
          return false;
        }
        const node = $getNodeByKey(payload.nodeKey);
        if (!$isLinkNode(node) || !node.isAttached()) {
          return false;
        }
        if (!matchesExpected($getLinkSnapshot(node), payload.expected)) {
          return false;
        }
        if (payload.url !== undefined) {
          if (typeof payload.url !== "string") {
            return false;
          }
          if (validateUrl !== undefined && !validateUrl(payload.url)) {
            return false;
          }
          node.setURL(payload.url);
        }
        if (payload.target !== undefined) {
          node.setTarget(payload.target);
        }
        if (payload.rel !== undefined) {
          node.setRel(payload.rel);
        }
        if (payload.title !== undefined) {
          node.setTitle(payload.title);
        }
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      UNWRAP_LINK_COMMAND,
      (payload) => {
        if (!editor.isEditable()) {
          return false;
        }
        const node = $getNodeByKey(payload.nodeKey);
        if (!$isLinkNode(node) || !node.isAttached()) {
          return false;
        }
        if (!matchesExpected($getLinkSnapshot(node), payload.expected)) {
          return false;
        }
        $unwrapLinkNode(node);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
  );
}

function matchesExpected(
  current: LinkSnapshot,
  expected?: Partial<LinkSnapshot>,
): boolean {
  if (expected === undefined) {
    return true;
  }
  if (expected.url !== undefined && current.url !== expected.url) {
    return false;
  }
  if (expected.target !== undefined && current.target !== expected.target) {
    return false;
  }
  if (expected.rel !== undefined && current.rel !== expected.rel) {
    return false;
  }
  if (expected.title !== undefined && current.title !== expected.title) {
    return false;
  }
  return true;
}
