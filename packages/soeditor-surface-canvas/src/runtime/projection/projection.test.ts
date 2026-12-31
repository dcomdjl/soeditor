import {
  $createHorizontalRuleNode,
  HorizontalRuleExtension,
  HorizontalRuleNode,
} from "@lexical/extension";
import {
  configExtension,
  defineExtension,
  getExtensionDependencyFromEditor,
} from "@lexical/extension";
import { afterEach, describe, expect, it } from "vitest";
import {
  $applyNodeReplacement,
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  ParagraphNode,
  TextNode,
  type LexicalEditor,
  type LexicalNode,
  type TextFormatType,
} from "lexical";
import { $createHeadingNode, $createQuoteNode } from "@lexical/rich-text";

import { createCanvasTestEditor as createEditor } from "../../testing.js";
import {
  CanvasSurfaceExtension,
  getCanvasSurfaceRegistry,
} from "../../extension/canvas-surface-extension.js";
import { defineCanvasNodeAdapter } from "../../extension/canvas-node-adapter.js";
import { attachTestSurface } from "../../testing.js";
import { RESOLVE_CANVAS_NODE_RECT_COMMAND } from "../../extension/inline-interaction.js";
import { hitTestLayout } from "@soeditor/render-kernel";
import type {
  CanvasActivationCommandPayload,
  CanvasBlockChild,
  CanvasBlockParagraphStyle,
  CanvasBlockGridControlsPayload,
  CanvasBlockGridResizePayload,
  CanvasBlockGridSelectionPayload,
  CanvasBoxStyle,
  CanvasChromeStyle,
  CanvasInlineChild,
  CanvasInteraction,
  CanvasMarker,
  CanvasTextStyle,
  CanvasTransientTextStyle,
} from "@soeditor/render-kernel";
import { layoutEditorState } from "../../testing/layout-editor-state.js";
import { setCollapsedSelectionFromBlockOffset } from "../selection/selection-writer.js";
import { readSelectionOffsets } from "../selection/selection-reader.js";
import { resolveVisualGeometry } from "../selection/selection-views.js";
import { navigateVisualSelection } from "../selection/navigation.js";
import { createDeterministicLayoutOptions } from "../layout/layout.test-support.js";
import { UnsupportedCanvasTextStyleError } from "../text-style.js";
import {
  CanvasAdapterProjectionError,
  projectEditorState,
} from "./project-editor-state.js";
import type { CanvasNodeAdapter, CanvasProjectionContext } from "./types.js";

type CanvasBlockGridOptions = Parameters<
  CanvasProjectionContext["blockGrid"]
>[1];

const solidBackground = (color: string) => ({
  background: { kind: "solid" as const, color },
});

const solidBorder = (color: string) => ({
  border: {
    paint: { kind: "solid" as const, color },
    width: 1,
    style: "solid" as const,
  },
});

const solidChrome = (
  backgroundColor: string,
  borderColor?: string,
): CanvasChromeStyle => ({
  ...solidBackground(backgroundColor),
  ...(borderColor === undefined ? {} : solidBorder(borderColor)),
});

function registerCanvasNodeAdapter<TNode extends LexicalNode>(
  editor: LexicalEditor,
  adapter: CanvasNodeAdapter<TNode>,
): () => void {
  return getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  ).output.registerNodeAdapter(adapter);
}

function projectEditorStateForTest(editor: LexicalEditor) {
  const canvas = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  );
  return projectEditorState(
    editor.getEditorState(),
    getCanvasSurfaceRegistry(editor)!,
    canvas.config.unsupportedNodePolicy,
  );
}

class UnsupportedTextNode extends TextNode {
  static getType(): string {
    return "unsupported-text-fixture";
  }

  static clone(node: UnsupportedTextNode): UnsupportedTextNode {
    return new UnsupportedTextNode(node.getTextContent(), node.getKey());
  }
}

class ReadonlyTextNode extends TextNode {
  static getType(): string {
    return "readonly-text-fixture";
  }

  static clone(node: ReadonlyTextNode): ReadonlyTextNode {
    return new ReadonlyTextNode(node.getTextContent(), node.getKey());
  }
}

class EditableContainerNode extends ParagraphNode {
  static getType(): string {
    return "editable-container-fixture";
  }

  static clone(node: EditableContainerNode): EditableContainerNode {
    return new EditableContainerNode(node.getKey());
  }
}

class RegisteredSameTypeTextNode extends TextNode {
  static getType(): string {
    return "same-type-class-fixture";
  }

  static clone(node: RegisteredSameTypeTextNode): RegisteredSameTypeTextNode {
    return new RegisteredSameTypeTextNode(node.getTextContent(), node.getKey());
  }
}

class ActualSameTypeTextNode extends TextNode {
  static getType(): string {
    return "same-type-class-fixture";
  }

  static clone(node: ActualSameTypeTextNode): ActualSameTypeTextNode {
    return new ActualSameTypeTextNode(node.getTextContent(), node.getKey());
  }
}

const UnsupportedNodeExtension = defineExtension({
  name: "fixture/unsupported-node",
  nodes: [UnsupportedTextNode],
});

const ReadonlyNodeExtension = defineExtension({
  name: "fixture/readonly-node",
  nodes: [ReadonlyTextNode],
});

const EditableContainerExtension = defineExtension({
  name: "fixture/editable-container-node",
  nodes: [EditableContainerNode],
});

const ActualSameTypeNodeExtension = defineExtension({
  name: "fixture/actual-same-type-node",
  nodes: [ActualSameTypeTextNode],
});

const ReadonlyTextAdapter = defineCanvasNodeAdapter({
  id: "fixture/ReadonlyTextNode",
  node: ReadonlyTextNode,
  editing: "readonly",
  project(node, context) {
    return context.text(node);
  },
});

const TransformedEditableTextAdapter = defineCanvasNodeAdapter({
  id: "fixture/TransformedEditableTextNode",
  node: UnsupportedTextNode,
  editing: "text",
  project(node) {
    return {
      kind: "text" as const,
      key: node.getKey(),
      text: `visual:${node.getTextContent()}`,
      format: node.getFormat(),
      style: node.getStyle(),
    };
  },
});

const DroppedTextStyleAdapter = defineCanvasNodeAdapter({
  id: "fixture/DroppedTextStyleNode",
  node: UnsupportedTextNode,
  editing: "text",
  project(node) {
    return {
      kind: "text" as const,
      key: node.getKey(),
      text: node.getTextContent(),
      format: 0,
      style: "",
    };
  },
});

const OmittingEditableContainerAdapter = defineCanvasNodeAdapter({
  id: "fixture/OmittingEditableContainerNode",
  node: EditableContainerNode,
  editing: "text",
  project(node, context) {
    return context.block(node, { children: [] });
  },
});

const ACTIVATE_ATOM_COMMAND = createCommand<{ readonly nodeKey: string }>(
  "fixture/ACTIVATE_ATOM_COMMAND",
);

const ACTIVATE_ATOM_AT_POINT_COMMAND = createCommand<
  CanvasActivationCommandPayload<{ readonly requestId: string }>
>("fixture/ACTIVATE_ATOM_AT_POINT_COMMAND");

const SELECT_BLOCK_GRID_COMMAND =
  createCommand<CanvasBlockGridSelectionPayload>(
    "fixture/SELECT_BLOCK_GRID_COMMAND",
  );
const RESIZE_BLOCK_GRID_COMMAND = createCommand<CanvasBlockGridResizePayload>(
  "fixture/RESIZE_BLOCK_GRID_COMMAND",
);
const CONTROL_BLOCK_GRID_COMMAND =
  createCommand<CanvasBlockGridControlsPayload>(
    "fixture/CONTROL_BLOCK_GRID_COMMAND",
  );

const InteractiveAtomAdapter = defineCanvasNodeAdapter({
  id: "fixture/InteractiveHorizontalRule",
  node: HorizontalRuleNode,
  editing: "atomic",
  project(node, context) {
    const nodeKey = node.getKey();
    return context.atom(node, {
      text: "HR",
      width: 48,
      height: 32,
      interaction: {
        type: "dispatch-command",
        command: ACTIVATE_ATOM_COMMAND,
        payload: { nodeKey },
        targetKey: nodeKey,
        targetType: HorizontalRuleNode.getType(),
      },
    });
  },
});

const PointActivatedAtomAdapter = defineCanvasNodeAdapter({
  id: "fixture/PointActivatedHorizontalRule",
  node: HorizontalRuleNode,
  editing: "atomic",
  project(node, context) {
    const nodeKey = node.getKey();
    return context.atom(node, {
      text: "Picker",
      width: 64,
      height: 32,
      interaction: {
        type: "activate-command",
        command: ACTIVATE_ATOM_AT_POINT_COMMAND,
        context: { requestId: "picker-request" },
        targetKey: nodeKey,
        targetType: HorizontalRuleNode.getType(),
      },
    });
  },
});

const VisualAtomAdapter = defineCanvasNodeAdapter({
  id: "fixture/VisualHorizontalRule",
  node: HorizontalRuleNode,
  editing: "atomic",
  project(node, context) {
    return context.atom(node, {
      visual: [
        { kind: "text", text: "Before" },
        {
          kind: "image",
          src: "/fixture/image.png",
          alt: "Fixture image",
          width: 48,
          height: 32,
          fit: "contain",
        },
        { kind: "text", text: "After" },
      ],
    });
  },
});

const FixedControlVisualAtomAdapter = defineCanvasNodeAdapter({
  id: "fixture/FixedControlVisualHorizontalRule",
  node: HorizontalRuleNode,
  editing: "atomic",
  project(node, context) {
    return context.atom(node, {
      visual: [
        {
          kind: "text",
          text: "\u00a0",
          fallbackText: "",
          width: 3,
        },
        {
          kind: "text",
          text: "✓",
          fallbackText: "☑",
          width: 16,
          height: 16,
          alignment: "center",
          textStyle: {
            color: "#ffffff",
          },
          paintStyle: {
            ...solidChrome("#2563eb", "#2563eb"),
            borderRadius: 4,
          },
        },
      ],
    });
  },
});

function $createUnsupportedTextNode(text: string): UnsupportedTextNode {
  return $applyNodeReplacement(new UnsupportedTextNode(text));
}

function $createReadonlyTextNode(text: string): ReadonlyTextNode {
  return $applyNodeReplacement(new ReadonlyTextNode(text));
}

function $createEditableContainerNode(): EditableContainerNode {
  return $applyNodeReplacement(new EditableContainerNode());
}

function $createBlockGridFixture(): {
  readonly grid: EditableContainerNode;
  readonly cells: readonly EditableContainerNode[];
} {
  const grid = $createEditableContainerNode();
  const cells: EditableContainerNode[] = [];
  for (let row = 0; row < 2; row += 1) {
    const rowNode = $createEditableContainerNode();
    for (let column = 0; column < 2; column += 1) {
      const cell = $createEditableContainerNode();
      cell.append(
        $createParagraphNode().append(
          $createTextNode(`cell ${row + 1}:${column + 1}`),
        ),
      );
      cells.push(cell);
      rowNode.append(cell);
    }
    grid.append(rowNode);
  }
  return { grid, cells };
}

function blockGridDescendantCells(
  grid: EditableContainerNode,
): readonly EditableContainerNode[] {
  return grid
    .getChildren()
    .flatMap((row) =>
      row instanceof EditableContainerNode
        ? row
            .getChildren()
            .filter(
              (cell): cell is EditableContainerNode =>
                cell instanceof EditableContainerNode,
            )
        : [],
    );
}

function validBlockGridOptions(
  cells: readonly EditableContainerNode[],
): CanvasBlockGridOptions {
  return {
    columnWidths: [80, 120],
    rowHeights: [24, 32],
    cells: cells.map((cell, index) => ({
      key: cell.getKey(),
      row: Math.floor(index / 2),
      column: index % 2,
      ...(index === 0
        ? {
            verticalAlign: "center" as const,
            textStyle: {
              fontWeight: "bold" as const,
            },
            chromeStyle: solidBackground("#f1f5f9"),
          }
        : {}),
    })),
    cellPadding: 8,
    lineHeight: 20,
    borderColor: "#cbd5e1",
    selectionCommand: SELECT_BLOCK_GRID_COMMAND,
    controls: {
      command: CONTROL_BLOCK_GRID_COMMAND,
      railSize: 10,
      railGap: 6,
      addButtonSize: 18,
      dragThreshold: 4,
      reorder: true,
      style: {
        railColor: " #cbd5e1 ",
        dividerColor: "#94a3b8",
        hoverColor: "rgba(37, 99, 235, 0.16)",
        activeColor: "#bfdbfe",
        activeBorderColor: "#60a5fa",
        dropTargetColor: "#2563eb",
        focusRingColor: "rgba(37, 99, 235, 0.2)",
        buttonBackgroundColor: "#ffffff",
        buttonBorderColor: "#93c5fd",
        buttonForegroundColor: "#2563eb",
      },
    },
    resize: {
      command: RESIZE_BLOCK_GRID_COMMAND,
      columns: {
        minimumSize: 40,
        maximumTotalSize: "available-inline-size",
      },
      rows: { minimumSize: 16 },
    },
    interactionStyle: {
      selectionBackgroundColor: " rgba(124, 58, 237, 0.24) ",
      resizeGuideColor: "#7c3aed",
    },
    forcedBreakBeforeRows: [1],
  };
}

function createBlockGridFixtureAdapter(
  options: (
    node: EditableContainerNode,
    cells: readonly EditableContainerNode[],
  ) => CanvasBlockGridOptions = (_node, cells) => validBlockGridOptions(cells),
  omitFirstCellChildren = false,
): CanvasNodeAdapter<EditableContainerNode> {
  return defineCanvasNodeAdapter({
    id: "fixture/BlockGridContainerNode",
    node: EditableContainerNode,
    editing: "children",
    project(node, context) {
      if (node.getParent()?.getType() === "root") {
        return context.blockGrid(
          node,
          options(node, blockGridDescendantCells(node)),
        );
      }
      const parent = node.getParent();
      const isFirstCell =
        omitFirstCellChildren &&
        parent instanceof EditableContainerNode &&
        parent.getParent() instanceof EditableContainerNode &&
        parent.getIndexWithinParent() === 0 &&
        node.getIndexWithinParent() === 0;
      return context.blockContainer(node, {
        ...(isFirstCell ? { children: [] } : {}),
      });
    },
  });
}

interface InvalidBlockGridFixture {
  readonly name: string;
  readonly expected: RegExp;
  createOptions(
    node: EditableContainerNode,
    cells: readonly EditableContainerNode[],
  ): CanvasBlockGridOptions;
}

