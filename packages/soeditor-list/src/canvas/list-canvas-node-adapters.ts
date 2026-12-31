import {
  $getListDepth,
  $isListNode,
  ListItemNode,
  ListNode,
} from "@lexical/list";

import {
  defineCanvasNodeAdapter,
  type CanvasGlyphStyle,
  type CanvasMarker,
  type CanvasMarkerVisual,
  type CanvasNodeAdapter,
  type CanvasProjectionContext,
} from "@soeditor/surface-canvas/extension";
import type { ElementFormatType } from "lexical";

import { TOGGLE_CHECK_LIST_ITEM_COMMAND } from "../editing/commands.js";
import type { ListRenderPlan } from "../presentation/render-plan.js";

export const ListCanvasNodeAdapter: CanvasNodeAdapter<ListNode> =
  defineCanvasNodeAdapter({
    id: "@soeditor/list/ListNode",
    node: ListNode,
    // ListNode only owns structural grouping. Text/IME capabilities are
    // aggregated from its projected ListItemNode descendants.
    editing: "children",
    project(node, context) {
      const listType = node.getListType();
      return context.blockContainer(node, {
        blockType: `list:${listType}`,
      });
    },
  });

export function createListItemCanvasNodeAdapter(
  plan: ListRenderPlan,
): CanvasNodeAdapter<ListItemNode> {
  const markerForItem = createMarkerFactory(plan);
  const checkedTextStyle = checkedItemTextStyle(plan);
  return defineCanvasNodeAdapter({
    id: "@soeditor/list/ListItemNode",
    node: ListItemNode,
    editing: "text",
    getEditingMode(node) {
      // Lexical's canonical nested-list wrapper has no inline row of its own;
      // it delegates editing to the nested list. Ordinary and empty list
      // items remain text owners so structural caret/IME insertion works.
      return isCanonicalListWrapper(node) ? "children" : "text";
    },
    project(node, context) {
      if (isCanonicalListWrapper(node)) {
        return projectListWrapper(node, context);
      }

      const parent = node.getParent();
      if (!$isListNode(parent)) {
        throw new Error(
          `ListItemNode ${node.getKey()} must have a ListNode parent`,
        );
      }
      const listType = parent.getListType();
      const checked = listType === "check" && Boolean(node.getChecked());
      const paragraphStyle = paragraphStyleFor(node);
      return context.block(node, {
        blockType: `list-item:${listType}`,
        leading: markerForItem(node, parent),
        ...(checked ? { textStyle: checkedTextStyle } : {}),
        ...(paragraphStyle === undefined ? {} : { paragraphStyle }),
      });
    },
  });
}

function paragraphStyleFor(node: ListItemNode) {
  const textAlign: ElementFormatType = node.getFormatType();
  const textDirection = node.getDirection();
  if (textAlign === "" && textDirection === null) {
    return undefined;
  }
  return Object.freeze({
    ...(textAlign === "" ? {} : { textAlign }),
    ...(textDirection === null ? {} : { textDirection }),
  });
}

function isCanonicalListWrapper(node: ListItemNode): boolean {
  return node.getChildrenSize() === 1 && $isListNode(node.getFirstChild());
}

/**
 * Lexical represents a nested list as a marker-less ListItemNode containing a
 * single ListNode. The wrapper itself consumes the nesting level, so unwrap the
 * nested container's children to avoid both an empty row and a double indent.
 */
function projectListWrapper(
  node: ListItemNode,
  context: CanvasProjectionContext,
) {
  const projected = context.projectChildren(node);
  const nested = projected[0];
  if (projected.length !== 1 || nested?.kind !== "block-container") {
    throw new Error(
      `Canonical ListItemNode wrapper ${node.getKey()} must project exactly one block-container child`,
    );
  }
  return context.blockContainer(node, {
    blockType: "list-wrapper",
    children: nested.children,
  });
}

