import { $getNodeByKey, $isTextNode, type TextNode } from "lexical";

import { canvasInlineFormattingFromLexical } from "../text-style.js";
import {
  throwAdapterProjectionError,
  snapshotCanvasAtom,
  validateCanvasProjectionNodeShape,
  validateProjectionChildKind,
  freezeBlockGridGeometry,
  freezeBlockParagraphStyle,
  freezeInlineFormattingContext,
  validateOptionalNonNegativeFinite,
  validatePlainProjectionRecord,
  validateStyleKeys,
  freezeBoxStyle,
  freezeChromeStyle,
  freezeTextStyle,
  freezeTransientTextStyle,
  validateInlineChromeGeometry,
  validateProjectionVisibility,
} from "@soeditor/render-kernel";
import type {
  CanvasTextStyle,
  CanvasBlockChild,
  CanvasBlockContainerChild,
  CanvasBlockFloat,
  CanvasInlineChild,
  CanvasInlineContentStyle,
  CanvasProjectionNode,
} from "@soeditor/render-kernel";
import {
  ATOM_PROJECTION_SNAPSHOT_HOOKS,
  freezeInlineDecorations,
  freezeMarker,
} from "./projection-source-snapshot.js";

type ReadSourceStyle = (node: TextNode) => CanvasTextStyle | undefined;
interface SnapshotScope {
  readonly adapterId: string;
  readonly ownerKey: string;
  /** Child units already snapshotted by their own adapter invocation. */
  readonly projected: ReadonlySet<CanvasProjectionNode>;
  readonly seenObjects: Set<CanvasProjectionNode>;
  readonly readSourceStyle: ReadSourceStyle;
  readonly seenKeys: Set<string>;
}

/**
 * Validate and normalize one adapter projection into its immutable snapshot in
 * a single pass. Children returned by `context.projectChildren()` are already
 * snapshots and are reused by identity.
 */
export function snapshotCanvasProjectionNode(
  projection: CanvasProjectionNode,
  adapterId: string,
  ownerKey: string,
  projected: ReadonlySet<CanvasProjectionNode>,
  readSourceStyle: ReadSourceStyle,
): CanvasProjectionNode {
  return snapshotNode(
    projection,
    {
      adapterId,
      ownerKey,
      projected,
      readSourceStyle,
      seenObjects: new Set(),
      seenKeys: new Set(),
    },
    "projection",
    0,
  );
}

function snapshotChildren<TChild extends CanvasProjectionNode>(
  parent: CanvasProjectionNode & { readonly children: readonly TChild[] },
  scope: SnapshotScope,
  path: string,
  depth: number,
): readonly TChild[] {
  return Object.freeze(
    parent.children.map((child, index) => {
      validateProjectionChildKind(
        parent,
        child,
        index,
        scope.adapterId,
        scope.ownerKey,
      );
      return snapshotNode(
        child,
        scope,
        `${path}.children[${index}]`,
        depth + 1,
      ) as TChild;
    }),
  );
}

function claimProjection(
  projection: CanvasProjectionNode,
  scope: SnapshotScope,
): void {
  if (scope.seenObjects.has(projection)) {
    throwAdapterProjectionError(
      scope.adapterId,
      scope.ownerKey,
      `projection object for key ${projection.key} is reused or creates a cycle`,
    );
  }
  scope.seenObjects.add(projection);
  if (scope.seenKeys.has(projection.key)) {
    throwAdapterProjectionError(
      scope.adapterId,
      scope.ownerKey,
      projection.key === scope.ownerKey
        ? `projection owner key ${scope.ownerKey} may only appear at the root`
        : `projection key ${projection.key} must appear exactly once`,
    );
  }
  scope.seenKeys.add(projection.key);
}