const INVALID_BLOCK_GRID_FIXTURES: readonly InvalidBlockGridFixture[] = [
  {
    name: "non-positive column width",
    expected: /positive finite column widths/i,
    createOptions(_node, cells) {
      return { ...validBlockGridOptions(cells), columnWidths: [80, 0] };
    },
  },
  {
    name: "negative row height",
    expected: /non-negative finite row heights/i,
    createOptions(_node, cells) {
      return { ...validBlockGridOptions(cells), rowHeights: [24, -1] };
    },
  },
  {
    name: "fractional coordinate",
    expected: /coordinates and spans must be positive in-bounds integers/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 0 ? { ...cell, row: 0.5 } : cell,
        ),
      };
    },
  },
  {
    name: "zero span",
    expected: /coordinates and spans must be positive in-bounds integers/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 0 ? { ...cell, rowSpan: 0 } : cell,
        ),
      };
    },
  },
  {
    name: "duplicate cell key",
    expected: /cell keys must be unique/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 1 ? { ...cell, key: valid.cells[0]!.key } : cell,
        ),
      };
    },
  },
  {
    name: "duplicate cell start",
    expected: /cell start row 0, column 0 must be unique/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 1 ? { ...cell, row: 0, column: 0 } : cell,
        ),
      };
    },
  },
  {
    name: "out-of-bounds cell",
    expected: /coordinates and spans must be positive in-bounds integers/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 1 ? { ...cell, column: 2 } : cell,
        ),
      };
    },
  },
  {
    name: "overlapping cells",
    expected: /must not overlap at row 0, column 1/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 0 ? { ...cell, columnSpan: 2 } : cell,
        ),
      };
    },
  },
  {
    name: "incomplete track coverage",
    expected: /must cover every logical slot; covered 3 of 4/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return { ...valid, cells: valid.cells.slice(0, -1) };
    },
  },
  {
    name: "cell key outside descendant block containers",
    expected: /must reference a descendant block-container projection/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      const paragraphKey = cells[0]!.getFirstChildOrThrow().getKey();
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 0 ? { ...cell, key: paragraphKey } : cell,
        ),
      };
    },
  },
  {
    name: "invalid vertical alignment",
    expected: /verticalAlign must be start, center, or end/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 0
            ? {
                ...cell,
                verticalAlign: "baseline",
              }
            : cell,
        ) as CanvasBlockGridOptions["cells"],
      };
    },
  },
  {
    name: "cell text style containing chrome",
    expected: /glyph style has unsupported properties: backgroundColor/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 0
            ? { ...cell, textStyle: { backgroundColor: "#f1f5f9" } }
            : cell,
        ) as CanvasBlockGridOptions["cells"],
      };
    },
  },
  {
    name: "negative controls rail gap",
    expected: /controls railGap must be a non-negative finite/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        controls: { ...valid.controls!, railGap: -1 },
      };
    },
  },
  {
    name: "missing controls style color",
    expected: /controls style\.buttonForegroundColor must be a color string/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      const { buttonForegroundColor: _buttonForegroundColor, ...style } =
        valid.controls!.style;
      return {
        ...valid,
        controls: {
          ...valid.controls!,
          style,
        } as NonNullable<CanvasBlockGridOptions["controls"]>,
      };
    },
  },
  {
    name: "resize without an enabled axis",
    expected: /resize must enable columns, rows, or both/i,
    createOptions(_node, cells) {
      return {
        ...validBlockGridOptions(cells),
        resize: { command: RESIZE_BLOCK_GRID_COMMAND },
      };
    },
  },
  {
    name: "negative resize minimum",
    expected: /resize columns minimumSize must be a non-negative finite/i,
    createOptions(_node, cells) {
      return {
        ...validBlockGridOptions(cells),
        resize: {
          command: RESIZE_BLOCK_GRID_COMMAND,
          columns: { minimumSize: -1 },
        },
      };
    },
  },
  {
    name: "unsupported resize total constraint",
    expected: /resize columns maximumTotalSize must be available-inline-size/i,
    createOptions(_node, cells) {
      return {
        ...validBlockGridOptions(cells),
        resize: {
          command: RESIZE_BLOCK_GRID_COMMAND,
          columns: {
            minimumSize: 40,
            maximumTotalSize: "viewport" as "available-inline-size",
          },
        },
      };
    },
  },
  {
    name: "inline resize total constraint on rows",
    expected: /resize rows cannot use an inline-size total constraint/i,
    createOptions(_node, cells) {
      return {
        ...validBlockGridOptions(cells),
        resize: {
          command: RESIZE_BLOCK_GRID_COMMAND,
          rows: {
            minimumSize: 16,
            maximumTotalSize: "available-inline-size",
          },
        },
      };
    },
  },
  {
    name: "non-positive resize handle",
    expected: /resize handleSize must be a positive finite/i,
    createOptions(_node, cells) {
      return {
        ...validBlockGridOptions(cells),
        resize: {
          command: RESIZE_BLOCK_GRID_COMMAND,
          columns: { minimumSize: 0 },
          handleSize: 0,
        },
      };
    },
  },
  {
    name: "unsupported interaction color",
    expected: /interactionStyle\.selectionBackgroundColor is unsupported/i,
    createOptions(_node, cells) {
      return {
        ...validBlockGridOptions(cells),
        interactionStyle: {
          selectionBackgroundColor: "var(--product-selection)",
        },
      };
    },
  },
  {
    name: "invalid cell padding",
    expected: /cellPadding must be a non-negative finite number/i,
    createOptions(_node, cells) {
      return { ...validBlockGridOptions(cells), cellPadding: -1 };
    },
  },
  {
    name: "invalid line height",
    expected: /lineHeight must be a positive finite number/i,
    createOptions(_node, cells) {
      return { ...validBlockGridOptions(cells), lineHeight: 0 };
    },
  },
  {
    name: "empty border color",
    expected: /borderColor must not be empty/i,
    createOptions(_node, cells) {
      return { ...validBlockGridOptions(cells), borderColor: "   " };
    },
  },
  {
    name: "negative border width",
    expected: /borderWidth must be a non-negative finite number/i,
    createOptions(_node, cells) {
      return { ...validBlockGridOptions(cells), borderWidth: -1 };
    },
  },
  {
    name: "invalid cell fragmentation break policy",
    expected: /fragmentation breakInside must be auto or avoid/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 0
            ? { ...cell, fragmentation: { breakInside: "sometimes" } }
            : cell,
        ) as CanvasBlockGridOptions["cells"],
      };
    },
  },
  {
    name: "invalid cell fragmentation minimum units",
    expected: /fragmentation minimum units must be positive safe integers/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 0
            ? {
                ...cell,
                fragmentation: {
                  breakInside: "auto" as const,
                  minimumStartUnits: 0,
                },
              }
            : cell,
        ),
      };
    },
  },
  {
    name: "invalid cell fragmentation edges",
    expected: /fragmentEdges must declare paint or suppress/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells.map((cell, index) =>
          index === 0
            ? {
                ...cell,
                fragmentation: {
                  breakInside: "auto" as const,
                  fragmentEdges: {
                    blockStart: "paint" as const,
                    blockEnd: "inherit",
                  },
                },
              }
            : cell,
        ) as CanvasBlockGridOptions["cells"],
      };
    },
  },
  {
    name: "forced row break crossing a spanning cell",
    expected: /forced break before row 1 crosses a spanning cell/i,
    createOptions(_node, cells) {
      const valid = validBlockGridOptions(cells);
      return {
        ...valid,
        cells: valid.cells
          .filter((_, index) => index !== 2)
          .map((cell, index) => (index === 0 ? { ...cell, rowSpan: 2 } : cell)),
      };
    },
  },
  {
    name: "forced row breaks out of order",
    expected: /forcedBreakBeforeRows must be strictly increasing/i,
    createOptions(_node, cells) {
      return { ...validBlockGridOptions(cells), forcedBreakBeforeRows: [1, 1] };
    },
  },
  {
    name: "continuation prefix beyond the leading rows",
    expected: /continuation prefix must reference complete leading rows/i,
    createOptions(_node, cells) {
      return {
        ...validBlockGridOptions(cells),
        continuationPrefixRows: { startRow: 0, endRow: 3 },
      };
    },
  },
  {
    name: "continuation prefix extra property",
    expected: /continuation prefix has unsupported properties/i,
    createOptions(_node, cells) {
      return {
        ...validBlockGridOptions(cells),
        continuationPrefixRows: {
          id: "header",
          startRow: 0,
          endRow: 1,
        } as never,
      };
    },
  },
];

function $createActualSameTypeTextNode(text: string): ActualSameTypeTextNode {
  return $applyNodeReplacement(new ActualSameTypeTextNode(text));
}

const measureText = (text: string): number => text.length * 8;

function projectionLayoutOptions(
  contentWidth = 300,
  padding = 0,
  lineHeight = 20,
) {
  return createDeterministicLayoutOptions({
    contentWidth,
    padding,
    lineHeight,
    measureText,
  });
}

function stubCanvas2d(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(
    this: HTMLCanvasElement,
    id: string,
  ) {
    if (id !== "2d") {
      return null;
    }
    return {
      font: "",
      measureText: (text: string) => ({ width: text.length * 8 }),
      setTransform() {},
      clearRect() {},
      fillRect() {},
      fillText() {},
      drawImage() {},
      fillStyle: "",
      textBaseline: "top",
    } as unknown as CanvasRenderingContext2D;
  } as typeof HTMLCanvasElement.prototype.getContext;
  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

function connectedContainer(): HTMLDivElement {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: 320 });
  Object.defineProperty(container, "clientHeight", { value: 240 });
  document.body.appendChild(container);
  return container;
}

