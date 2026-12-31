import {
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  type BaseSelection,
  type LexicalEditor,
} from "lexical";
import { isEditorComposing } from "@soeditor/core/surface";

import { $getPagesActiveEditingRegion } from "./active-region.js";
import {
  $getPageTemplateFooter,
  $getPageTemplateHeader,
  $getPageTemplateIds,
  $isPageSectionNode,
} from "../document/page-section-node.js";
import { $getPageStoryAddress } from "../document/page-story-address.js";
import {
  $getPageSectionIndex,
  $resolveEffectivePageRegion,
} from "../document/section-inheritance.js";
import {
  DEFAULT_PAGES_EDITING_POLICY,
  isPageRegionEditingAllowed,
  type PagesEditingPolicy,
} from "../model/page-policy.js";
import type { PageTemplateId } from "../model/page-template.js";

export interface PagesEditingTarget {
  readonly sectionKey: string;
  readonly kind: "header" | "footer";
  readonly templateId: PageTemplateId;
}

interface RegionBookmark {
  readonly selection: BaseSelection;
  readonly sourceKeys: readonly string[];
}

/** Return bookmarks are navigation history, never active-region authority. */
export function createPagesRegionEditing(
  editor: LexicalEditor,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
) {
  let bodyBookmark: RegionBookmark | null = null;
  const regionBookmarks = new Map<string, RegionBookmark>();
  const unregister = editor.registerUpdateListener(
    ({ prevEditorState, editorState }) => {
      const previous = editor.read(prevEditorState, () => {
        const selection = $getSelection();
        return {
          active: $getPagesActiveEditingRegion(),
          selection:
            selection === null
              ? null
              : {
                  selection: selection.clone(),
                  sourceKeys:
                    selection.getStartEndPoints()?.map((point) => point.key) ??
                    selection.getNodes().map((node) => node.getKey()),
                },
        };
      });
      editor.read(editorState, () => {
        const active = $getPagesActiveEditingRegion();
        if (previous.selection === null) return;
        if (
          previous.active.kind === "body" &&
          (active.kind === "header" || active.kind === "footer")
        ) {
          bodyBookmark = previous.selection;
        } else if (
          previous.active.kind === "header" ||
          previous.active.kind === "footer"
        ) {
          regionBookmarks.set(bookmarkKey(previous.active), previous.selection);
        }
        for (const [key, bookmark] of regionBookmarks) {
          if (
            bookmark.sourceKeys.some(
              (nodeKey) => $getNodeByKey(nodeKey) === null,
            )
          )
            regionBookmarks.delete(key);
        }
      });
    },
  );

  return {
    enter(target: PagesEditingTarget): boolean {
      if (!editor.isEditable() || isEditorComposing(editor)) return false;
      const section = $getNodeByKey(target.sectionKey);
      if (
        !$isPageSectionNode(section) ||
        !$getPageTemplateIds(section).includes(target.templateId)
      ) {
        return false;
      }
      const sectionIndex = $getPageSectionIndex(section);
      if (
        !isPageRegionEditingAllowed(policy, {
          sectionKey: section.getKey(),
          sectionIndex: Math.max(0, sectionIndex),
          region: target.kind,
          templateId: target.templateId,
        })
      ) {
        return false;
      }

      // Resolve "Link to previous" so editing a linked section's header/footer
      // enters the authoritative upstream owner story directly.
      const resolved = $resolveEffectivePageRegion(
        section,
        target.kind,
        target.templateId,
      );
      if (
        resolved.linkedFromPrevious &&
        !isPageRegionEditingAllowed(policy, {
          sectionKey: resolved.ownerSection.getKey(),
          sectionIndex: resolved.ownerSectionIndex,
          region: target.kind,
          templateId: resolved.ownerTemplateId,
        })
      ) {
        return false;
      }

      const effectiveTarget: PagesEditingTarget = {
        sectionKey: resolved.ownerSection.getKey(),
        kind: target.kind,
        templateId: resolved.ownerTemplateId,
      };
      const active = $getPagesActiveEditingRegion();
      if (
        active.kind !== "body" &&
        active.kind !== "none" &&
        bookmarkKey(active) === bookmarkKey(effectiveTarget)
      ) {
        return true;
      }
      const bookmark = regionBookmarks.get(bookmarkKey(effectiveTarget));
      if (
        bookmark !== undefined &&
        restoreBookmark(bookmark, effectiveTarget)
      ) {
        return true;
      }
      const region =
        effectiveTarget.kind === "header"
          ? $getPageTemplateHeader(
              resolved.ownerSection,
              effectiveTarget.templateId,
            )
          : $getPageTemplateFooter(
              resolved.ownerSection,
              effectiveTarget.templateId,
            );
      region.selectStart();
      return true;
    },
    exit(): boolean {
      if (!editor.isEditable() || isEditorComposing(editor)) return false;
      const active = $getPagesActiveEditingRegion();
      if (active.kind !== "header" && active.kind !== "footer") return false;
      if (bodyBookmark !== null && restoreBookmark(bodyBookmark, null)) {
        return true;
      }
      const section = $getNodeByKey(active.sectionKey);
      if (!$isPageSectionNode(section)) return false;
      section.selectStart();
      return true;
    },
    dispose(): void {
      unregister();
      bodyBookmark = null;
      regionBookmarks.clear();
    },
  };
}

function bookmarkKey(target: PagesEditingTarget): string {
  return JSON.stringify([target.sectionKey, target.templateId, target.kind]);
}

function restoreBookmark(
  bookmark: RegionBookmark,
  target: PagesEditingTarget | null,
): boolean {
  const selection = bookmark.selection.clone();
  if (bookmark.sourceKeys.length === 0) return false;
  for (const key of bookmark.sourceKeys) {
    const node = $getNodeByKey(key);
    if (node === null || !node.isAttached()) return false;
    const story = $getPageStoryAddress(node);
    if (
      story === null ||
      (target === null
        ? story.kind !== "body"
        : story.kind === "body" ||
          bookmarkKey({
            sectionKey: story.section.getKey(),
            templateId: story.templateId,
            kind: story.kind,
          }) !== bookmarkKey(target))
    ) {
      return false;
    }
  }
  if ($isRangeSelection(selection)) {
    for (const point of [selection.anchor, selection.focus]) {
      const node = point.getNode();
      const size =
        point.type === "text" && $isTextNode(node)
          ? node.getTextContentSize()
          : point.type === "element" && $isElementNode(node)
            ? node.getChildrenSize()
            : null;
      if (size === null) return false;
      point.set(point.key, Math.min(point.offset, size), point.type);
    }
  }
  $setSelection(selection);
  return true;
}