function snapshotNode(
  projection: CanvasProjectionNode,
  scope: SnapshotScope,
  path: string,
  depth: number,
): CanvasProjectionNode {
  const { adapterId } = scope;
  if (scope.projected.has(projection)) {
    claimProjection(projection, scope);
    return projection;
  }
  validateCanvasProjectionNodeShape(
    projection,
    path,
    depth,
    adapterId,
    scope.ownerKey,
  );
  claimProjection(projection, scope);
  if (projection.kind === "unsupported") {
    throwAdapterProjectionError(
      adapterId,
      scope.ownerKey,
      "unsupported diagnostics are owned by Core and cannot be fabricated by an adapter",
    );
  }
  const source = $getNodeByKey(projection.key);
  if (source === null) {
    throwAdapterProjectionError(
      adapterId,
      projection.key,
      "projection key has no Lexical source node",
      "key",
    );
  }
  switch (projection.kind) {
    case "text": {
      if (!$isTextNode(source)) {
        throwAdapterProjectionError(
          adapterId,
          projection.key,
          `returned a text projection for non-TextNode ${source.getType()}`,
          "kind",
        );
      }
      validateCanvasTextNodeMode(source, adapterId);
      if (projection.text !== source.getTextContent()) {
        throwAdapterProjectionError(
          adapterId,
          projection.key,
          "must preserve exact TextNode content for editable source mapping",
          "text",
        );
      }
      if (
        projection.format !== source.getFormat() ||
        projection.style !== source.getStyle()
      ) {
        throwAdapterProjectionError(
          adapterId,
          projection.key,
          "must preserve exact TextNode format/style metadata",
          "style",
        );
      }
      const canonicalPaintStyle = scope.readSourceStyle(source);
      const paintStyle =
        canonicalPaintStyle === undefined && projection.paintStyle === undefined
          ? undefined
          : freezeTextStyle(
              { ...canonicalPaintStyle, ...projection.paintStyle },
              adapterId,
              projection.key,
            );
      const chromeStyle =
        projection.chromeStyle === undefined
          ? undefined
          : freezeChromeStyle(
              projection.chromeStyle,
              adapterId,
              projection.key,
            );
      validateInlineChromeGeometry(
        projection.chromeGeometry,
        adapterId,
        projection.key,
      );
      const rawFormattingContext =
        projection.formattingContext ??
        canvasInlineFormattingFromLexical(source.getFormat());
      validateProjectionVisibility(
        projection.visibility,
        "text",
        adapterId,
        projection.key,
      );
      const formattingContext =
        rawFormattingContext === undefined
          ? undefined
          : freezeInlineFormattingContext(
              rawFormattingContext,
              adapterId,
              projection.key,
            );
      return Object.freeze({
        kind: "text",
        key: projection.key,
        text: projection.text,
        format: projection.format,
        style: projection.style,
        ...(paintStyle === undefined ? {} : { paintStyle }),
        ...(chromeStyle === undefined ? {} : { chromeStyle }),
        ...(projection.chromeGeometry === undefined
          ? {}
          : { chromeGeometry: projection.chromeGeometry }),
        ...(projection.decorations === undefined
          ? {}
          : {
              decorations: freezeInlineDecorations(
                projection.decorations,
                adapterId,
                projection.key,
              ),
            }),
        ...(formattingContext === undefined ? {} : { formattingContext }),
        ...(projection.visibility === undefined
          ? {}
          : { visibility: projection.visibility }),
      });
    }
    case "line-break":
      return Object.freeze({ kind: "line-break", key: projection.key });
    case "inline": {
      return Object.freeze({
        kind: "inline",
        key: projection.key,
        children: snapshotChildren(
          projection,
          scope,
          path,
          depth,
        ) as readonly CanvasInlineChild[],
        ...freezeInlineContentStyle(projection, adapterId, projection.key),
        ...(projection.formattingContext === undefined
          ? {}
          : {
              formattingContext: freezeInlineFormattingContext(
                projection.formattingContext,
                adapterId,
                projection.key,
              ),
            }),
      });
    }
    case "block": {
      validateOptionalNonNegativeFinite(
        projection.width,
        "block width",
        adapterId,
        projection.key,
      );
      validateOptionalNonNegativeFinite(
        projection.height,
        "block height",
        adapterId,
        projection.key,
      );
      if (projection.content !== undefined) {
        validateStyleKeys(
          projection.content,
          INLINE_CONTENT_KEYS,
          "block content",
          adapterId,
          projection.key,
        );
      }
      validateProjectionVisibility(
        projection.visibility,
        "block",
        adapterId,
        projection.key,
      );
      return Object.freeze({
        kind: "block",
        key: projection.key,
        blockType: projection.blockType,
        ...(projection.width === undefined ? {} : { width: projection.width }),
        ...(projection.height === undefined
          ? {}
          : { height: projection.height }),
        ...(projection.content === undefined
          ? {}
          : {
              content: freezeInlineContentStyle(
                projection.content,
                adapterId,
                projection.key,
              ),
            }),
        children: snapshotChildren(
          projection,
          scope,
          path,
          depth,
        ) as readonly CanvasBlockChild[],
        ...(projection.leading === undefined
          ? {}
          : {
              leading: freezeMarker(
                projection.leading,
                adapterId,
                projection.key,
              ),
            }),
        ...(projection.textStyle === undefined
          ? {}
          : {
              textStyle: freezeTextStyle(
                projection.textStyle,
                adapterId,
                projection.key,
              ),
            }),
        ...(projection.paragraphStyle === undefined
          ? {}
          : {
              paragraphStyle: freezeBlockParagraphStyle(
                projection.paragraphStyle,
                adapterId,
                projection.key,
              ),
            }),
        ...(projection.boxStyle === undefined
          ? {}
          : {
              boxStyle: freezeBoxStyle(
                projection.boxStyle,
                adapterId,
                projection.key,
              ),
            }),
        ...(projection.visibility === undefined
          ? {}
          : { visibility: projection.visibility }),
      });
    }
    case "block-container": {
      validateOptionalNonNegativeFinite(
        projection.width,
        "container width",
        adapterId,
        projection.key,
      );
      if (
        projection.widthFraction !== undefined &&
        (!Number.isFinite(projection.widthFraction) ||
          projection.widthFraction <= 0 ||
          projection.widthFraction > 1 ||
          projection.width !== undefined)
      )
        throwAdapterProjectionError(
          adapterId,
          projection.key,
          "container widthFraction must be in (0,1] and cannot accompany width",
        );
      if (
        projection.alignment !== undefined &&
        !["start", "center", "end"].includes(projection.alignment)
      )
        throwAdapterProjectionError(
          adapterId,
          projection.key,
          "invalid container alignment",
        );
      if (
        projection.direction !== undefined &&
        !["ltr", "rtl"].includes(projection.direction)
      )
        throwAdapterProjectionError(
          adapterId,
          projection.key,
          "invalid container direction",
        );
      const floatSpec = freezeBlockFloat(
        projection.float,
        adapterId,
        projection.key,
      );
      validateProjectionVisibility(
        projection.visibility,
        "block-container",
        adapterId,
        projection.key,
      );
      return Object.freeze({
        kind: "block-container",
        key: projection.key,
        ...(projection.width === undefined ? {} : { width: projection.width }),
        ...(projection.widthFraction === undefined
          ? {}
          : { widthFraction: projection.widthFraction }),
        ...(projection.alignment === undefined
          ? {}
          : { alignment: projection.alignment }),
        ...(projection.direction === undefined
          ? {}
          : { direction: projection.direction }),
        ...(floatSpec === undefined ? {} : { float: floatSpec }),
        blockType: projection.blockType,
        children: snapshotChildren(
          projection,
          scope,
          path,
          depth,
        ) as readonly CanvasBlockContainerChild[],
        ...(projection.boxStyle === undefined
          ? {}
          : {
              boxStyle: freezeBoxStyle(
                projection.boxStyle,
                adapterId,
                projection.key,
              ),
            }),
        ...(projection.visibility === undefined
          ? {}
          : { visibility: projection.visibility }),
      });
    }
    case "block-grid": {
      const children = snapshotChildren(
        projection,
        scope,
        path,
        depth,
      ) as readonly CanvasBlockContainerChild[];
      const geometry = freezeBlockGridGeometry(projection, children, adapterId);
      return Object.freeze({
        kind: "block-grid",
        key: projection.key,
        blockType: projection.blockType,
        children,
        ...geometry,
      });
    }
    case "atom":
      return Object.freeze(
        snapshotCanvasAtom(
          projection,
          adapterId,
          ATOM_PROJECTION_SNAPSHOT_HOOKS,
        ),
      );
  }
}