describe("Canvas node projection", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("projects built-in blocks, text styles, line breaks and source ranges", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const paragraph = $createParagraphNode();
        const bold = $createTextNode("bold");
        bold.toggleFormat("bold");
        bold.setStyle("color: red");
        paragraph.append(bold, $createLineBreakNode(), $createTextNode("tail"));
        root.append(paragraph);
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    const projection = projectEditorState(
      editor.getEditorState(),
      getCanvasSurfaceRegistry(editor)!,
      canvas.config.unsupportedNodePolicy,
    );
    expect(projection.children[0]).toMatchObject({
      kind: "block",
      blockType: "paragraph",
    });

    const layout = layoutEditorState(
      editor.getEditorState(),
      projectionLayoutOptions(),
      { registry: getCanvasSurfaceRegistry(editor)! },
    );
    expect(layout.blocks[0]!.text).toBe("bold\ntail");
    expect(layout.blocks[0]!.sourceRanges).toHaveLength(3);
    expect(
      layout.blocks[0]!.textRuns?.[0]?.textStyleLayers?.at(-1),
    ).toMatchObject({
      fontWeight: "bold",
      color: "red",
    });
  });

  it("preserves built-in block typography, alignment, and direction", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const heading = $createHeadingNode("h2");
        heading.setFormat("center");
        heading.setDirection("rtl");
        heading.append($createTextNode("عنوان"));
        const quote = $createQuoteNode();
        quote.append($createTextNode("quoted"));
        root.append(heading, quote);
      },
      { discrete: true },
    );

    const projection = projectEditorStateForTest(editor);
    expect(projection.children[0]).toMatchObject({
      kind: "block",
      blockType: "heading:h2",
      textStyle: { fontWeight: "bold", fontSizeScale: 1.5 },
      paragraphStyle: { textAlign: "center", textDirection: "rtl" },
    });
    expect(projection.children[1]).toMatchObject({
      kind: "block",
      blockType: "quote",
      textStyle: { fontStyle: "italic" },
    });
  });

  it("projects mapped Lexical formats and controlled persisted CSS", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const paragraph = $createParagraphNode();
        const text = $createTextNode("formatted");
        text.toggleFormat("highlight");
        text.setStyle("font-size: 150%");
        paragraph.append(text);
        root.append(paragraph);
      },
      { discrete: true },
    );

    const projection = projectEditorStateForTest(editor);
    expect(projection.children[0]).toMatchObject({
      kind: "block",
      children: [
        {
          kind: "text",
          paintStyle: {
            backgroundColor: "#ffff00",
            fontSizeScale: 1.5,
          },
        },
      ],
    });
  });

  it("projects code, subscript, and superscript formats with baseline-shifted SkParagraph formatting contexts", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const base = $createTextNode("x");
        const sup = $createTextNode("2");
        sup.toggleFormat("superscript");
        const mid = $createTextNode(" + H");
        const sub = $createTextNode("2");
        sub.toggleFormat("subscript");
        const code = $createTextNode("code()");
        code.toggleFormat("code");
        $getRoot()
          .clear()
          .append($createParagraphNode().append(base, sup, mid, sub, code));
      },
      { discrete: true },
    );

    const projection = projectEditorStateForTest(editor);
    expect(projection.children[0]).toMatchObject({
      kind: "block",
      children: [
        { kind: "text", text: "x" },
        {
          kind: "text",
          text: "2",
          paintStyle: { fontSizeScale: 0.75 },
          formattingContext: { verticalAlign: "super" },
        },
        { kind: "text", text: " + H" },
        {
          kind: "text",
          text: "2",
          paintStyle: { fontSizeScale: 0.75 },
          formattingContext: { verticalAlign: "sub" },
        },
        {
          kind: "text",
          text: "code()",
          paintStyle: {
            fontSizeScale: 0.875,
            backgroundColor: "rgba(15, 23, 42, 0.08)",
            fontFeatures: [{ tag: "tnum", value: 1 }],
          },
        },
      ],
    });

    const layout = layoutEditorState(
      editor.getEditorState(),
      projectionLayoutOptions(),
      { registry: getCanvasSurfaceRegistry(editor)! },
    );
    const contexts = layout.blocks[0]!.paragraph?.inlineContexts ?? [];
    expect(contexts).toHaveLength(2);
    expect(contexts[0]!.rect.y).toBeLessThan(contexts[1]!.rect.y);
  });

  it.each([
    "lowercase",
    "uppercase",
    "capitalize",
  ] as const satisfies readonly TextFormatType[])(
    "fails projection closed for the unmapped Lexical %s format",
    (format) => {
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      editor.update(
        () => {
          const text = $createTextNode("formatted");
          text.toggleFormat(format);
          $getRoot().clear().append($createParagraphNode().append(text));
        },
        { discrete: true },
      );

      let thrown: unknown;
      try {
        projectEditorStateForTest(editor);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(UnsupportedCanvasTextStyleError);
      expect(thrown).toMatchObject({
        code: "UNSUPPORTED_CANVAS_TEXT_STYLE",
        evidence: {
          kind: "format",
          formats: [format],
          unknownFormatBits: 0,
        },
      });
    },
  );

  it("fails projection closed for an unknown persisted CSS property", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("formatted");
        text.setStyle("custom-property: retained");
        $getRoot().clear().append($createParagraphNode().append(text));
      },
      { discrete: true },
    );

    let thrown: unknown;
    try {
      projectEditorStateForTest(editor);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(UnsupportedCanvasTextStyleError);
    expect(thrown).toMatchObject({
      code: "UNSUPPORTED_CANVAS_TEXT_STYLE",
      evidence: {
        kind: "property",
        property: "custom-property",
        value: "retained",
      },
    });
  });

  it.each([undefined, "owner"] as const)(
    "scopes inline transient feedback with scope %s",
    (transientScope) => {
      const ContentStyledInlineAdapter = defineCanvasNodeAdapter({
        id: "fixture/ContentStyledInlineNode",
        node: EditableContainerNode,
        editing: "text",
        project(node, context) {
          const source = node.getFirstChild();
          if (!$isTextNode(source)) {
            throw new Error("fixture inline requires a TextNode child");
          }
          const sourceKey = source.getKey();
          return context.inline(node, {
            children: context.projectChildren(node),
            textStyle: { color: "#0f172a" },
            contentPaintStyle: solidChrome("#f8fafc", "#cbd5e1"),
            contentChromeGeometry: "tight",
            ...(transientScope === undefined ? {} : { transientScope }),
            contentTransientStyle: {
              hover: solidBackground("#f1f5f9"),
              pressed: solidBackground("#e2e8f0"),
            },
            decorations: {
              before: [
                {
                  id: "open",
                  text: "[",
                  source: { key: sourceKey, offset: 0, type: "text" },
                },
              ],
              after: [
                {
                  id: "close",
                  text: "]",
                  source: {
                    key: sourceKey,
                    offset: source.getTextContentSize(),
                    type: "text",
                  },
                },
              ],
            },
          });
        },
      });
      const editor = createEditor({ extensions: [EditableContainerExtension] });
      cleanups.push(() => editor.dispose());
      cleanups.push(
        registerCanvasNodeAdapter(editor, ContentStyledInlineAdapter),
      );
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createEditableContainerNode().append($createTextNode("value")),
              ),
            );
        },
        { discrete: true },
      );

      const projection = projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        "error",
      );
      const paragraph = projection.children[0];
      if (paragraph?.kind !== "block") {
        throw new Error("expected a paragraph projection");
      }
      const inline = paragraph.children[0];
      expect(inline).toMatchObject({
        kind: "inline",
        textStyle: { color: "#0f172a" },
        contentPaintStyle: solidChrome("#f8fafc", "#cbd5e1"),
        contentChromeGeometry: "tight",
        contentTransientStyle: {
          hover: solidBackground("#f1f5f9"),
          pressed: solidBackground("#e2e8f0"),
        },
      });
      if (inline?.kind !== "inline") {
        throw new Error("expected an inline projection");
      }
      expect(Object.isFrozen(inline.contentPaintStyle)).toBe(true);
      expect(inline.transientScope).toBe(transientScope);
      expect(Object.isFrozen(inline.contentTransientStyle)).toBe(true);
      expect(Object.isFrozen(inline.contentTransientStyle?.hover)).toBe(true);

      const layout = layoutEditorState(
        editor.getEditorState(),
        projectionLayoutOptions(),
        { registry: getCanvasSurfaceRegistry(editor)! },
      );
      const block = layout.blocks[0]!;
      expect(block.text).toBe("[value]");
      expect(
        block.textRuns?.map(
          ({ start, end, textStyleLayers, chromeStyle, chromeGeometry }) => ({
            text: block.text.slice(start, end),
            textStyleLayers,
            chromeStyle,
            chromeGeometry,
          }),
        ),
      ).toEqual([
        {
          text: "[",
          textStyleLayers: [{ color: "#0f172a" }],
          chromeStyle: undefined,
          chromeGeometry: transientScope === "owner" ? "tight" : undefined,
        },
        {
          text: "value",
          textStyleLayers: [{ color: "#0f172a" }],
          chromeStyle: solidChrome("#f8fafc", "#cbd5e1"),
          chromeGeometry: "tight",
        },
        {
          text: "]",
          textStyleLayers: [{ color: "#0f172a" }],
          chromeStyle: undefined,
          chromeGeometry: transientScope === "owner" ? "tight" : undefined,
        },
      ]);
      expect(
        block.textRuns?.find(
          ({ start, end }) => block.text.slice(start, end) === "value",
        ),
      ).toMatchObject({
        transientKey: inline.key,
        transientStyle: {
          hover: solidBackground("#f1f5f9"),
          pressed: solidBackground("#e2e8f0"),
        },
      });
      expect(
        block.textRuns?.find(
          ({ start, end }) => block.text.slice(start, end) === "[",
        )?.transientKey,
      ).toBe(transientScope === "owner" ? inline.key : undefined);
      expect(hitTestLayout(layout, 16, 10)?.transientKey).toBe(inline.key);
    },
  );

  it("rejects an unknown inline content chrome geometry", () => {
    const InvalidInlineChromeGeometryAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidInlineChromeGeometryNode",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        return context.inline(node, {
          children: context.projectChildren(node),
          contentPaintStyle: solidBackground("#f8fafc"),
          contentChromeGeometry: "glyph-box" as never,
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, InvalidInlineChromeGeometryAdapter),
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(
              $createEditableContainerNode().append($createTextNode("value")),
            ),
          );
      },
      { discrete: true },
    );

    expect(() => projectEditorStateForTest(editor)).toThrow(
      /contentChromeGeometry must be line-box or tight/i,
    );
  });

  it("rejects an unknown inline content caret preference", () => {
    const InvalidInlineContentCaretAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidInlineContentCaretNode",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        return context.inline(node, {
          children: context.projectChildren(node),
          contentCaret: "outside" as never,
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, InvalidInlineContentCaretAdapter),
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(
              $createEditableContainerNode().append($createTextNode("value")),
            ),
          );
      },
      { discrete: true },
    );

    expect(() => projectEditorStateForTest(editor)).toThrow(
      /contentCaret must be prefer-inside/i,
    );
  });

  it("maps source-free inline adornments to the declared outer node boundary", () => {
    const BoundaryInlineAdapter = defineCanvasNodeAdapter({
      id: "fixture/BoundaryInlineNode",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        return context.inline(node, {
          children: context.projectChildren(node),
          contentCaret: "prefer-inside",
          decorations: {
            before: [
              {
                id: "prefix",
                text: "pre",
                source: {
                  key: node.getKey(),
                  type: "node-boundary",
                  edge: "before",
                },
                caret: {
                  start: "owner-before",
                  interior: "presentation-before",
                  end: "presentation-before",
                },
              },
              {
                id: "tag-open",
                text: "[",
                source: {
                  key: node.getKey(),
                  type: "node-boundary",
                  edge: "before",
                },
                caret: {
                  start: "presentation-before",
                  interior: "presentation-before",
                  end: "content-first",
                },
              },
            ],
            after: [
              {
                id: "tag-close",
                text: "]",
                source: {
                  key: node.getKey(),
                  type: "node-boundary",
                  edge: "after",
                },
                caret: {
                  start: "content-last",
                  interior: "presentation-after",
                  end: "presentation-after",
                },
              },
              {
                id: "suffix",
                text: "post",
                source: {
                  key: node.getKey(),
                  type: "node-boundary",
                  edge: "after",
                },
                caret: {
                  start: "presentation-after",
                  interior: "presentation-after",
                  end: "owner-after",
                },
              },
            ],
          },
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, BoundaryInlineAdapter));
    let paragraphKey = "";
    let fieldKey = "";
    let valueKey = "";
    editor.update(
      () => {
        const value = $createTextNode("value");
        const field = $createEditableContainerNode().append(value);
        fieldKey = field.getKey();
        valueKey = value.getKey();
        const paragraph = $createParagraphNode().append(field);
        paragraphKey = paragraph.getKey();
        $getRoot().clear().append(paragraph);
      },
      { discrete: true },
    );

    const layout = layoutEditorState(
      editor.getEditorState(),
      projectionLayoutOptions(),
      { registry: getCanvasSurfaceRegistry(editor)! },
    );
    const block = layout.blocks[0]!;
    const boundaryRanges = block.sourceRanges?.filter(
      (range) => range.mapping === "node-boundary",
    );
    const xAtCodeUnit = (offset: number, fraction: number): number => {
      const rect = block.paragraph?.selectionRects({
        start: offset,
        end: offset + 1,
      }).rects[0];
      if (rect === undefined || block.paragraphOrigin === undefined) {
        throw new Error("expected paragraph glyph geometry");
      }
      return block.paragraphOrigin.x + rect.x + rect.width * fraction;
    };
    expect(boundaryRanges).toHaveLength(4);
    expect(boundaryRanges).toMatchObject([
      { start: 0, end: 3, boundaryEdge: "before" },
      { start: 3, end: 4, boundaryEdge: "before" },
      { start: 9, end: 10, boundaryEdge: "after" },
      { start: 10, end: 14, boundaryEdge: "after" },
    ]);
    expect(block.inlineDecorationCaretRuns).toEqual([
      {
        ownerKey: expect.any(String),
        boundaryKey: expect.any(String),
        partId: "prefix",
        start: 0,
        end: 3,
        caret: {
          start: "owner-before",
          interior: "presentation-before",
          end: "presentation-before",
        },
      },
      {
        ownerKey: expect.any(String),
        boundaryKey: expect.any(String),
        partId: "tag-open",
        start: 3,
        end: 4,
        caret: {
          start: "presentation-before",
          interior: "presentation-before",
          end: "content-first",
        },
      },
      {
        ownerKey: expect.any(String),
        boundaryKey: expect.any(String),
        partId: "value-edge",
        start: 4,
        end: 9,
        caret: {
          start: "content-first",
          end: "content-last",
        },
      },
      {
        ownerKey: expect.any(String),
        boundaryKey: expect.any(String),
        partId: "tag-close",
        start: 9,
        end: 10,
        caret: {
          start: "content-last",
          interior: "presentation-after",
          end: "presentation-after",
        },
      },
      {
        ownerKey: expect.any(String),
        boundaryKey: expect.any(String),
        partId: "suffix",
        start: 10,
        end: 14,
        caret: {
          start: "presentation-after",
          interior: "presentation-after",
          end: "owner-after",
        },
      },
    ]);

    for (const [x, expectedOffset, expectedVisualOffset] of [
      [xAtCodeUnit(0, 0.25), 0, 0],
      [xAtCodeUnit(13, 0.75), 1, 14],
    ] as const) {
      const hit = hitTestLayout(layout, x, 5)!;
      expect(hit.selectionBehavior).toBeUndefined();
      expect(hit.inlineCaret?.action).toBe(
        expectedOffset === 0 ? "owner-before" : "owner-after",
      );
      setCollapsedSelectionFromBlockOffset(
        editor,
        block,
        hit.offset,
        hit.affinity,
        hit.boundary,
        undefined,
        hit.inlineCaret,
      );
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if ($isRangeSelection(selection)) {
          expect(selection.anchor).toMatchObject({
            key: paragraphKey,
            offset: expectedOffset,
            type: "element",
          });
        }
      });
      expect(readSelectionOffsets(editor, layout.blocks)).toEqual({
        anchor: { blockKey: block.key, offset: expectedVisualOffset },
        focus: { blockKey: block.key, offset: expectedVisualOffset },
        collapsed: true,
      });
    }

    expect(hitTestLayout(layout, xAtCodeUnit(2, 0.75), 5)).toMatchObject({
      offset: 3,
      affinity: "upstream",
      inlineCaret: {
        ownerKey: fieldKey,
        boundaryKey: fieldKey,
        partId: "prefix",
        localOffset: 3,
        affinity: "upstream",
        action: "presentation-before",
      },
    });
    expect(hitTestLayout(layout, xAtCodeUnit(3, 0.25), 5)).toMatchObject({
      offset: 3,
      affinity: "downstream",
      inlineCaret: {
        ownerKey: fieldKey,
        boundaryKey: fieldKey,
        partId: "tag-open",
        localOffset: 0,
        affinity: "downstream",
        action: "presentation-before",
      },
    });
    expect(hitTestLayout(layout, xAtCodeUnit(3, 0.75), 5)).toMatchObject({
      offset: 4,
      affinity: "downstream",
    });
    expect(hitTestLayout(layout, xAtCodeUnit(4, 0.25), 5)).toMatchObject({
      offset: 4,
      affinity: "downstream",
    });
    expect(hitTestLayout(layout, xAtCodeUnit(8, 0.75), 5)).toMatchObject({
      offset: 9,
      affinity: "upstream",
    });
    expect(hitTestLayout(layout, xAtCodeUnit(9, 0.25), 5)).toMatchObject({
      offset: 9,
      affinity: "upstream",
    });
    expect(hitTestLayout(layout, xAtCodeUnit(9, 0.75), 5)).toMatchObject({
      offset: 10,
      affinity: "upstream",
      inlineCaret: {
        ownerKey: fieldKey,
        boundaryKey: fieldKey,
        partId: "tag-close",
        localOffset: 1,
        affinity: "upstream",
        action: "presentation-after",
      },
    });
    expect(hitTestLayout(layout, xAtCodeUnit(11, 0.5), 5)).toMatchObject({
      inlineCaret: {
        ownerKey: fieldKey,
        boundaryKey: fieldKey,
        partId: "suffix",
        action: "presentation-after",
      },
    });

    const presentationHit = hitTestLayout(layout, xAtCodeUnit(1, 0.75), 5)!;
    expect(presentationHit).toMatchObject({
      offset: 2,
      inlineCaret: {
        ownerKey: fieldKey,
        boundaryKey: fieldKey,
        partId: "prefix",
        textLength: 3,
        localOffset: 2,
        affinity: "upstream",
        action: "presentation-before",
      },
    });
    setCollapsedSelectionFromBlockOffset(
      editor,
      block,
      presentationHit.offset,
      presentationHit.affinity,
      presentationHit.boundary,
      undefined,
      presentationHit.inlineCaret,
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.anchor).toMatchObject({
          key: paragraphKey,
          offset: 0,
          type: "element",
        });
      }
    });
    const presentationSelection = readSelectionOffsets(editor, layout.blocks);
    expect(presentationSelection).toEqual({
      anchor: {
        blockKey: block.key,
        offset: 2,
        presentationCaret: {
          ownerKey: fieldKey,
          boundaryKey: fieldKey,
          partId: "prefix",
          textLength: 3,
          localOffset: 2,
          affinity: "upstream",
          action: "presentation-before",
        },
      },
      focus: {
        blockKey: block.key,
        offset: 2,
        presentationCaret: {
          ownerKey: fieldKey,
          boundaryKey: fieldKey,
          partId: "prefix",
          textLength: 3,
          localOffset: 2,
          affinity: "upstream",
          action: "presentation-before",
        },
      },
      collapsed: true,
    });
    const rebuiltBlock = Object.freeze({ ...block });
    expect(readSelectionOffsets(editor, [rebuiltBlock])).toEqual({
      anchor: { blockKey: block.key, offset: 0 },
      focus: { blockKey: block.key, offset: 0 },
      collapsed: true,
    });

    let cascaded = false;
    const unregisterCascade = editor.registerUpdateListener(({ tags }) => {
      if (cascaded || !tags.has("fixture:presentation-cascade")) return;
      cascaded = true;
      editor.update(
        () => {
          const selection = $getSelection();
          if ($isRangeSelection(selection)) {
            selection.setStyle("font-weight: 700");
          }
        },
        { discrete: true },
      );
    });
    try {
      setCollapsedSelectionFromBlockOffset(
        editor,
        block,
        presentationHit.offset,
        presentationHit.affinity,
        presentationHit.boundary,
        "fixture:presentation-cascade",
        presentationHit.inlineCaret,
      );
    } finally {
      unregisterCascade();
    }
    expect(cascaded).toBe(true);
    // The exact presentation hint belongs to the first selection commit, not
    // to a listener-enqueued EditorState that happens to retain the same
    // canonical Lexical point.
    expect(readSelectionOffsets(editor, layout.blocks)).toEqual({
      anchor: { blockKey: block.key, offset: 0 },
      focus: { blockKey: block.key, offset: 0 },
      collapsed: true,
    });
    expect(resolveVisualGeometry(layout.blocks, presentationSelection)).toEqual(
      {
        selection: null,
        caretBlockKey: block.key,
        caretOffset: 2,
      },
    );

    for (const [x, expectedOffset] of [
      [xAtCodeUnit(3, 0.75), 0],
      [xAtCodeUnit(4, 0.25), 0],
      [xAtCodeUnit(8, 0.75), "value".length],
      [xAtCodeUnit(9, 0.25), "value".length],
    ] as const) {
      const hit = hitTestLayout(layout, x, 5)!;
      setCollapsedSelectionFromBlockOffset(
        editor,
        block,
        hit.offset,
        hit.affinity,
        hit.boundary,
        undefined,
        hit.inlineCaret,
      );
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if ($isRangeSelection(selection)) {
          expect(selection.anchor).toMatchObject({
            key: valueKey,
            offset: expectedOffset,
            type: "text",
          });
        }
      });
    }

    setCollapsedSelectionFromBlockOffset(
      editor,
      block,
      presentationHit.offset,
      presentationHit.affinity,
      presentationHit.boundary,
      undefined,
      presentationHit.inlineCaret,
    );
    let affinity = presentationHit.affinity;
    for (const expectedVisualOffset of [3, 4]) {
      const current = readSelectionOffsets(editor, layout.blocks);
      if (current === null) throw new Error("expected presentation selection");
      const moved = navigateVisualSelection(
        layout,
        current,
        "right",
        false,
        affinity,
      );
      if (moved === null) throw new Error("expected rightward caret move");
      affinity = moved.focusAffinity;
      if (expectedVisualOffset === 4) {
        expect(moved.focusInlineCaret).toMatchObject({
          partId: "tag-open",
          localOffset: 1,
          action: "content-first",
        });
        expect(moved.focus.presentationCaret).toBeUndefined();
      }
      setCollapsedSelectionFromBlockOffset(
        editor,
        block,
        moved.focus.offset,
        moved.focusAffinity,
        undefined,
        undefined,
        moved.focusInlineCaret,
      );
      expect(readSelectionOffsets(editor, layout.blocks)?.focus.offset).toBe(
        expectedVisualOffset,
      );
    }
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) {
        throw new Error("expected content-first RangeSelection");
      }
      expect(selection.focus).toMatchObject({
        key: valueKey,
        offset: 0,
        type: "text",
      });
    });

    const contentSelection = readSelectionOffsets(editor, layout.blocks);
    if (contentSelection === null) {
      throw new Error("expected source-backed content selection");
    }
    const movedBack = navigateVisualSelection(
      layout,
      contentSelection,
      "left",
      false,
      affinity,
    );
    if (movedBack === null) throw new Error("expected leftward caret move");
    expect(movedBack.focus).toMatchObject({
      blockKey: block.key,
      offset: 3,
      presentationCaret: {
        partId: "prefix",
        localOffset: 3,
        action: "presentation-before",
      },
    });
    expect(movedBack.focusInlineCaret).toEqual(
      movedBack.focus.presentationCaret,
    );
    setCollapsedSelectionFromBlockOffset(
      editor,
      block,
      movedBack.focus.offset,
      movedBack.focusAffinity,
      undefined,
      undefined,
      movedBack.focusInlineCaret,
    );
    expect(readSelectionOffsets(editor, layout.blocks)?.focus.offset).toBe(3);
  });

  it("prefers an opted-in bare inline's real content at both glyph edges", () => {
    const PreferInsideInlineAdapter = defineCanvasNodeAdapter({
      id: "fixture/PreferInsideInlineNode",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        return context.inline(node, {
          children: context.projectChildren(node),
          contentCaret: "prefer-inside",
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, PreferInsideInlineAdapter));
    let valueKey = "";
    editor.update(
      () => {
        const value = $createTextNode("value");
        valueKey = value.getKey();
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(
              $createTextNode("A"),
              $createEditableContainerNode().append(value),
              $createTextNode("B"),
            ),
          );
      },
      { discrete: true },
    );

    const layout = layoutEditorState(
      editor.getEditorState(),
      projectionLayoutOptions(),
      { registry: getCanvasSurfaceRegistry(editor)! },
    );
    const block = layout.blocks[0]!;
    const xAtCodeUnit = (offset: number, fraction: number): number => {
      const rect = block.paragraph?.selectionRects({
        start: offset,
        end: offset + 1,
      }).rects[0];
      if (rect === undefined || block.paragraphOrigin === undefined) {
        throw new Error("expected paragraph glyph geometry");
      }
      return block.paragraphOrigin.x + rect.x + rect.width * fraction;
    };
    expect(block.inlineContentCaretRuns).toEqual([
      { key: expect.any(String), start: 1, end: 6, preference: "inside" },
    ]);

    for (const [x, expectedOffset, expectedAffinity] of [
      [xAtCodeUnit(1, 0.25), 0, "downstream"],
      [xAtCodeUnit(5, 0.75), "value".length, "upstream"],
    ] as const) {
      const hit = hitTestLayout(layout, x, 5)!;
      expect(hit.affinity).toBe(expectedAffinity);
      setCollapsedSelectionFromBlockOffset(
        editor,
        block,
        hit.offset,
        hit.affinity,
      );
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if ($isRangeSelection(selection)) {
          expect(selection.anchor).toMatchObject({
            key: valueKey,
            offset: expectedOffset,
            type: "text",
          });
        }
      });
    }
  });

  it("rejects an adapter whose class does not match the registered same-type node", () => {
    const editor = createEditor({ extensions: [ActualSameTypeNodeExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(
        editor,
        defineCanvasNodeAdapter({
          id: "fixture/RegisteredSameTypeTextNode",
          node: RegisteredSameTypeTextNode,
          editing: "text",
          project(node, context) {
            return context.text(node);
          },
        }),
      ),
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(
              $createActualSameTypeTextNode("actual"),
            ),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(
      /registered class RegisteredSameTypeTextNode.*incompatible class ActualSameTypeTextNode/i,
    );
  });

  it.each(["token", "segmented"] as const)(
    "rejects non-empty %s TextNode projections",
    (mode) => {
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createTextNode("source").setMode(mode),
              ),
            );
        },
        { discrete: true },
      );
      const canvas = getExtensionDependencyFromEditor(
        editor,
        CanvasSurfaceExtension,
      );

      expect(() =>
        projectEditorState(
          editor.getEditorState(),
          getCanvasSurfaceRegistry(editor)!,
          canvas.config.unsupportedNodePolicy,
        ),
      ).toThrow(new RegExp(`TextNode mode ${mode}.*only normal`, "i"));
    },
  );

  it("accepts an empty segmented TextNode as a source-preserving caret anchor", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("").setMode("segmented");
        $getRoot().clear().append($createParagraphNode().append(text));
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    expect(
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ).children[0],
    ).toMatchObject({
      kind: "block",
      children: [{ kind: "text", text: "" }],
    });
  });

  it("fails the Canvas surface for an unsupported node by default", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor({ extensions: [UnsupportedNodeExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const paragraph = $createParagraphNode();
        paragraph.append($createUnsupportedTextNode("secret"));
        root.append(paragraph);
        paragraph.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });

    await expect(surface.ready).rejects.toMatchObject({
      message: "Canvas does not support a document node",
      diagnosticCode: "UNSUPPORTED_CANVAS_NODE",
      stage: "projection",
      capability: "canvas-node-adapter",
      details: expect.objectContaining({
        nodeType: "unsupported-text-fixture",
      }),
    });
    expect(surface.getDiagnostics()).toEqual([
      expect.objectContaining({
        code: "SURFACE_FAILED",
        message: "Canvas does not support a document node",
        diagnosticCode: "UNSUPPORTED_CANVAS_NODE",
        stage: "projection",
        capability: "canvas-node-adapter",
        nodeType: "unsupported-text-fixture",
      }),
    ]);
    expect(JSON.stringify(surface.getDiagnostics())).not.toContain("secret");
    expect(container.childNodes).toHaveLength(0);
  });

  it("rejects transformed editable text that would corrupt source offsets", () => {
    const editor = createEditor({ extensions: [UnsupportedNodeExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, TransformedEditableTextAdapter),
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createUnsupportedTextNode("source")),
          );
      },
      { discrete: true },
    );

    expect(() =>
      layoutEditorState(editor.getEditorState(), projectionLayoutOptions(), {
        registry: getCanvasSurfaceRegistry(editor)!,
      }),
    ).toThrow(/preserve exact TextNode content/i);
  });

  it("rejects editable text adapters that drop source format/style metadata", () => {
    const editor = createEditor({ extensions: [UnsupportedNodeExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, DroppedTextStyleAdapter));
    editor.update(
      () => {
        const text = $createUnsupportedTextNode("source");
        text.setFormat("bold");
        text.setStyle("color: red");
        $getRoot().clear().append($createParagraphNode().append(text));
      },
      { discrete: true },
    );

    expect(() =>
      layoutEditorState(editor.getEditorState(), projectionLayoutOptions(), {
        registry: getCanvasSurfaceRegistry(editor)!,
      }),
    ).toThrow(/preserve exact TextNode format\/style metadata/i);
  });

  it("rejects editable Element projections that omit source descendants", () => {
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, OmittingEditableContainerAdapter),
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append($createTextNode("source")),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/preserve every terminal source node exactly once/i);
  });

  it("rejects block children inside an inline projection", () => {
    const InvalidInlineAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidInlineContainerNode",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        return context.inline(node, {
          // Simulate an untyped JavaScript adapter violating the public
          // projection grammar. Runtime validation must still fail closed.
          children: context.projectChildren(
            node,
          ) as unknown as readonly CanvasInlineChild[],
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, InvalidInlineAdapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append(
              $createParagraphNode().append($createTextNode("nested")),
            ),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    let thrown: unknown;
    try {
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CanvasAdapterProjectionError);
    expect(thrown).toMatchObject({
      code: "INVALID_CANVAS_ADAPTER_PROJECTION",
      adapterId: "fixture/InvalidInlineContainerNode",
    });
    expect((thrown as Error).message).toMatch(
      /inline projection .* cannot contain block child/i,
    );
  });

  it("publishes safe adapter and source identity for invalid projection DTOs", async () => {
    cleanups.push(stubCanvas2d());
    const InvalidGeometryAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidGeometryDiagnostic",
      node: EditableContainerNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, { width: Number.NaN, height: 18 });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, InvalidGeometryAdapter));
    let nodeKey = "";
    editor.update(
      () => {
        const node = $createEditableContainerNode();
        nodeKey = node.getKey();
        $getRoot().clear().append(node);
      },
      { discrete: true },
    );
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container: connectedContainer(),
    });
    cleanups.push(() => surface.dispose());

    await expect(surface.ready).rejects.toMatchObject({
      message: "A Canvas node adapter returned an invalid projection",
      diagnosticCode: "INVALID_CANVAS_ADAPTER_PROJECTION",
      stage: "projection",
      capability: "canvas-node-adapter-projection",
      details: {
        adapterId: "fixture/InvalidGeometryDiagnostic",
        nodeKey,
      },
    });
    expect(surface.getDiagnostics()).toEqual([
      expect.objectContaining({
        code: "SURFACE_FAILED",
        diagnosticCode: "INVALID_CANVAS_ADAPTER_PROJECTION",
        stage: "projection",
        capability: "canvas-node-adapter-projection",
        adapterId: "fixture/InvalidGeometryDiagnostic",
        nodeKey,
      }),
    ]);
  });

  it("rejects inline content placed after nested block content", () => {
    const ReorderingBlockAdapter = defineCanvasNodeAdapter({
      id: "fixture/ReorderingBlockContainerNode",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        return context.block(node, {
          // The layout model owns one inline prefix followed by nested blocks.
          // An untyped adapter must not make layout silently reorder this.
          children: context.projectChildren(
            node,
          ) as unknown as readonly CanvasBlockChild[],
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, ReorderingBlockAdapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append(
              $createParagraphNode().append($createTextNode("nested")),
              $createTextNode("tail"),
            ),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/cannot place inline child .* after nested block content/i);
  });

  it("rejects the removed SkParagraph rounding-hack paragraph option", () => {
    const RoundingHackAdapter = defineCanvasNodeAdapter({
      id: "fixture/RoundingHackBlockNode",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        return context.block(node, {
          // The backend always lays out with CSS-like fractional widths.
          paragraphStyle: {
            applyRoundingHack: true,
          } as unknown as CanvasBlockParagraphStyle,
          children: context.projectChildren(node),
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, RoundingHackAdapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createEditableContainerNode().append($createTextNode("x")));
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    let thrown: unknown;
    try {
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CanvasAdapterProjectionError);
    expect(thrown).toMatchObject({
      code: "INVALID_CANVAS_ADAPTER_PROJECTION",
      adapterId: "fixture/RoundingHackBlockNode",
    });
  });

  it("rejects a parent adapter that calls context.atom for a child node", () => {
    const ParentAtomizingAdapter = defineCanvasNodeAdapter({
      id: "fixture/ParentAtomizingContainerNode",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        const child = node.getFirstChild();
        if (child === null) {
          throw new Error("fixture requires a child");
        }
        return context.block(node, {
          children: [context.atom(child, { text: "bypassed child" })],
        });
      },
    });
    const editor = createEditor({
      extensions: [EditableContainerExtension, HorizontalRuleExtension],
    });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, ParentAtomizingAdapter),
      registerCanvasNodeAdapter(editor, InteractiveAtomAdapter),
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append($createHorizontalRuleNode()),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/context\.atom\(\).*current adapter invocation node/i);
  });
  it("rejects an extra owner-key atom that masquerades as projected content", () => {
    const OwnerDuplicateAdapter = defineCanvasNodeAdapter({
      id: "fixture/OwnerDuplicateContainerNode",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        return context.block(node, {
          children: [
            context.atom(node, { text: "FAKE" }),
            ...context.projectChildren(node),
          ],
        });
      },
    });
    const editor = createEditor({
      extensions: [EditableContainerExtension, HorizontalRuleExtension],
    });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, OwnerDuplicateAdapter),
      registerCanvasNodeAdapter(editor, InteractiveAtomAdapter),
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append($createHorizontalRuleNode()),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/projection owner key .* may only appear at the root/i);
  });

  it("rejects projection object reuse", () => {
    const ReusingContainerAdapter = defineCanvasNodeAdapter({
      id: "fixture/ReusingContainerNode",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        const child = context.projectChildren(node)[0];
        if (child === undefined) {
          throw new Error("fixture requires a projected child");
        }
        return context.block(node, { children: [child, child] });
      },
    });
    const editor = createEditor({
      extensions: [EditableContainerExtension, HorizontalRuleExtension],
    });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, ReusingContainerAdapter),
      registerCanvasNodeAdapter(editor, InteractiveAtomAdapter),
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append($createHorizontalRuleNode()),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/projection object .* is reused or creates a cycle/i);
  });

  it("projects children through their adapters and aggregates their capabilities", () => {
    let horizontalRuleProjectionCalls = 0;
    let horizontalRuleKey = "";
    const DelegatingContainerAdapter = defineCanvasNodeAdapter({
      id: "fixture/DelegatingContainerNode",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        return context.block(node, {
          children: context.projectChildren(node),
        });
      },
    });
    const CountingHorizontalRuleAdapter = defineCanvasNodeAdapter({
      id: "fixture/CountingHorizontalRuleNode",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        horizontalRuleProjectionCalls += 1;
        return context.atom(node, { text: "HR" });
      },
    });
    const editor = createEditor({
      extensions: [EditableContainerExtension, HorizontalRuleExtension],
    });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, DelegatingContainerAdapter),
      registerCanvasNodeAdapter(editor, CountingHorizontalRuleAdapter),
    );
    editor.update(
      () => {
        const horizontalRule = $createHorizontalRuleNode();
        horizontalRuleKey = horizontalRule.getKey();
        $getRoot()
          .clear()
          .append($createEditableContainerNode().append(horizontalRule));
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    const projection = projectEditorState(
      editor.getEditorState(),
      getCanvasSurfaceRegistry(editor)!,
      canvas.config.unsupportedNodePolicy,
    );
    expect(horizontalRuleProjectionCalls).toBe(1);
    expect(projection.children[0]).toMatchObject({
      kind: "block",
      children: [{ kind: "atom", key: horizontalRuleKey }],
    });
    expect(projection.capabilities.ime).toBe("partial");
    expect(projection.imeUnsupportedNodeKeys).toContain(horizontalRuleKey);
  });

  it("delegates composite editability to child adapters without claiming parent IME", () => {
    let containerKey = "";
    let horizontalRuleKey = "";
    const DelegatingContainerAdapter = defineCanvasNodeAdapter({
      id: "fixture/ChildrenEditingContainerNode",
      node: EditableContainerNode,
      editing: "children",
      project(node, context) {
        return context.block(node, {
          children: context.projectChildren(node),
        });
      },
    });
    const AtomicChildAdapter = defineCanvasNodeAdapter({
      id: "fixture/ChildrenEditingHorizontalRuleNode",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, { text: "HR" });
      },
    });
    const editor = createEditor({
      extensions: [EditableContainerExtension, HorizontalRuleExtension],
    });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, DelegatingContainerAdapter),
      registerCanvasNodeAdapter(editor, AtomicChildAdapter),
    );
    editor.update(
      () => {
        const container = $createEditableContainerNode();
        const horizontalRule = $createHorizontalRuleNode();
        containerKey = container.getKey();
        horizontalRuleKey = horizontalRule.getKey();
        $getRoot().clear().append(container.append(horizontalRule));
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    const projection = projectEditorState(
      editor.getEditorState(),
      getCanvasSurfaceRegistry(editor)!,
      canvas.config.unsupportedNodePolicy,
    );

    expect(projection.capabilities).toMatchObject({
      editing: "editable",
      ime: "unsupported",
      readonlyNodeTypes: [],
      imeUnsupportedNodeTypes: [HorizontalRuleNode.getType()],
    });
    expect(projection.imeUnsupportedNodeKeys).toEqual([horizontalRuleKey]);
    expect(projection.imeUnsupportedNodeKeys).not.toContain(containerKey);
  });

  it("snapshots a source-backed block grid with editable terminal coverage", () => {
    const sourceColumnWidths = [80, 120];
    const sourceCells: Array<CanvasBlockGridOptions["cells"][number]> = [];
    const GridAdapter = createBlockGridFixtureAdapter((_node, cells) => {
      const options = validBlockGridOptions(cells);
      sourceCells.push(...options.cells);
      return {
        ...options,
        columnWidths: sourceColumnWidths,
        cells: sourceCells.map((cell, index) =>
          index < 2
            ? cell
            : {
                ...cell,
                fragmentation: {
                  breakInside: "auto" as const,
                },
              },
        ),
        continuationPrefixRows: { startRow: 0, endRow: 1 },
      };
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, GridAdapter));
    let gridKey = "";
    let cellKeys: readonly string[] = [];
    editor.update(
      () => {
        const fixture = $createBlockGridFixture();
        gridKey = fixture.grid.getKey();
        cellKeys = fixture.cells.map((cell) => cell.getKey());
        $getRoot().clear().append(fixture.grid);
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    const projection = projectEditorState(
      editor.getEditorState(),
      getCanvasSurfaceRegistry(editor)!,
      canvas.config.unsupportedNodePolicy,
    );
    const grid = projection.children[0];
    expect(grid).toMatchObject({
      kind: "block-grid",
      key: gridKey,
      blockType: EditableContainerNode.getType(),
      columnWidths: [80, 120],
      rowHeights: [24, 32],
      cells: [
        {
          key: cellKeys[0],
          row: 0,
          column: 0,
          verticalAlign: "center",
          textStyle: {
            fontWeight: "bold",
          },
          chromeStyle: solidBackground("#f1f5f9"),
        },
        { key: cellKeys[1], row: 0, column: 1 },
        {
          key: cellKeys[2],
          row: 1,
          column: 0,
          fragmentation: {
            breakInside: "auto",
            minimumStartUnits: 1,
            minimumEndUnits: 1,
            fragmentEdges: {
              blockStart: "paint",
              blockEnd: "paint",
            },
          },
        },
        {
          key: cellKeys[3],
          row: 1,
          column: 1,
          fragmentation: {
            breakInside: "auto",
            minimumStartUnits: 1,
            minimumEndUnits: 1,
            fragmentEdges: {
              blockStart: "paint",
              blockEnd: "paint",
            },
          },
        },
      ],
      selectionCommand: SELECT_BLOCK_GRID_COMMAND,
      controls: {
        command: CONTROL_BLOCK_GRID_COMMAND,
        railSize: 10,
        railGap: 6,
        addButtonSize: 18,
        dragThreshold: 4,
        reorder: true,
        style: {
          railColor: "#cbd5e1",
          dividerColor: "#94a3b8",
          hoverColor: "rgba(37, 99, 235, 0.16)",
          activeColor: "#bfdbfe",
          activeBorderColor: "#60a5fa",
          dropTargetColor: "#2563eb",
          focusRingColor: "rgba(37, 99, 235, 0.2)",
          buttonBackgroundColor: "#ffffff",
          buttonBorderColor: "#93c5fd",
          buttonForegroundColor: "#2563eb",
        },
      },
      resize: {
        command: RESIZE_BLOCK_GRID_COMMAND,
        columns: {
          minimumSize: 40,
          maximumTotalSize: "available-inline-size",
        },
        rows: { minimumSize: 16 },
        handleSize: 8,
      },
      interactionStyle: {
        selectionBackgroundColor: "rgba(124, 58, 237, 0.24)",
        resizeGuideColor: "#7c3aed",
      },
      forcedBreakBeforeRows: [1],
      continuationPrefixRows: { startRow: 0, endRow: 1 },
    });
    if (grid?.kind !== "block-grid") {
      throw new Error("expected a block-grid projection");
    }
    expect(grid.children).toHaveLength(2);
    expect(grid.children[0]).toMatchObject({
      kind: "block-container",
      children: [
        { kind: "block-container", key: cellKeys[0] },
        { kind: "block-container", key: cellKeys[1] },
      ],
    });
    expect(projection.capabilities).toMatchObject({
      editing: "editable",
      ime: "text",
      readonlyNodeTypes: [],
      imeUnsupportedNodeTypes: [],
    });
    expect(Object.isFrozen(grid)).toBe(true);
    expect(Object.isFrozen(grid.children)).toBe(true);
    expect(Object.isFrozen(grid.columnWidths)).toBe(true);
    expect(Object.isFrozen(grid.rowHeights)).toBe(true);
    expect(Object.isFrozen(grid.cells)).toBe(true);
    expect(Object.isFrozen(grid.cells[0])).toBe(true);
    expect(Object.isFrozen(grid.cells[0]!.textStyle)).toBe(true);
    expect(Object.isFrozen(grid.cells[0]!.chromeStyle)).toBe(true);
    expect(Object.isFrozen(grid.cells[2]!.fragmentation)).toBe(true);
    expect(Object.isFrozen(grid.cells[2]!.fragmentation?.fragmentEdges)).toBe(
      true,
    );
    expect(Object.isFrozen(grid.resize)).toBe(true);
    expect(Object.isFrozen(grid.resize?.columns)).toBe(true);
    expect(Object.isFrozen(grid.resize?.rows)).toBe(true);
    expect(Object.isFrozen(grid.interactionStyle)).toBe(true);
    expect(Object.isFrozen(grid.controls)).toBe(true);
    expect(Object.isFrozen(grid.controls?.style)).toBe(true);
    expect(Object.isFrozen(grid.forcedBreakBeforeRows)).toBe(true);
    expect(Object.isFrozen(grid.continuationPrefixRows)).toBe(true);
    expect(grid.selectionCommand).toBe(SELECT_BLOCK_GRID_COMMAND);
    expect(grid.controls?.command).toBe(CONTROL_BLOCK_GRID_COMMAND);
    expect(grid.resize?.command).toBe(RESIZE_BLOCK_GRID_COMMAND);

    sourceColumnWidths[0] = 999;
    sourceCells[0] = { ...sourceCells[0]!, row: 1 };
    expect(grid.columnWidths).toEqual([80, 120]);
    expect(grid.cells[0]).toMatchObject({ row: 0, column: 0 });
  });

  it.each(INVALID_BLOCK_GRID_FIXTURES)(
    "rejects block-grid geometry with $name",
    ({ createOptions, expected }) => {
      const editor = createEditor({
        extensions: [EditableContainerExtension],
      });
      cleanups.push(() => editor.dispose());
      cleanups.push(
        registerCanvasNodeAdapter(
          editor,
          createBlockGridFixtureAdapter(createOptions),
        ),
      );
      editor.update(
        () => {
          $getRoot().clear().append($createBlockGridFixture().grid);
        },
        { discrete: true },
      );
      const canvas = getExtensionDependencyFromEditor(
        editor,
        CanvasSurfaceExtension,
      );

      expect(() =>
        projectEditorState(
          editor.getEditorState(),
          getCanvasSurfaceRegistry(editor)!,
          canvas.config.unsupportedNodePolicy,
        ),
      ).toThrow(expected);
    },
  );

  it("rejects a block grid whose editable cell drops a terminal source", () => {
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(
        editor,
        createBlockGridFixtureAdapter(undefined, true),
      ),
    );
    editor.update(
      () => {
        $getRoot().clear().append($createBlockGridFixture().grid);
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/preserve every terminal source node exactly once/i);
  });

  it("rejects children-editing adapters that hide descendants behind an atom", () => {
    const InvalidChildrenAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidChildrenEditingContainerNode",
      node: EditableContainerNode,
      editing: "children",
      project(node, context) {
        return context.atom(node, { text: "invalid" });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, InvalidChildrenAdapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append($createTextNode("source")),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/editing "children" requires a recursive container projection/i);
  });

  it("rejects children-editing containers that omit their source descendants", () => {
    const OmittingChildrenAdapter = defineCanvasNodeAdapter({
      id: "fixture/OmittingChildrenEditingContainerNode",
      node: EditableContainerNode,
      editing: "children",
      project(node, context) {
        return context.block(node, { children: [] });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, OmittingChildrenAdapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append($createTextNode("source")),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/preserve every terminal source node exactly once/i);
  });

  it("treats an opaque child projection as the source span for its subtree", () => {
    const AtomicContainerAdapter = defineCanvasNodeAdapter({
      id: "fixture/AtomicContainerNode",
      node: EditableContainerNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, { text: "widget" });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    const unregister = registerCanvasNodeAdapter(
      editor,
      AtomicContainerAdapter,
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(
              $createEditableContainerNode().append(
                $createTextNode("opaque source"),
              ),
            ),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).not.toThrow();

    unregister();
    const readonlyProjection = projectEditorState(
      editor.getEditorState(),
      getCanvasSurfaceRegistry(editor)!,
      "readonly-diagnostic",
    );
    expect(readonlyProjection.capabilities.editing).toBe("partial");
    expect(readonlyProjection.unsupportedNodes).toMatchObject([
      { nodeType: EditableContainerNode.getType() },
    ]);
    expect(readonlyProjection.readonlyNodeKeys).toEqual([
      readonlyProjection.unsupportedNodes[0]!.nodeKey,
    ]);
  });

  it("snapshots data-only interaction payloads and rejects invalid atom geometry", () => {
    const payload = JSON.parse(
      '{"nodeKey":"original","nested":{"enabled":true},"__proto__":{"polluted":true}}',
    ) as {
      nodeKey: string;
      nested: { enabled: boolean };
      __proto__: { polluted: boolean };
    };
    const gradientStops = [
      { offset: 0, color: "#0ea5e9" },
      { offset: 1, color: "#22c55e" },
    ];
    const textShadows = [
      {
        color: "rgba(0, 0, 0, 0.25)",
        offsetX: 1,
        offsetY: 2,
        blurRadius: 3,
      },
    ];
    const SnapshotAtomAdapter = defineCanvasNodeAdapter({
      id: "fixture/SnapshotHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          text: "HR",
          textStyle: {
            color: "#6b7280",
            textDecorations: ["underline", "overline"],
            textDecorationColor: "#dc2626",
            textDecorationStyle: "dashed",
            textDecorationThickness: 1,
            letterSpacing: 0.5,
            fontFeatures: [{ tag: "liga", value: 0 }],
            textShadows,
          },
          paintStyle: {
            ...solidBorder("#dc2626"),
            background: {
              kind: "linear-gradient",
              from: { x: 0, y: 0 },
              to: { x: 1, y: 0 },
              stops: gradientStops,
            },
            borderRadius: {
              topLeft: 2,
              topRight: 4,
              bottomRight: 6,
              bottomLeft: 8,
            },
            boxShadows: [
              {
                color: "rgba(0, 0, 0, 0.2)",
                offsetX: 0,
                offsetY: 2,
                blurRadius: 4,
              },
            ],
            opacity: 0.9,
          },
          interaction: {
            type: "dispatch-command",
            command: ACTIVATE_ATOM_COMMAND,
            payload,
            targetKey: node.getKey(),
            targetType: HorizontalRuleNode.getType(),
          },
        });
      },
    });
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, SnapshotAtomAdapter));
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );
    const projection = projectEditorState(
      editor.getEditorState(),
      getCanvasSurfaceRegistry(editor)!,
      canvas.config.unsupportedNodePolicy,
    );
    payload.nodeKey = "mutated";
    payload.nested.enabled = false;
    gradientStops[0]!.color = "#ef4444";
    textShadows[0]!.offsetX = 99;
    const atom = projection.children[0];
    expect(atom?.kind).toBe("atom");
    if (atom?.kind === "atom") {
      const interaction = atom.interaction;
      if (interaction?.type !== "dispatch-command") {
        throw new Error("expected a dispatch-command interaction");
      }
      expect(atom.textStyle).toEqual({
        color: "#6b7280",
        textDecorations: ["underline", "overline"],
        textDecorationColor: "#dc2626",
        textDecorationStyle: "dashed",
        textDecorationThickness: 1,
        letterSpacing: 0.5,
        fontFeatures: [{ tag: "liga", value: 0 }],
        textShadows: [
          {
            color: "rgba(0, 0, 0, 0.25)",
            offsetX: 1,
            offsetY: 2,
            blurRadius: 3,
          },
        ],
      });
      expect(atom.paintStyle).toEqual({
        border: {
          paint: { kind: "solid", color: "#dc2626" },
          width: 1,
          style: "solid",
        },
        background: {
          kind: "linear-gradient",
          from: { x: 0, y: 0 },
          to: { x: 1, y: 0 },
          stops: [
            { offset: 0, color: "#0ea5e9" },
            { offset: 1, color: "#22c55e" },
          ],
        },
        borderRadius: {
          topLeft: 2,
          topRight: 4,
          bottomRight: 6,
          bottomLeft: 8,
        },
        boxShadows: [
          {
            color: "rgba(0, 0, 0, 0.2)",
            offsetX: 0,
            offsetY: 2,
            blurRadius: 4,
          },
        ],
        opacity: 0.9,
      });
      expect(Object.isFrozen(atom.textStyle)).toBe(true);
      expect(Object.isFrozen(atom.paintStyle)).toBe(true);
      expect(Object.isFrozen(atom.textStyle?.textDecorations)).toBe(true);
      expect(Object.isFrozen(atom.textStyle?.fontFeatures?.[0])).toBe(true);
      expect(Object.isFrozen(atom.textStyle?.textShadows?.[0])).toBe(true);
      expect(
        Object.isFrozen(
          atom.paintStyle?.background?.kind === "linear-gradient"
            ? atom.paintStyle.background.stops
            : undefined,
        ),
      ).toBe(true);
      expect(Object.isFrozen(atom.paintStyle?.borderRadius)).toBe(true);
      expect(Object.isFrozen(atom.paintStyle?.boxShadows?.[0])).toBe(true);
      expect(interaction.payload).toMatchObject({
        nodeKey: "original",
        nested: { enabled: true },
      });
      expect(Object.isFrozen(interaction.payload)).toBe(true);
      expect(Object.getPrototypeOf(interaction.payload)).toBe(Object.prototype);
      expect(
        Object.prototype.hasOwnProperty.call(interaction.payload, "__proto__"),
      ).toBe(true);
      expect(
        Object.getOwnPropertyDescriptor(interaction.payload, "__proto__")
          ?.value,
      ).toEqual({ polluted: true });
      expect(
        Object.isFrozen((interaction.payload as { nested: object }).nested),
      ).toBe(true);
    }

    const InvalidGeometryAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidGeometryHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, { width: Number.POSITIVE_INFINITY });
      },
    });
    cleanups.pop()!();
    cleanups.push(registerCanvasNodeAdapter(editor, InvalidGeometryAdapter));
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/atom width must be a non-negative finite number/i);

    cleanups.pop()!();
    const RemovedChromeShorthandAdapter = defineCanvasNodeAdapter({
      id: "fixture/RemovedChromeShorthandHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          text: "HR",
          paintStyle: {
            backgroundColor: "#ffffff",
          } as unknown as CanvasChromeStyle,
        });
      },
    });
    cleanups.push(
      registerCanvasNodeAdapter(editor, RemovedChromeShorthandAdapter),
    );
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/chrome style has unsupported properties: backgroundColor/i);

    cleanups.pop()!();
    const CrossOwnedStyleAdapter = defineCanvasNodeAdapter({
      id: "fixture/CrossOwnedStyleHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          text: "HR",
          textStyle: {
            borderColor: "#cbd5e1",
          } as unknown as CanvasTextStyle,
          paintStyle: {
            color: "#0f172a",
          } as unknown as CanvasChromeStyle,
        });
      },
    });
    cleanups.push(registerCanvasNodeAdapter(editor, CrossOwnedStyleAdapter));
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/text style has unsupported properties: borderColor/i);

    cleanups.pop()!();
    const GlyphInChromeAdapter = defineCanvasNodeAdapter({
      id: "fixture/GlyphInChromeHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          text: "HR",
          paintStyle: {
            color: "#0f172a",
          } as unknown as CanvasChromeStyle,
        });
      },
    });
    cleanups.push(registerCanvasNodeAdapter(editor, GlyphInChromeAdapter));
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/chrome style has unsupported properties: color/i);

    cleanups.pop()!();
    const InvalidGradientAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidGradientHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          text: "HR",
          paintStyle: {
            background: {
              kind: "linear-gradient",
              from: { x: 0, y: 0 },
              to: { x: 1, y: 0 },
              stops: [
                { offset: 0.8, color: "#ffffff" },
                { offset: 0.2, color: "#000000" },
              ],
            },
          },
        });
      },
    });
    cleanups.push(registerCanvasNodeAdapter(editor, InvalidGradientAdapter));
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/gradient stop offsets must be finite, ordered/i);

    cleanups.pop()!();
    const MetricTransientAdapter = defineCanvasNodeAdapter({
      id: "fixture/MetricTransientHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          text: "HR",
          transientStyle: {
            hover: { fontSize: 20 },
          } as unknown as CanvasTransientTextStyle,
        });
      },
    });
    cleanups.push(registerCanvasNodeAdapter(editor, MetricTransientAdapter));
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/transient hover style is chrome-only/i);

    cleanups.pop()!();
    const GlyphTransientAdapter = defineCanvasNodeAdapter({
      id: "fixture/GlyphTransientHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          text: "HR",
          transientStyle: {
            hover: {
              color: "#dc2626",
              textDecoration: "underline",
            },
          } as unknown as CanvasTransientTextStyle,
        });
      },
    });
    cleanups.push(registerCanvasNodeAdapter(editor, GlyphTransientAdapter));
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/unsupported properties: color, textDecoration/i);

    cleanups.pop()!();
    const EmptyAtomTextAdapter = defineCanvasNodeAdapter({
      id: "fixture/EmptyAtomTextHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, { text: "", width: 48 });
      },
    });
    cleanups.push(registerCanvasNodeAdapter(editor, EmptyAtomTextAdapter));
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/atom text must be non-empty/i);

    cleanups.pop()!();
    const InvalidVisibilityAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidVisibilityHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          text: "HR",
          visibility: "collapsed" as never,
        });
      },
    });
    cleanups.push(registerCanvasNodeAdapter(editor, InvalidVisibilityAdapter));
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/atom visibility must be visible or hidden/i);
  });

  it("rejects accessor payloads and runaway payload depth", () => {
    let accessorReads = 0;
    const nestedCommand = Object.defineProperty({}, "secret", {
      enumerable: true,
      get() {
        accessorReads += 1;
        return "must-not-run";
      },
    });
    const AccessorPayloadAdapter = defineCanvasNodeAdapter({
      id: "fixture/NestedCommandPayload",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          text: "HR",
          interaction: {
            type: "dispatch-command",
            command: ACTIVATE_ATOM_COMMAND,
            payload: { command: nestedCommand },
            targetKey: node.getKey(),
            targetType: node.getType(),
          } as never,
        });
      },
    });
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    let unregister = registerCanvasNodeAdapter(editor, AccessorPayloadAdapter);
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );
    expect(() => projectEditorStateForTest(editor)).toThrow(
      /data-only object without accessors/i,
    );
    expect(accessorReads).toBe(0);

    unregister();
    let deepPayload: unknown = true;
    for (let depth = 0; depth < 130; depth += 1) {
      deepPayload = { next: deepPayload };
    }
    const DeepPayloadAdapter = defineCanvasNodeAdapter({
      id: "fixture/DeepPayloadBudget",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          text: "HR",
          interaction: {
            type: "dispatch-command",
            command: ACTIVATE_ATOM_COMMAND,
            payload: deepPayload,
            targetKey: node.getKey(),
            targetType: node.getType(),
          } as never,
        });
      },
    });
    unregister = registerCanvasNodeAdapter(editor, DeepPayloadAdapter);
    expect(() => projectEditorStateForTest(editor)).toThrow(
      /data-depth budget exceeded/i,
    );
    unregister();
  });

  it("validates interaction DTOs and command identity before publishing projection", () => {
    const projectInteraction = (
      createInteraction: (nodeKey: string) => CanvasInteraction,
    ) => {
      const Adapter = defineCanvasNodeAdapter({
        id: "fixture/InteractionBoundaryHorizontalRule",
        node: HorizontalRuleNode,
        editing: "atomic",
        project(node, context) {
          return context.atom(node, {
            text: "HR",
            interaction: createInteraction(node.getKey()),
          });
        },
      });
      const editor = createEditor({ extensions: [HorizontalRuleExtension] });
      const unregister = registerCanvasNodeAdapter(editor, Adapter);
      try {
        editor.update(
          () => {
            $getRoot().clear().append($createHorizontalRuleNode());
          },
          { discrete: true },
        );
        return projectEditorStateForTest(editor);
      } finally {
        unregister();
        editor.dispose();
      }
    };
    const dispatchInteraction = (nodeKey: string): CanvasInteraction => ({
      type: "dispatch-command",
      command: ACTIVATE_ATOM_COMMAND,
      payload: { nodeKey },
      targetKey: nodeKey,
      targetType: HorizontalRuleNode.getType(),
    });

    const accepted = projectInteraction(dispatchInteraction).children[0];
    if (accepted?.kind !== "atom") {
      throw new Error("expected an atom projection");
    }
    expect(accepted.interaction?.command).toBe(ACTIVATE_ATOM_COMMAND);
    expect(Object.keys(accepted.interaction ?? {})).toEqual([
      "type",
      "command",
      "payload",
      "targetKey",
      "targetType",
    ]);

    expect(() =>
      projectInteraction((nodeKey) => ({
        ...dispatchInteraction(nodeKey),
        command: { type: "fake", unexpected: true } as never,
      })),
    ).toThrow(/interaction command has unsupported properties: unexpected/i);

    expect(() =>
      projectInteraction(
        (nodeKey) =>
          ({
            type: "choose-command",
            command: ACTIVATE_ATOM_COMMAND,
            targetKey: nodeKey,
            targetType: HorizontalRuleNode.getType(),
          }) as never,
      ),
    ).toThrow(/interaction type must be dispatch-command or activate-command/i);
  });

  it("snapshots generic vector visuals for atomic controls", () => {
    const commands = [
      { kind: "move-to" as const, x: 0.2, y: 0.5 },
      { kind: "line-to" as const, x: 0.42, y: 0.72 },
      { kind: "line-to" as const, x: 0.8, y: 0.28 },
    ];
    const VectorAtomAdapter = defineCanvasNodeAdapter({
      id: "fixture/VectorHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          visual: [
            {
              kind: "vector",
              fallbackText: "☑",
              width: 18,
              height: 18,
              primitives: [
                {
                  kind: "path",
                  commands,
                  stroke: {
                    paint: { kind: "solid", color: "#ffffff" },
                    width: 2,
                    lineCap: "round",
                    lineJoin: "round",
                  },
                },
                {
                  kind: "ellipse",
                  x: 0.3,
                  y: 0.3,
                  width: 0.4,
                  height: 0.4,
                  fill: { kind: "solid", color: "#0f172a" },
                },
              ],
              paintStyle: {
                ...solidBackground("#0f172a"),
                borderRadius: 4,
              },
              transientStyle: {
                hover: {
                  background: {
                    kind: "linear-gradient",
                    from: { x: 0, y: 0 },
                    to: { x: 1, y: 0 },
                    stops: [
                      { offset: 0, color: "#0f172a" },
                      { offset: 1, color: "#334155" },
                    ],
                  },
                  boxShadows: [
                    {
                      color: "rgba(15, 23, 42, 0.2)",
                      offsetX: 0,
                      offsetY: 2,
                      blurRadius: 4,
                    },
                  ],
                },
              },
            },
          ],
        });
      },
    });
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, VectorAtomAdapter));
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );

    const atom = projectEditorStateForTest(editor).children[0];
    commands[1]!.x = 0.9;
    expect(atom?.kind).toBe("atom");
    if (atom?.kind !== "atom" || atom.visual?.[0]?.kind !== "vector") {
      throw new Error("expected a vector atom");
    }
    const vector = atom.visual[0];
    expect(vector).toMatchObject({
      fallbackText: "☑",
      width: 18,
      height: 18,
      primitives: [
        {
          kind: "path",
          commands: [
            { kind: "move-to", x: 0.2, y: 0.5 },
            { kind: "line-to", x: 0.42, y: 0.72 },
            { kind: "line-to", x: 0.8, y: 0.28 },
          ],
        },
        { kind: "ellipse", x: 0.3, y: 0.3, width: 0.4, height: 0.4 },
      ],
    });
    expect(Object.isFrozen(vector)).toBe(true);
    expect(Object.isFrozen(vector.primitives)).toBe(true);
    expect(Object.isFrozen(vector.primitives[0])).toBe(true);
    expect(
      Object.isFrozen(
        vector.primitives[0]?.kind === "path"
          ? vector.primitives[0].commands
          : undefined,
      ),
    ).toBe(true);
    expect(Object.isFrozen(vector.transientStyle?.hover?.boxShadows)).toBe(
      true,
    );
  });

  it("snapshots marker vectors without changing marker source identity", () => {
    const MarkerVectorAdapter = defineCanvasNodeAdapter({
      id: "fixture/MarkerVectorContainer",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        return context.block(node, {
          leading: {
            text: "visual-marker",
            width: 18,
            visual: {
              kind: "vector",
              fallbackText: "visual-marker",
              width: 16,
              height: 14,
              primitives: [
                {
                  kind: "path",
                  commands: [
                    { kind: "move-to", x: 0, y: 0 },
                    { kind: "line-to", x: 1, y: 1 },
                  ],
                  stroke: {
                    paint: { kind: "solid", color: "#2563eb" },
                    width: 2,
                  },
                },
              ],
            },
          },
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, MarkerVectorAdapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append($createTextNode("content")),
          );
      },
      { discrete: true },
    );

    const block = projectEditorStateForTest(editor).children[0];
    expect(block).toMatchObject({
      kind: "block",
      leading: {
        text: "visual-marker",
        width: 18,
        visual: {
          kind: "vector",
          fallbackText: "visual-marker",
          width: 16,
          height: 14,
        },
      },
    });
    if (block?.kind !== "block" || block.leading?.visual === undefined) {
      throw new Error("expected a vector marker");
    }
    expect(Object.isFrozen(block.leading.visual)).toBe(true);
    expect(Object.isFrozen(block.leading.visual.primitives)).toBe(true);

    const layout = layoutEditorState(
      editor.getEditorState(),
      projectionLayoutOptions(),
      { registry: getCanvasSurfaceRegistry(editor)! },
    );
    const layoutBlock = layout.blocks[0]!;
    expect(layoutBlock.text).toBe("content");
    expect(layoutBlock.sourceRanges).toMatchObject([
      {
        type: "text",
        start: 0,
        end: 7,
        sourceStart: 0,
        sourceEnd: 7,
        mapping: "identity",
      },
    ]);
    expect(layoutBlock.lines.at(-1)?.endOffset).toBe(7);
    expect(layoutBlock.marker?.text).toBe("visual-marker");
  });

  it("shapes ordinary marker glyph styles into their paragraph artifact", () => {
    const MarkerTextStyleAdapter = defineCanvasNodeAdapter({
      id: "fixture/MarkerTextStyleContainer",
      node: EditableContainerNode,
      editing: "text",
      project(node, context) {
        return context.block(node, {
          leading: {
            text: "•",
            textStyle: {
              color: "#dc2626",
              fontSizeScale: 1.5,
              fontFeatures: [{ tag: "liga", value: 0 }],
            },
          },
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, MarkerTextStyleAdapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append($createTextNode("content")),
          );
      },
      { discrete: true },
    );

    const projected = projectEditorStateForTest(editor).children[0];
    if (projected?.kind !== "block") {
      throw new Error("expected a block projection");
    }
    expect(projected.leading?.textStyle).toMatchObject({
      color: "#dc2626",
      fontSizeScale: 1.5,
      fontFeatures: [{ tag: "liga", value: 0 }],
    });
    expect(Object.isFrozen(projected.leading?.textStyle)).toBe(true);
    expect(Object.isFrozen(projected.leading?.textStyle?.fontFeatures)).toBe(
      true,
    );

    const layout = layoutEditorState(
      editor.getEditorState(),
      createDeterministicLayoutOptions({
        contentWidth: 300,
        padding: 0,
        lineHeight: 20,
        unitWidth: 8,
      }),
      { registry: getCanvasSurfaceRegistry(editor)! },
    );
    const marker = layout.blocks[0]!.marker!;
    expect(marker.textStyle).toEqual(projected.leading?.textStyle);
    expect(marker.rect.width).toBe(12);
    const fingerprint = JSON.parse(marker.paragraphResource.fingerprint) as {
      readonly input: {
        readonly runs: readonly {
          readonly style: {
            readonly fontSize: number;
            readonly color: {
              readonly red: number;
              readonly green: number;
              readonly blue: number;
            };
          };
        }[];
      };
    };
    expect(fingerprint.input.runs[0]?.style).toMatchObject({
      fontSize: 30,
      color: {
        red: 220 / 255,
        green: 38 / 255,
        blue: 38 / 255,
      },
    });
  });

  it("rejects invalid marker visuals and non-glyph marker styles", () => {
    const createInvalidAdapter = (id: string, marker: CanvasMarker) =>
      defineCanvasNodeAdapter({
        id,
        node: EditableContainerNode,
        editing: "text",
        project(node, context) {
          return context.block(node, { leading: marker });
        },
      });
    const projectInvalid = (id: string, marker: CanvasMarker) => {
      const editor = createEditor({ extensions: [EditableContainerExtension] });
      cleanups.push(() => editor.dispose());
      cleanups.push(
        registerCanvasNodeAdapter(editor, createInvalidAdapter(id, marker)),
      );
      editor.update(
        () => {
          $getRoot().clear().append($createEditableContainerNode());
        },
        { discrete: true },
      );
      return () => projectEditorStateForTest(editor);
    };
    const visual = {
      kind: "vector" as const,
      fallbackText: "marker",
      width: 16,
      height: 16,
      primitives: [],
    };

    expect(
      projectInvalid("fixture/MarkerFallbackMismatch", {
        text: "source",
        width: 16,
        visual,
      }),
    ).toThrow(/fallbackText must equal marker text/i);
    expect(
      projectInvalid("fixture/MarkerSlotTooSmall", {
        text: "marker",
        width: 12,
        visual,
      }),
    ).toThrow(/marker width must contain the complete marker visual width/i);
    expect(
      projectInvalid("fixture/MarkerChromeStyle", {
        text: "•",
        textStyle: {
          backgroundColor: "#fee2e2",
        } as unknown as NonNullable<CanvasMarker["textStyle"]>,
      }),
    ).toThrow(/glyph style.*unsupported.*backgroundColor/i);
  });

  it("normalizes adapter color tokens and rejects unsupported glyph or paint colors", () => {
    const projectStyle = (
      id: string,
      styles: Readonly<{
        readonly textStyle?: CanvasTextStyle;
        readonly paintStyle?: CanvasChromeStyle;
      }>,
    ) => {
      const adapter = defineCanvasNodeAdapter({
        id,
        node: EditableContainerNode,
        editing: "text",
        project(node, context) {
          return context.inline(node, {
            ...(styles.textStyle === undefined
              ? {}
              : { textStyle: styles.textStyle }),
            ...(styles.paintStyle === undefined
              ? {}
              : { contentPaintStyle: styles.paintStyle }),
          });
        },
      });
      const editor = createEditor({ extensions: [EditableContainerExtension] });
      cleanups.push(() => editor.dispose());
      cleanups.push(registerCanvasNodeAdapter(editor, adapter));
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createEditableContainerNode().append($createTextNode("content")),
            );
        },
        { discrete: true },
      );
      return () => projectEditorStateForTest(editor);
    };

    const supported = projectStyle("fixture/NormalizedCanvasColors", {
      textStyle: { color: " Navy " },
      paintStyle: {
        background: {
          kind: "solid",
          color: " #f8fafc ",
        },
        ...solidBorder(" rgba(17, 34, 51, 0.5) "),
      },
    })().children[0];
    expect(supported).toMatchObject({
      kind: "inline",
      textStyle: {
        color: "Navy",
      },
      contentPaintStyle: {
        background: {
          kind: "solid",
          color: "#f8fafc",
        },
        border: {
          paint: {
            kind: "solid",
            color: "rgba(17, 34, 51, 0.5)",
          },
          width: 1,
          style: "solid",
        },
      },
    });

    expect(
      projectStyle("fixture/UnsupportedGlyphColor", {
        textStyle: { color: "hsl(220 80% 50%)" },
      }),
    ).toThrow(/glyph color.*Canvas color token/i);
    expect(
      projectStyle("fixture/UnsupportedSolidPaintColor", {
        paintStyle: {
          background: {
            kind: "solid",
            color: "var(--surface)",
          },
        },
      }),
    ).toThrow(/background color.*Canvas color token/i);
    expect(
      projectStyle("fixture/UnsupportedGradientStopColor", {
        paintStyle: {
          background: {
            kind: "linear-gradient",
            from: { x: 0, y: 0 },
            to: { x: 1, y: 1 },
            stops: [
              { offset: 0, color: "#ffffff" },
              { offset: 1, color: "oklch(60% 0.2 250)" },
            ],
          },
        },
      }),
    ).toThrow(/gradient stop color.*Canvas color token/i);
    expect(
      projectStyle("fixture/UnsupportedChromeColor", {
        paintStyle: solidBorder("rgb(37 99 235 / 20%)"),
      }),
    ).toThrow(/border paint color.*Canvas color token/i);
  });

  it("normalizes and deeply freezes the block-only box projection contract", () => {
    const mutableBoxStyle: CanvasBoxStyle = {
      margin: 2,
      padding: { top: 3, right: 4, bottom: 5, left: 6 },
      border: {
        left: {
          paint: {
            kind: "linear-gradient",
            from: { x: 0, y: 0 },
            to: { x: 1, y: 0 },
            stops: [
              { offset: 0, color: " Navy " },
              { offset: 1, color: "#ffffff" },
            ],
          },
          width: 1,
        },
      },
      background: { kind: "solid", color: " #f8fafc " },
      boxShadows: [
        {
          color: "#111827",
          offsetX: 1,
          offsetY: 2,
          blurRadius: 3,
        },
      ],
      borderRadius: {
        topLeft: 1,
        topRight: 2,
        bottomRight: 3,
        bottomLeft: 4,
      },
      opacity: 0.8,
      overflow: "visible",
    };
    const adapter = defineCanvasNodeAdapter({
      id: "fixture/BoxedBlock",
      node: EditableContainerNode,
      editing: "children",
      project(node, context) {
        return context.block(node, { boxStyle: mutableBoxStyle });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, adapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append($createTextNode("boxed")),
          );
      },
      { discrete: true },
    );

    const block = projectEditorStateForTest(editor).children[0];
    expect(block).toMatchObject({
      kind: "block",
      boxStyle: {
        margin: { top: 2, right: 2, bottom: 2, left: 2 },
        padding: { top: 3, right: 4, bottom: 5, left: 6 },
        background: { kind: "solid", color: "#f8fafc" },
        border: {
          left: {
            width: 1,
            paint: {
              kind: "linear-gradient",
              stops: [
                { offset: 0, color: "Navy" },
                { offset: 1, color: "#ffffff" },
              ],
            },
          },
        },
      },
    });
    if (block?.kind !== "block" || block.boxStyle === undefined) {
      throw new Error("fixture must project a boxed block");
    }
    expect(Object.isFrozen(block.boxStyle)).toBe(true);
    expect(Object.isFrozen(block.boxStyle.margin)).toBe(true);
    expect(Object.isFrozen(block.boxStyle.padding)).toBe(true);
    expect(Object.isFrozen(block.boxStyle.border)).toBe(true);
    expect(Object.isFrozen(block.boxStyle.border?.left)).toBe(true);
    expect(Object.isFrozen(block.boxStyle.border?.left?.paint)).toBe(true);
    expect(
      Object.isFrozen(
        block.boxStyle.border?.left?.paint.kind === "linear-gradient"
          ? block.boxStyle.border.left.paint.stops
          : undefined,
      ),
    ).toBe(true);
    expect(Object.isFrozen(block.boxStyle.boxShadows)).toBe(true);
    expect(Object.isFrozen(block.boxStyle.boxShadows?.[0])).toBe(true);
    expect(Object.isFrozen(block.boxStyle.borderRadius)).toBe(true);

    (
      mutableBoxStyle.padding as {
        top: number;
        right: number;
        bottom: number;
        left: number;
      }
    ).left = 99;
    expect((block.boxStyle.padding as { readonly left: number }).left).toBe(6);
  });

  it("projects Lexical ElementNode indent on built-in paragraph, heading, and quote blocks", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const ltrParagraph = $createParagraphNode().append(
          $createTextNode("Indented LTR"),
        );
        ltrParagraph.setIndent(2);
        const rtlHeading = $createHeadingNode("h2").append(
          $createTextNode("عنوان"),
        );
        rtlHeading.setDirection("rtl");
        rtlHeading.setIndent(1);
        const quote = $createQuoteNode().append($createTextNode("Quoted"));
        quote.setIndent(1);
        $getRoot().clear().append(ltrParagraph, rtlHeading, quote);
      },
      { discrete: true },
    );

    const projected = projectEditorStateForTest(editor).children;
    expect(projected[0]).toMatchObject({
      kind: "block",
      blockType: "paragraph",
      boxStyle: {
        padding: { top: 0, right: 0, bottom: 0, left: 80 },
      },
    });
    expect(projected[1]).toMatchObject({
      kind: "block",
      blockType: "heading:h2",
      boxStyle: {
        padding: { top: 0, right: 40, bottom: 0, left: 0 },
      },
    });
    expect(projected[2]).toMatchObject({
      kind: "block",
      blockType: "quote",
      boxStyle: {
        padding: { top: 0, right: 0, bottom: 0, left: 40 },
      },
    });
  });

  it("fails closed for unsupported box properties and rounded clipping", () => {
    const projectInvalidBox = (id: string, boxStyle: CanvasBoxStyle) => {
      const adapter = defineCanvasNodeAdapter({
        id,
        node: EditableContainerNode,
        editing: "children",
        project(node, context) {
          return context.block(node, { boxStyle });
        },
      });
      const editor = createEditor({ extensions: [EditableContainerExtension] });
      cleanups.push(() => editor.dispose());
      cleanups.push(registerCanvasNodeAdapter(editor, adapter));
      editor.update(
        () => {
          $getRoot().clear().append($createEditableContainerNode());
        },
        { discrete: true },
      );
      return () => projectEditorStateForTest(editor);
    };

    expect(
      projectInvalidBox("fixture/UnsupportedBoxKey", {
        padding: 2,
        color: "#000000",
      } as unknown as CanvasBoxStyle),
    ).toThrow(/boxStyle contains unsupported property "color"/i);
    expect(
      projectInvalidBox("fixture/RoundedBoxClip", {
        borderRadius: 4,
        overflow: "clip",
      }),
    ).toThrow(/rounded overflow clipping is not supported/i);
    expect(
      projectInvalidBox("fixture/InvalidRasterAlignment", {
        border: {
          top: {
            paint: { kind: "solid", color: "#000000" },
            width: 1,
            rasterAlignment: "subpixel",
          },
        },
      } as unknown as CanvasBoxStyle),
    ).toThrow(/rasterAlignment must be "device-pixel"/i);
  });

  it("rejects vectors with unbounded normalized geometry", () => {
    const InvalidVectorAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidVectorHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          visual: [
            {
              kind: "vector",
              fallbackText: "invalid",
              width: 18,
              height: 18,
              primitives: [
                {
                  kind: "path",
                  commands: [
                    { kind: "move-to", x: 0, y: 0 },
                    { kind: "line-to", x: 1.1, y: 1 },
                  ],
                  stroke: {
                    paint: { kind: "solid", color: "#000000" },
                    width: 1,
                  },
                },
              ],
            },
          ],
        });
      },
    });
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, InvalidVectorAdapter));
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );

    expect(() => projectEditorStateForTest(editor)).toThrow(
      /must be finite and inside \[0, 1\]/i,
    );
  });

  it("keeps hidden atoms in projection but removes them from layout and hits", () => {
    const HiddenAtomAdapter = defineCanvasNodeAdapter({
      id: "fixture/HiddenHorizontalRule",
      node: HorizontalRuleNode,
      editing: "readonly",
      project(node, context) {
        return context.atom(node, {
          text: "HR",
          visibility: "hidden",
        });
      },
    });
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, HiddenAtomAdapter));
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );
    const projection = projectEditorState(
      editor.getEditorState(),
      getCanvasSurfaceRegistry(editor)!,
      canvas.config.unsupportedNodePolicy,
    );
    expect(projection.children[0]).toMatchObject({
      kind: "atom",
      text: "HR",
      visibility: "hidden",
    });
    const layout = layoutEditorState(
      editor.getEditorState(),
      projectionLayoutOptions(272, 24, 24),
      {
        registry: getCanvasSurfaceRegistry(editor)!,
        unsupportedNodePolicy: canvas.config.unsupportedNodePolicy,
      },
    );
    expect(layout.blocks[0]?.text).toBe("");
    expect(layout.blocks[0]?.atomRuns ?? []).toEqual([]);
  });

  it("keeps hidden structural projections but removes their complete subtree from flow layout", () => {
    const HiddenContainerAdapter = defineCanvasNodeAdapter({
      id: "fixture/HiddenEditableContainer",
      node: EditableContainerNode,
      editing: "children",
      project(node, context) {
        return context.blockContainer(node, {
          children: context.projectChildren(node),
          visibility: "hidden",
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, HiddenContainerAdapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append(
              $createParagraphNode().append($createTextNode("hidden source")),
            ),
          );
      },
      { discrete: true },
    );

    const projection = projectEditorStateForTest(editor);
    expect(projection.children[0]).toMatchObject({
      kind: "block-container",
      visibility: "hidden",
      children: [
        {
          kind: "block",
          children: [
            {
              kind: "text",
              text: "hidden source",
            },
          ],
        },
      ],
    });
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      projectionLayoutOptions(272, 24, 24),
      {
        registry: getCanvasSurfaceRegistry(editor)!,
        unsupportedNodePolicy: canvas.config.unsupportedNodePolicy,
      },
    );
    expect(layout.blocks).toEqual([]);
  });

  it("snapshots structural box style and resolves its accepted rectangle", async () => {
    cleanups.push(stubCanvas2d());
    const style: CanvasBoxStyle = {
      padding: 7,
      background: { kind: "solid", color: "#abcdef" },
    };
    const adapter = defineCanvasNodeAdapter({
      id: "fixture/BoxedContainer",
      node: EditableContainerNode,
      editing: "children",
      project(node, context) {
        return context.blockContainer(node, {
          children: context.projectChildren(node),
          boxStyle: style,
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, adapter));
    let key = "";
    editor.update(
      () => {
        const node = $createEditableContainerNode().append(
          $createParagraphNode().append($createTextNode("boxed")),
        );
        key = node.getKey();
        $getRoot().clear().append(node);
      },
      { discrete: true },
    );
    const projection = projectEditorStateForTest(editor).children[0]!;
    expect(projection).toMatchObject({
      kind: "block-container",
      boxStyle: { padding: { top: 7, right: 7, bottom: 7, left: 7 } },
    });
    expect(
      Object.isFrozen((projection as { boxStyle: CanvasBoxStyle }).boxStyle),
    ).toBe(true);
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    let rect: { width: number; height: number } | null = null;
    expect(
      editor.dispatchCommand(RESOLVE_CANVAS_NODE_RECT_COMMAND, {
        nodeKey: key,
        scope: "owner",
        resolve(value) {
          rect = value;
        },
      }),
    ).toBe(true);
    expect(rect).toMatchObject({
      width: expect.any(Number),
      height: expect.any(Number),
    });
  });

  it("rejects invalid block and block-container visibility", () => {
    const InvalidBlockVisibilityAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidBlockVisibility",
      node: EditableContainerNode,
      editing: "children",
      project(node, context) {
        return context.block(node, {
          children: context.projectChildren(node),
          visibility: "collapsed" as never,
        });
      },
    });
    const editor = createEditor({ extensions: [EditableContainerExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, InvalidBlockVisibilityAdapter),
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createEditableContainerNode().append($createParagraphNode()),
          );
      },
      { discrete: true },
    );
    expect(() => projectEditorStateForTest(editor)).toThrow(
      /block visibility must be visible or hidden/i,
    );

    cleanups.pop()!();
    const InvalidContainerVisibilityAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidBlockContainerVisibility",
      node: EditableContainerNode,
      editing: "children",
      project(node, context) {
        return context.blockContainer(node, {
          children: context.projectChildren(node),
          visibility: "collapsed" as never,
        });
      },
    });
    cleanups.push(
      registerCanvasNodeAdapter(editor, InvalidContainerVisibilityAdapter),
    );
    expect(() => projectEditorStateForTest(editor)).toThrow(
      /block-container visibility must be visible or hidden/i,
    );
  });

  it("rejects contradictory atomic projections and cross-subtree interactions", () => {
    let foreignKey = "";
    const InvalidAtomicAdapter = defineCanvasNodeAdapter({
      id: "fixture/InvalidAtomicHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node) {
        return {
          kind: "block" as const,
          key: node.getKey(),
          blockType: "invalid-atomic-block",
          children: [],
        };
      },
    });
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    let unregister = registerCanvasNodeAdapter(editor, InvalidAtomicAdapter);
    cleanups.push(() => unregister());
    editor.update(
      () => {
        const first = $createHorizontalRuleNode();
        const second = $createHorizontalRuleNode();
        foreignKey = second.getKey();
        $getRoot().clear().append(first, second);
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/atomic.*opaque atom projection/i);

    unregister();
    const CrossSubtreeInteractionAdapter = defineCanvasNodeAdapter({
      id: "fixture/CrossSubtreeInteractionHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          interaction: {
            type: "dispatch-command",
            command: ACTIVATE_ATOM_COMMAND,
            payload: { nodeKey: foreignKey },
            targetKey: foreignKey,
            targetType: HorizontalRuleNode.getType(),
          },
        });
      },
    });
    unregister = registerCanvasNodeAdapter(
      editor,
      CrossSubtreeInteractionAdapter,
    );
    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/interaction target.*inside.*owner subtree/i);
  });

  it("rejects an adapter that fabricates a Core unsupported diagnostic", () => {
    const FabricatedUnsupportedAdapter = defineCanvasNodeAdapter({
      id: "fixture/FabricatedUnsupportedTextNode",
      node: UnsupportedTextNode,
      editing: "readonly",
      project(node) {
        return {
          kind: "unsupported",
          key: node.getKey(),
          nodeType: node.getType(),
          message: "fabricated",
        };
      },
    });
    const editor = createEditor({ extensions: [UnsupportedNodeExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, FabricatedUnsupportedAdapter),
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createUnsupportedTextNode("source")),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    );

    expect(() =>
      projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        canvas.config.unsupportedNodePolicy,
      ),
    ).toThrow(/unsupported diagnostics are owned by Core/i);
  });

  it("keeps supported formatting and uses paint-only marks for recoverable text", () => {
    const editor = createEditor({
      extensions: [
        configExtension(CanvasSurfaceExtension, {
          unsupportedNodePolicy: "readonly-diagnostic",
        }),
      ],
    });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const t = $createTextNode("Mixed")
          .toggleFormat("lowercase")
          .toggleFormat("bold")
          .setStyle("text-underline-offset: 2px; color: #112233");
        $getRoot().clear().append($createParagraphNode().append(t));
      },
      { discrete: true },
    );
    expect(projectEditorStateForTest(editor).children[0]).toMatchObject({
      kind: "block",
      children: [
        {
          kind: "text",
          text: "Mixed",
          format: 257,
          style: "text-underline-offset: 2px; color: #112233",
          paintStyle: { fontWeight: "bold", color: "#112233" },
          chromeStyle: {
            textLineMarks: [{ position: "underline", style: "dashed" }],
          },
        },
      ],
    });
  });

  it.each([
    "visibility: hidden",
    "direction: rtl",
    "font-size: invalid",
    'color: "unterminated',
  ])(
    "uses a protected diagnostic for unsafe or malformed style %s",
    (style) => {
      const editor = createEditor({
        extensions: [
          configExtension(CanvasSurfaceExtension, {
            unsupportedNodePolicy: "readonly-diagnostic",
          }),
        ],
      });
      cleanups.push(() => editor.dispose());
      editor.update(
        () =>
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createTextNode("private").setStyle(style),
              ),
            ),
        { discrete: true },
      );
      const projection = projectEditorStateForTest(editor);
      expect(projection.readonlyNodeKeys).toHaveLength(1);
      expect(JSON.stringify(projection)).not.toContain("private");
    },
  );

  it("can render an explicit readonly diagnostic policy", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor({
      extensions: [
        UnsupportedNodeExtension,
        configExtension(CanvasSurfaceExtension, {
          unsupportedNodePolicy: "readonly-diagnostic",
        }),
      ],
    });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const paragraph = $createParagraphNode();
        paragraph.append($createUnsupportedTextNode("secret"));
        root.append(paragraph);
        paragraph.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());

    await expect(surface.ready).resolves.toBeUndefined();
    if (surface.kind !== "canvas") {
      throw new Error("expected canvas surface");
    }
    expect(surface.getCapabilities()).toMatchObject({
      editing: "partial",
      ime: "partial",
      unsupportedNodeTypes: ["unsupported-text-fixture"],
    });
    expect(surface.getDiagnostics()).toMatchObject([
      { code: "UNSUPPORTED_NODE", nodeType: "unsupported-text-fixture" },
    ]);

    const ime = container.querySelector("textarea")!;
    const beforeInput = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: "!",
    });
    ime.dispatchEvent(beforeInput);
    expect(beforeInput.defaultPrevented).toBe(true);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("secret");
  });

  it("aggregates adapter editing and IME capabilities into the live surface", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor({ extensions: [ReadonlyNodeExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, ReadonlyTextAdapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createReadonlyTextNode("locked")),
          );
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());

    await surface.ready;
    expect(surface.getCapabilities()).toMatchObject({
      editing: "partial",
      ime: "partial",
      readonlyNodeTypes: ["readonly-text-fixture"],
      imeUnsupportedNodeTypes: ["readonly-text-fixture"],
    });

    const beforeInput = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: "!",
    });
    container.querySelector("textarea")!.dispatchEvent(beforeInput);
    expect(beforeInput.defaultPrevented).toBe(true);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("locked");

    // Inspection APIs synchronously catch up the accepted frame instead of
    // exposing the previous rAF's capability snapshot.
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("open")));
      },
      { discrete: true },
    );
    expect(surface.getCapabilities()).toMatchObject({
      editing: "editable",
      ime: "text",
      readonlyNodeTypes: [],
    });

    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createReadonlyTextNode("locked")),
          );
      },
      { discrete: true },
    );
    expect(surface.getCapabilities()).toMatchObject({
      editing: "partial",
      readonlyNodeTypes: ["readonly-text-fixture"],
    });
  });

  it("lays out and dispatches an interactive atom with explicit geometry", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, InteractiveAtomAdapter));
    let atomKey = "";
    editor.update(
      () => {
        const atom = $createHorizontalRuleNode();
        atomKey = atom.getKey();
        $getRoot().clear().append(atom);
      },
      { discrete: true },
    );
    const canvasRegistry = getCanvasSurfaceRegistry(editor)!;
    const layout = layoutEditorState(
      editor.getEditorState(),
      projectionLayoutOptions(272, 24, 24),
      { registry: canvasRegistry },
    );
    expect(layout.blocks[0]!.atomRuns?.[0]).toMatchObject({
      key: atomKey,
      start: 0,
      end: 2,
      rect: { x: 24, y: 24, width: 48, height: 32 },
    });
    expect(layout.blocks[0]!.paragraph?.placeholders[0]).toMatchObject({
      sourceKey: atomKey,
      start: 0,
      end: 2,
    });

    let activatedKey = "";
    cleanups.push(
      editor.registerCommand(
        ACTIVATE_ATOM_COMMAND,
        ({ nodeKey }) => {
          activatedKey = nodeKey;
          return true;
        },
        COMMAND_PRIORITY_EDITOR,
      ),
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    container.querySelector("canvas")!.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 32,
        clientY: 30,
        pointerId: 1,
      }),
    );

    expect(activatedKey).toBe(atomKey);
  });

  it("dispatches an accepted point activation with client-viewport coordinates", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, PointActivatedAtomAdapter));
    let atomKey = "";
    editor.update(
      () => {
        const atom = $createHorizontalRuleNode();
        atomKey = atom.getKey();
        $getRoot().clear().append(atom);
      },
      { discrete: true },
    );

    let activation:
      | CanvasActivationCommandPayload<{ readonly requestId: string }>
      | undefined;
    cleanups.push(
      editor.registerCommand(
        ACTIVATE_ATOM_AT_POINT_COMMAND,
        (payload) => {
          activation = payload;
          return true;
        },
        COMMAND_PRIORITY_EDITOR,
      ),
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    container.querySelector("canvas")!.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 32,
        clientY: 30,
        pointerId: 1,
      }),
    );

    expect(activation).toEqual({
      targetKey: atomKey,
      targetType: HorizontalRuleNode.getType(),
      point: { x: 32, y: 30 },
      context: { requestId: "picker-request" },
    });
    expect(Object.isFrozen(activation)).toBe(true);
    expect(Object.isFrozen(activation?.point)).toBe(true);
    expect(Object.isFrozen(activation?.context)).toBe(true);
  });

  it("snapshots a segmented image atom and derives fallback layout geometry", () => {
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, VisualAtomAdapter));
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );

    const registry = getCanvasSurfaceRegistry(editor)!;
    const projection = projectEditorState(
      editor.getEditorState(),
      registry,
      "error",
    );
    const atom = projection.children[0];
    if (atom?.kind !== "atom") {
      throw new Error("expected visual atom projection");
    }
    expect(atom.text).toBeUndefined();
    expect(atom.visual).toMatchObject([
      { kind: "text", text: "Before" },
      {
        kind: "image",
        src: "/fixture/image.png",
        alt: "Fixture image",
        width: 48,
        height: 32,
      },
      { kind: "text", text: "After" },
    ]);
    expect(Object.isFrozen(atom.visual)).toBe(true);
    expect(Object.isFrozen(atom.visual?.[1])).toBe(true);

    const layout = layoutEditorState(
      editor.getEditorState(),
      projectionLayoutOptions(320),
      { registry },
    );
    expect(layout.blocks[0]?.text).toBe("BeforeFixture imageAfter");
    expect(layout.blocks[0]?.lines[0]?.height).toBe(32);
    expect(layout.blocks[0]?.atomRuns?.[0]?.rect.width).toBe(
      "Before".length * 8 + 48 + "After".length * 8,
    );
    expect(layout.blocks[0]?.paragraph?.placeholders[0]).toMatchObject({
      start: 0,
      end: "BeforeFixture imageAfter".length,
    });
  });

  it("separates fixed visual geometry from an atom's semantic fallback", () => {
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasNodeAdapter(editor, FixedControlVisualAtomAdapter),
    );
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );

    const registry = getCanvasSurfaceRegistry(editor)!;
    const projection = projectEditorState(
      editor.getEditorState(),
      registry,
      "error",
    );
    const atom = projection.children[0];
    if (atom?.kind !== "atom") {
      throw new Error("expected fixed control atom projection");
    }
    expect(atom.visual).toMatchObject([
      {
        text: "\u00a0",
        fallbackText: "",
        width: 3,
      },
      {
        text: "✓",
        fallbackText: "☑",
        width: 16,
        height: 16,
        alignment: "center",
        textStyle: { color: "#ffffff" },
        paintStyle: {
          ...solidChrome("#2563eb", "#2563eb"),
          borderRadius: 4,
        },
      },
    ]);
    expect(Object.isFrozen(atom.visual?.[1]?.paintStyle)).toBe(true);

    const layout = layoutEditorState(
      editor.getEditorState(),
      projectionLayoutOptions(320),
      { registry },
    );
    expect(layout.blocks[0]?.text).toBe("☑");
    expect(layout.blocks[0]?.atomRuns?.[0]?.rect.width).toBe(19);
    expect(layout.blocks[0]?.paragraph?.placeholders[0]).toMatchObject({
      start: 0,
      end: 1,
    });
  });

  it("allows IME in a supported text range when another node makes capability partial", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, InteractiveAtomAdapter));
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(text),
            $createHorizontalRuleNode(),
          );
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(surface.getCapabilities()).toMatchObject({
      editing: "editable",
      ime: "partial",
      imeUnsupportedNodeTypes: [HorizontalRuleNode.getType()],
    });
    const ime = container.querySelector("textarea")!;
    const compositionEvent = (type: string, data: string) => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionupdate", "你"));
    ime.dispatchEvent(compositionEvent("compositionend", "你"));

    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toContain("A你");
  });

  it("rejects partial IME boundaries/ranges that touch an unsupported atom", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, InteractiveAtomAdapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("A")),
            $createHorizontalRuleNode(),
          );
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const ime = container.querySelector("textarea")!;
    const compositionEvent = (type: string, data: string) => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };
    const assertRejected = (
      anchorOffset: number,
      focusOffset: number,
    ): void => {
      editor.update(
        () => {
          $getRoot().select(anchorOffset, focusOffset);
        },
        { discrete: true },
      );
      const documentBeforeComposition = JSON.stringify(
        editor.getEditorState().toJSON(),
      );
      ime.dispatchEvent(compositionEvent("compositionstart", ""));
      ime.dispatchEvent(compositionEvent("compositionupdate", "中"));
      ime.dispatchEvent(compositionEvent("compositionend", "中"));
      expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(
        documentBeforeComposition,
      );
    };

    // IME preedit cannot materialize persistent document structure merely on
    // compositionstart, so atom-adjacent root boundaries and a spanning range
    // all fail closed. Plain committed text input has a separate materializer.
    assertRejected(1, 1);
    assertRejected(2, 2);
    assertRejected(0, 2);
  });
});
