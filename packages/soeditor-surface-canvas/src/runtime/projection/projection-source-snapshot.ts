import {
  $getNodeByKey,
  $isElementNode,
  $isTextNode,
  type LexicalNode,
} from "lexical";

import {
  isInlineCaretAction,
  throwAdapterProjectionError,
  validateCanvasCommandToken,
  validateOptionalNonNegativeFinite,
  validateSingleLineText,
  validateStyleKeys,
  freezeAtomVectorVisual,
  freezeAtomVisual,
  snapshotInteractionPayload,
  freezeChromeStyle,
  validateInlineChromeGeometry,
  freezeGlyphStyle,
  freezeTextStyle,
} from "@soeditor/render-kernel";
import type {
  CanvasAtomProjectionSnapshotHooks,
  CanvasAtomVisualSnapshotHooks,
  CanvasInteraction,
  CanvasInlineDecoration,
  CanvasInlineDecorations,
  CanvasMarker,
  CanvasNodeBoundaryAnchor,
} from "@soeditor/render-kernel";
import { isNodeWithin } from "./projection-invariants.js";

export function freezeInlineDecorations(
  decorations: CanvasInlineDecorations,
  adapterId: string,
  ownerKey: string,
): CanvasInlineDecorations {
  validateStyleKeys(
    decorations,
    ["before", "after", "empty"],
    "inline decorations",
    adapterId,
    ownerKey,
  );
  const owner = $getNodeByKey(ownerKey);
  if (owner === null) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      "inline decoration owner must be a current Lexical node",
    );
  }
  const seenIds = new Set<string>();
  const freezeGroup = (
    group: readonly CanvasInlineDecoration[] | undefined,
    placement: "before" | "after" | "empty",
  ): readonly CanvasInlineDecoration[] | undefined => {
    if (group === undefined) {
      return undefined;
    }
    if (!Array.isArray(group)) {
      throwAdapterProjectionError(
        adapterId,
        ownerKey,
        `${placement} decorations must be an array`,
      );
    }
    return Object.freeze(
      group.map((decoration) => {
        validateStyleKeys(
          decoration,
          [
            "id",
            "text",
            "source",
            "caret",
            "paintStyle",
            "chromeStyle",
            "chromeGeometry",
            "interaction",
            "visual",
          ],
          `${placement} decoration`,
          adapterId,
          ownerKey,
        );
        if (typeof decoration.text !== "string") {
          throwAdapterProjectionError(
            adapterId,
            ownerKey,
            `${placement} decoration text must be a string`,
          );
        }
        if (decoration.text.length === 0) {
          throwAdapterProjectionError(
            adapterId,
            ownerKey,
            "inline decoration text must be non-empty",
          );
        }
        if (
          typeof decoration.id !== "string" ||
          decoration.id.length === 0 ||
          seenIds.has(decoration.id)
        ) {
          throwAdapterProjectionError(
            adapterId,
            ownerKey,
            "inline decoration ids must be unique non-empty strings up to 128 characters",
          );
        }
        seenIds.add(decoration.id);
        const caret = decoration.caret;
        if (caret !== undefined) {
          validateStyleKeys(
            caret,
            ["start", "interior", "end"],
            `${placement} decoration caret`,
            adapterId,
            ownerKey,
          );
          if (
            !isInlineCaretAction(caret.start) ||
            (caret.interior !== undefined &&
              !isInlineCaretAction(caret.interior)) ||
            !isInlineCaretAction(caret.end)
          ) {
            throwAdapterProjectionError(
              adapterId,
              ownerKey,
              `${placement} decoration caret start/interior/end must be valid inline caret actions`,
            );
          }
        }
        const anchor = decoration.source;
        let frozenSource: CanvasInlineDecoration["source"];
        if (anchor?.type === "node-boundary") {
          if (caret === undefined) {
            throwAdapterProjectionError(
              adapterId,
              ownerKey,
              `${placement} node-boundary decoration requires an explicit caret start/end policy`,
            );
          }
          const caretActions = [caret.start, caret.interior, caret.end];
          if (
            caretActions.some((action) => action === "presentation-before") &&
            anchor.edge !== "before"
          ) {
            throwAdapterProjectionError(
              adapterId,
              ownerKey,
              `${placement} presentation-before caret actions require a before node-boundary source`,
            );
          }
          if (
            caretActions.some((action) => action === "presentation-after") &&
            anchor.edge !== "after"
          ) {
            throwAdapterProjectionError(
              adapterId,
              ownerKey,
              `${placement} presentation-after caret actions require an after node-boundary source`,
            );
          }
          if (
            (caret.start === "content-first" ||
              caret.start === "content-last" ||
              caret.end === "content-first" ||
              caret.end === "content-last") &&
            anchor.key !== ownerKey
          ) {
            throwAdapterProjectionError(
              adapterId,
              ownerKey,
              `${placement} decoration content caret actions must target the inline projection owner`,
            );
          }
          frozenSource = freezeNodeBoundaryAnchor(
            anchor,
            owner,
            adapterId,
            ownerKey,
            "inline decoration source",
          );
        } else {
          if (caret !== undefined) {
            throwAdapterProjectionError(
              adapterId,
              ownerKey,
              `${placement} text-anchor decoration must not declare an inline caret policy`,
            );
          }
          const source =
            anchor !== null &&
            typeof anchor === "object" &&
            typeof anchor.key === "string"
              ? $getNodeByKey(anchor.key)
              : null;
          if (
            !$isTextNode(source) ||
            !isNodeWithin(source, owner) ||
            anchor?.type !== "text" ||
            !Number.isSafeInteger(anchor.offset) ||
            anchor.offset < 0 ||
            anchor.offset > source.getTextContentSize()
          ) {
            throwAdapterProjectionError(
              adapterId,
              ownerKey,
              "inline decoration source must be a valid TextNode offset inside the projection owner subtree or an enclosing node boundary",
            );
          }
          validateStyleKeys(
            anchor,
            ["key", "offset", "type"],
            "inline decoration text source",
            adapterId,
            ownerKey,
          );
          frozenSource = Object.freeze({
            key: anchor.key,
            offset: anchor.offset,
            type: "text",
          });
        }
        const paintStyle =
          decoration.paintStyle === undefined
            ? undefined
            : freezeTextStyle(decoration.paintStyle, adapterId, ownerKey);
        const chromeStyle =
          decoration.chromeStyle === undefined
            ? undefined
            : freezeChromeStyle(decoration.chromeStyle, adapterId, ownerKey);
        validateInlineChromeGeometry(
          decoration.chromeGeometry,
          adapterId,
          ownerKey,
        );
        const chromeGeometry = decoration.chromeGeometry;
        const interaction =
          decoration.interaction === undefined
            ? undefined
            : freezeInteraction(decoration.interaction, adapterId, ownerKey);
        const visual =
          decoration.visual === undefined
            ? undefined
            : freezeAtomVisual(decoration.visual, adapterId, ownerKey, {
                snapshotSelection(selection) {
                  if (selection !== undefined)
                    throwAdapterProjectionError(
                      adapterId,
                      ownerKey,
                      "decoration visuals cannot create independent selection sources",
                    );
                  return {};
                },
                snapshotInteraction(value, id) {
                  if (value !== undefined || id !== undefined)
                    throwAdapterProjectionError(
                      adapterId,
                      ownerKey,
                      "decoration visuals cannot own product interactions",
                    );
                  return {};
                },
              });
        if (frozenSource.type === "node-boundary") {
          if (caret === undefined) {
            throwAdapterProjectionError(
              adapterId,
              ownerKey,
              `${placement} node-boundary decoration requires an explicit caret start/end policy`,
            );
          }
          return Object.freeze({
            id: decoration.id,
            text: decoration.text,
            source: frozenSource,
            caret: Object.freeze({
              start: caret.start,
              ...(caret.interior === undefined
                ? {}
                : { interior: caret.interior }),
              end: caret.end,
            }),
            ...(paintStyle === undefined ? {} : { paintStyle }),
            ...(chromeStyle === undefined ? {} : { chromeStyle }),
            ...(chromeGeometry === undefined ? {} : { chromeGeometry }),
            ...(chromeGeometry === undefined ? {} : { chromeGeometry }),
            ...(interaction === undefined ? {} : { interaction }),
            ...(visual === undefined ? {} : { visual }),
          });
        }
        return Object.freeze({
          id: decoration.id,
          text: decoration.text,
          source: frozenSource,
          ...(paintStyle === undefined ? {} : { paintStyle }),
          ...(chromeStyle === undefined ? {} : { chromeStyle }),
          ...(chromeGeometry === undefined ? {} : { chromeGeometry }),
          ...(interaction === undefined ? {} : { interaction }),
          ...(visual === undefined ? {} : { visual }),
        });
      }),
    );
  };
  const before = freezeGroup(decorations.before, "before");
  const after = freezeGroup(decorations.after, "after");
  const empty = freezeGroup(decorations.empty, "empty");
  return Object.freeze({
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
    ...(empty === undefined ? {} : { empty }),
  });
}