export function validateCanvasTextNodeMode(
  node: TextNode,
  adapterId: string,
): void {
  const mode = node.getMode();
  if (
    mode === "normal" ||
    (mode === "segmented" && node.getTextContentSize() === 0)
  ) {
    return;
  }
  throwAdapterProjectionError(
    adapterId,
    node.getKey(),
    `TextNode mode ${mode} is not source-preserving for Canvas editing; only normal mode or an empty segmented anchor is supported`,
  );
}

const INLINE_CONTENT_KEYS = [
  "textStyle",
  "contentTextStyle",
  "contentPaintStyle",
  "contentTransientStyle",
  "transientScope",
  "contentChromeGeometry",
  "contentCaret",
  "contentNavigation",
  "compositionScope",
  "decorations",
  "visibility",
  "nodeSelection",
  "ownerSelection",
  "pointerSelection",
] as const;

function freezeInlineContentStyle(
  style: CanvasInlineContentStyle,
  adapterId: string,
  sourceKey: string,
): CanvasInlineContentStyle {
  if (style.transientScope !== undefined && style.transientScope !== "owner") {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "inline transientScope must be owner when present",
    );
  }
  validateProjectionVisibility(
    style.visibility,
    "inline",
    adapterId,
    sourceKey,
  );
  if (
    style.contentNavigation !== undefined &&
    style.contentNavigation !== "text"
  )
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "inline contentNavigation must be text when present",
    );
  if (
    style.compositionScope !== undefined &&
    style.compositionScope !== "owner"
  )
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "inline compositionScope must be owner when present",
    );
  validateInlineChromeGeometry(
    style.contentChromeGeometry,
    adapterId,
    sourceKey,
  );
  if (
    style.contentCaret !== undefined &&
    style.contentCaret !== "prefer-inside"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "inline contentCaret must be prefer-inside when present",
    );
  }
  if (style.nodeSelection !== undefined && style.nodeSelection !== "whole") {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "inline nodeSelection must be whole when present",
    );
  }
  if (style.ownerSelection !== undefined && style.ownerSelection !== "whole") {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "inline ownerSelection must be whole when present",
    );
  }
  if (
    style.pointerSelection !== undefined &&
    style.pointerSelection !== "content-nearest"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "inline pointerSelection must be content-nearest when present",
    );
  }
  return Object.freeze({
    ...(style.textStyle === undefined
      ? {}
      : {
          textStyle: freezeTextStyle(style.textStyle, adapterId, sourceKey),
        }),
    ...(style.contentTextStyle === undefined
      ? {}
      : {
          contentTextStyle: freezeTextStyle(
            style.contentTextStyle,
            adapterId,
            sourceKey,
          ),
        }),
    ...(style.contentPaintStyle === undefined
      ? {}
      : {
          contentPaintStyle: freezeChromeStyle(
            style.contentPaintStyle,
            adapterId,
            sourceKey,
          ),
        }),
    ...(style.contentTransientStyle === undefined
      ? {}
      : {
          contentTransientStyle: freezeTransientTextStyle(
            style.contentTransientStyle,
            adapterId,
            sourceKey,
          ),
        }),
    ...(style.contentChromeGeometry === undefined
      ? {}
      : { contentChromeGeometry: style.contentChromeGeometry }),
    ...(style.transientScope === undefined
      ? {}
      : { transientScope: style.transientScope }),
    ...(style.contentCaret === undefined
      ? {}
      : { contentCaret: style.contentCaret }),
    ...(style.contentNavigation === undefined
      ? {}
      : { contentNavigation: style.contentNavigation }),
    ...(style.compositionScope === undefined
      ? {}
      : { compositionScope: style.compositionScope }),
    ...(style.decorations === undefined
      ? {}
      : {
          decorations: freezeInlineDecorations(
            style.decorations,
            adapterId,
            sourceKey,
          ),
        }),
    ...(style.visibility === undefined ? {} : { visibility: style.visibility }),
    ...(style.nodeSelection === undefined
      ? {}
      : { nodeSelection: style.nodeSelection }),
    ...(style.ownerSelection === undefined
      ? {}
      : { ownerSelection: style.ownerSelection }),
    ...(style.pointerSelection === undefined
      ? {}
      : { pointerSelection: style.pointerSelection }),
  });
}

function freezeBlockFloat(
  value: CanvasBlockFloat | undefined,
  adapterId: string,
  sourceKey: string,
): CanvasBlockFloat | undefined {
  if (value === undefined) return undefined;
  validatePlainProjectionRecord(
    value,
    "block-container float",
    adapterId,
    sourceKey,
  );
  validateStyleKeys(
    value as unknown as Record<string, unknown>,
    ["side", "gap"] as const,
    "block-container float",
    adapterId,
    sourceKey,
  );
  if (value.side !== "start" && value.side !== "end") {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "block-container float.side must be start or end",
    );
  }
  validateOptionalNonNegativeFinite(
    value.gap,
    "block-container float.gap",
    adapterId,
    sourceKey,
  );
  if (value.gap !== undefined && value.gap > 1024) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "block-container float.gap must not exceed 1024",
    );
  }
  return Object.freeze({
    side: value.side,
    ...(value.gap === undefined ? {} : { gap: value.gap }),
  });
}
