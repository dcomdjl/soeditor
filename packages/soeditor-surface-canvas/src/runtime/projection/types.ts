import type {
  ElementNode,
  Klass,
  LexicalCommand,
  LexicalNode,
  TextNode,
} from "lexical";
import type { CanvasInlineFocusSource } from "../../extension/inline-interaction.js";

import type {
  CanvasAtom,
  CanvasBlock,
  CanvasBlockContainer,
  CanvasBlockFloat,
  CanvasBlockGrid,
  CanvasBlockGridCell,
  CanvasBlockGridControlsConfig,
  CanvasBlockGridInteractionStyle,
  CanvasBlockGridResizeConfig,
  CanvasBlockGridSelectionPayload,
  CanvasBlockParagraphStyle,
  CanvasBoxStyle,
  CanvasChromeStyle,
  CanvasInlineChromeGeometry,
  CanvasInlineContainer,
  CanvasInlineContentStyle,
  CanvasInlineDecorations,
  CanvasInlineFormattingContext,
  CanvasMarker,
  CanvasNodeEditingMode,
  CanvasProjectionNode,
  CanvasProjectionVisibility,
  CanvasTextRun,
  CanvasTextStyle,
  CanvasTransientTextStyle,
  InlineOwnerNavigationRequest,
} from "@soeditor/render-kernel";

/** Live-node adapter bridge owned by the Canvas Surface, not Render Kernel. */
export interface CanvasProjectionContext {
  projectChildren(node: ElementNode): readonly CanvasProjectionNode[];
  text(
    node: TextNode,
    options?: { readonly paintStyle?: CanvasTextStyle },
  ): CanvasTextRun;
  inline(
    node: ElementNode,
    options?: {
      readonly children?: readonly CanvasProjectionNode[];
      readonly textStyle?: CanvasTextStyle;
      readonly contentTextStyle?: CanvasTextStyle;
      readonly contentPaintStyle?: CanvasChromeStyle;
      readonly contentChromeGeometry?: CanvasInlineChromeGeometry;
      readonly contentTransientStyle?: CanvasTransientTextStyle;
      readonly transientScope?: "owner";
      readonly contentCaret?: "prefer-inside";
      readonly contentNavigation?: "text";
      readonly compositionScope?: "owner";
      readonly decorations?: CanvasInlineDecorations;
      readonly visibility?: CanvasProjectionVisibility;
      readonly nodeSelection?: "whole";
      readonly ownerSelection?: "whole";
      readonly pointerSelection?: "content-nearest";
      readonly formattingContext?: CanvasInlineFormattingContext;
    },
  ): CanvasInlineContainer;
  block(
    node: ElementNode,
    options?: {
      readonly blockType?: string;
      readonly children?: readonly CanvasProjectionNode[];
      readonly leading?: CanvasMarker;
      readonly textStyle?: CanvasTextStyle;
      readonly paragraphStyle?: CanvasBlockParagraphStyle;
      readonly boxStyle?: CanvasBoxStyle;
      readonly visibility?: CanvasProjectionVisibility;
      readonly width?: number;
      readonly height?: number;
      readonly content?: CanvasInlineContentStyle;
    },
  ): CanvasBlock;
  blockContainer(
    node: ElementNode,
    options?: {
      readonly blockType?: string;
      readonly children?: readonly CanvasProjectionNode[];
      readonly boxStyle?: CanvasBoxStyle;
      readonly visibility?: CanvasProjectionVisibility;
      readonly width?: number;
      readonly widthFraction?: number;
      readonly alignment?: "start" | "center" | "end";
      readonly direction?: "ltr" | "rtl";
      readonly float?: CanvasBlockFloat;
    },
  ): CanvasBlockContainer;
  blockGrid(
    node: ElementNode,
    options: {
      readonly blockType?: string;
      readonly children?: readonly CanvasProjectionNode[];
      readonly columnWidths: readonly number[];
      readonly columnSizing?: CanvasBlockGrid["columnSizing"];
      readonly inlineOverflow?: CanvasBlockGrid["inlineOverflow"];
      readonly alignment?: CanvasBlockGrid["alignment"];
      readonly rowHeights: readonly number[];
      readonly rowFragmentation?: CanvasBlockGrid["rowFragmentation"];
      readonly continuationPrefixRows?: CanvasBlockGrid["continuationPrefixRows"];
      readonly cells: readonly CanvasBlockGridCell[];
      readonly cellPadding?: number;
      readonly lineHeight?: number;
      readonly borderColor?: string;
      readonly borderWidth?: number;
      readonly selectionCommand?: LexicalCommand<CanvasBlockGridSelectionPayload>;
      readonly controls?: CanvasBlockGridControlsConfig;
      readonly resize?: CanvasBlockGridResizeConfig;
      readonly interactionStyle?: CanvasBlockGridInteractionStyle;
      readonly forcedBreakBeforeRows?: CanvasBlockGrid["forcedBreakBeforeRows"];
    },
  ): CanvasBlockGrid;
  atom(
    node: LexicalNode,
    options?: Omit<CanvasAtom, "kind" | "key">,
  ): CanvasAtom;
}

export interface CanvasNodeAdapter<TNode extends LexicalNode> {
  readonly id: string;
  readonly node: Klass<TNode>;
  readonly editing: CanvasNodeEditingMode;
  readonly navigationCommand?: LexicalCommand<InlineOwnerNavigationRequest>;
  readonly focusSource?: CanvasInlineFocusSource;
  getEditingMode?(node: TNode): CanvasNodeEditingMode;
  project(node: TNode, context: CanvasProjectionContext): CanvasProjectionNode;
}

export type AnyCanvasNodeAdapter = CanvasNodeAdapter<LexicalNode>;

export interface CanvasBlockBoxStyleResolver<TNode extends ElementNode> {
  readonly id: string;
  readonly node: Klass<TNode>;
  resolve(node: TNode): CanvasBoxStyle | undefined;
}

export type AnyCanvasBlockBoxStyleResolver =
  CanvasBlockBoxStyleResolver<ElementNode>;