export function freezeNodeBoundaryAnchor(
  anchor: CanvasNodeBoundaryAnchor,
  owner: LexicalNode,
  adapterId: string,
  sourceKey: string,
  label: string,
): CanvasNodeBoundaryAnchor {
  const boundaryNode =
    anchor !== null &&
    typeof anchor === "object" &&
    typeof anchor.key === "string"
      ? $getNodeByKey(anchor.key)
      : null;
  if (
    anchor?.type !== "node-boundary" ||
    (anchor.edge !== "before" && anchor.edge !== "after") ||
    boundaryNode === null ||
    !isNodeWithin(owner, boundaryNode) ||
    !$isElementNode(boundaryNode.getParent())
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must name the projection owner or one of its attached ancestors with a before/after edge`,
    );
  }
  validateStyleKeys(
    anchor,
    ["key", "type", "edge"] as const,
    label,
    adapterId,
    sourceKey,
  );
  return Object.freeze({
    key: anchor.key,
    type: anchor.type,
    edge: anchor.edge,
  });
}

function atomVisualSelectionFields(
  selection: CanvasNodeBoundaryAnchor | undefined,
  adapterId: string,
  sourceKey: string,
  partIndex: number,
): { readonly selection?: CanvasNodeBoundaryAnchor } {
  if (selection === undefined) {
    return Object.freeze({});
  }
  const owner = $getNodeByKey(sourceKey);
  if (owner === null) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "atom visual selection owner must be a current Lexical node",
    );
  }
  return Object.freeze({
    selection: freezeNodeBoundaryAnchor(
      selection,
      owner,
      adapterId,
      sourceKey,
      `atom visual segment ${partIndex} selection`,
    ),
  });
}

function atomVisualInteractionFields(
  interaction: CanvasInteraction | undefined,
  interactionId: string | undefined,
  adapterId: string,
  sourceKey: string,
  partIndex: number,
): {
  readonly interaction?: CanvasInteraction;
  readonly interactionId?: string;
} {
  if (interaction === undefined) {
    if (interactionId !== undefined) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        `atom visual segment ${partIndex} interactionId requires an interaction`,
      );
    }
    return Object.freeze({});
  }
  if (
    interactionId !== undefined &&
    (typeof interactionId !== "string" ||
      interactionId.length === 0 ||
      /[\r\n]/u.test(interactionId))
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `atom visual segment ${partIndex} interactionId must be a non-empty single-line string up to 128 characters`,
    );
  }
  return Object.freeze({
    interaction: freezeInteraction(interaction, adapterId, sourceKey),
    ...(interactionId === undefined ? {} : { interactionId }),
  });
}

export const ATOM_VISUAL_SNAPSHOT_HOOKS = Object.freeze({
  snapshotSelection: atomVisualSelectionFields,
  snapshotInteraction: atomVisualInteractionFields,
}) satisfies CanvasAtomVisualSnapshotHooks;

export const ATOM_PROJECTION_SNAPSHOT_HOOKS = Object.freeze({
  visual: ATOM_VISUAL_SNAPSHOT_HOOKS,
  snapshotInteraction: freezeInteraction,
  snapshotDecorations: freezeInlineDecorations,
}) satisfies CanvasAtomProjectionSnapshotHooks;

export function freezeInteraction(
  interaction: CanvasInteraction,
  adapterId: string,
  ownerKey: string,
): CanvasInteraction {
  if (
    typeof interaction !== "object" ||
    interaction === null ||
    Array.isArray(interaction)
  ) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      "interaction must be an object",
    );
  }
  const allowedKeys =
    interaction.type === "dispatch-command"
      ? (["type", "command", "payload", "targetKey", "targetType"] as const)
      : interaction.type === "activate-command"
        ? (["type", "command", "context", "targetKey", "targetType"] as const)
        : null;
  if (allowedKeys === null) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      "interaction type must be dispatch-command or activate-command",
    );
  }
  validateStyleKeys(
    interaction,
    allowedKeys,
    `${interaction.type} interaction`,
    adapterId,
    ownerKey,
  );
  validateCanvasCommandToken(
    interaction.command,
    `${interaction.type} interaction command`,
    adapterId,
    ownerKey,
  );
  if (
    typeof interaction.targetKey !== "string" ||
    interaction.targetKey.length === 0 ||
    typeof interaction.targetType !== "string" ||
    interaction.targetType.length === 0
  ) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      "interaction targetKey and targetType must be non-empty strings",
    );
  }
  const owner = $getNodeByKey(ownerKey);
  const target = $getNodeByKey(interaction.targetKey);
  if (
    owner === null ||
    target === null ||
    !isNodeWithin(target, owner) ||
    target.getType() !== interaction.targetType
  ) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      "interaction target must name a current node inside the projection owner subtree with the exact targetType",
    );
  }
  if (interaction.type === "dispatch-command") {
    return Object.freeze({
      type: interaction.type,
      command: interaction.command,
      payload: snapshotInteractionPayload(
        interaction.payload,
        adapterId,
        ownerKey,
        "payload",
      ),
      targetKey: interaction.targetKey,
      targetType: interaction.targetType,
    });
  }
  return Object.freeze({
    type: interaction.type,
    command: interaction.command,
    context: snapshotInteractionPayload(
      interaction.context,
      adapterId,
      ownerKey,
      "context",
    ),
    targetKey: interaction.targetKey,
    targetType: interaction.targetType,
  });
}

export function freezeMarker(
  marker: CanvasMarker,
  adapterId: string,
  sourceKey: string,
): CanvasMarker {
  validateStyleKeys(
    marker,
    ["text", "width", "gap", "textStyle", "visual", "interaction"],
    "marker",
    adapterId,
    sourceKey,
  );
  validateSingleLineText(marker.text, "marker text", adapterId, sourceKey);
  validateOptionalNonNegativeFinite(
    marker.width,
    "marker width",
    adapterId,
    sourceKey,
  );
  validateOptionalNonNegativeFinite(
    marker.gap,
    "marker gap",
    adapterId,
    sourceKey,
  );
  if (
    marker.visual !== undefined &&
    marker.visual.fallbackText !== marker.text
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "marker visual fallbackText must equal marker text",
    );
  }
  if (
    marker.visual !== undefined &&
    marker.width !== undefined &&
    marker.width < marker.visual.width
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "marker width must contain the complete marker visual width",
    );
  }
  return Object.freeze({
    text: marker.text,
    ...(marker.width === undefined ? {} : { width: marker.width }),
    ...(marker.gap === undefined ? {} : { gap: marker.gap }),
    ...(marker.textStyle === undefined
      ? {}
      : {
          textStyle: freezeGlyphStyle(marker.textStyle, adapterId, sourceKey),
        }),
    ...(marker.visual === undefined
      ? {}
      : {
          visual: freezeAtomVectorVisual(
            marker.visual,
            0,
            adapterId,
            sourceKey,
            ATOM_VISUAL_SNAPSHOT_HOOKS,
          ),
        }),
    ...(marker.interaction === undefined
      ? {}
      : {
          interaction: freezeInteraction(
            marker.interaction,
            adapterId,
            sourceKey,
          ),
        }),
  });
}