/** Compile the bounded, node-independent recipes once per adapter lifetime. */
function createMarkerFactory(plan: ListRenderPlan) {
  const metrics = plan.marker.metrics;
  const bulletTextStyle = Object.freeze({ color: plan.marker.color });
  const bulletMarkers = plan.marker.bulletGlyphs.map((text) =>
    Object.freeze({
      text,
      width: metrics.markerInlineSize,
      gap: metrics.markerGap,
      textStyle: bulletTextStyle,
    }),
  );
  const orderedTextStyle = Object.freeze({
    color: plan.marker.color,
    fontWeight: plan.marker.orderedFontWeight,
  });
  const uncheckedVisual = createChecklistMarkerVisual(false, plan);
  const checkedVisual = createChecklistMarkerVisual(true, plan);

  return (node: ListItemNode, parent: ListNode): CanvasMarker => {
    const listType = parent.getListType();
    if (listType === "number") {
      return Object.freeze({
        text: `${node.getValue()}.`,
        width: metrics.markerInlineSize,
        gap: metrics.markerGap,
        textStyle: orderedTextStyle,
      });
    }
    if (listType === "bullet") {
      return bulletMarkers[($getListDepth(parent) - 1) % bulletMarkers.length]!;
    }

    const checked = Boolean(node.getChecked());
    const nodeKey = node.getKey();
    const visual = checked ? checkedVisual : uncheckedVisual;
    return Object.freeze({
      text: visual.fallbackText,
      width: metrics.checklistSize,
      gap: metrics.markerGap,
      visual,
      interaction: Object.freeze({
        type: "dispatch-command" as const,
        command: TOGGLE_CHECK_LIST_ITEM_COMMAND,
        payload: Object.freeze({ nodeKey, expectedChecked: checked }),
        targetKey: nodeKey,
        targetType: ListItemNode.getType(),
      }),
    });
  };
}

function createChecklistMarkerVisual(
  checked: boolean,
  plan: ListRenderPlan,
): CanvasMarkerVisual {
  const metrics = plan.marker.metrics;
  const boxColor = checked ? plan.checklist.accent : plan.checklist.border;
  const check = checked
    ? Object.freeze({
        kind: "path" as const,
        commands: Object.freeze([
          ...plan.checklist.checkmark.map(({ x, y }, index) =>
            Object.freeze(
              index === 0
                ? { kind: "move-to" as const, x, y }
                : { kind: "line-to" as const, x, y },
            ),
          ),
          Object.freeze({ kind: "close" as const }),
        ]),
        fill: Object.freeze({
          kind: "solid" as const,
          color: plan.checklist.foreground,
        }),
      })
    : undefined;
  return Object.freeze({
    kind: "vector",
    fallbackText: checked ? "☑" : "☐",
    width: metrics.checklistSize,
    height: metrics.checklistSize,
    primitives: Object.freeze(check === undefined ? [] : [check]),
    paintStyle: Object.freeze({
      background: Object.freeze({
        kind: "solid" as const,
        color: checked ? plan.checklist.accent : plan.checklist.surface,
      }),
      border: Object.freeze({
        paint: Object.freeze({ kind: "solid" as const, color: boxColor }),
        width: metrics.checklistBorderWidth,
        rasterAlignment: "device-pixel" as const,
      }),
      borderRadius: metrics.checklistBorderRadius,
    }),
    transientStyle: Object.freeze({
      hover: Object.freeze({
        background: Object.freeze({
          kind: "solid" as const,
          color: checked ? plan.checklist.accent : plan.checklist.hoverSurface,
        }),
        boxShadows: Object.freeze([
          Object.freeze({
            color: plan.checklist.hoverShadow,
            offsetX: 0,
            offsetY: 0,
            blurRadius: 0,
            spreadRadius: 3,
          }),
        ]),
      }),
    }),
  });
}

function checkedItemTextStyle(plan: ListRenderPlan): CanvasGlyphStyle {
  return Object.freeze({
    color: plan.checkedTextColor,
    textDecorations: Object.freeze(["line-through"] as const),
    textDecorationColor: plan.checkedTextColor,
  });
}
