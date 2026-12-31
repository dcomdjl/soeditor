/**
 * Cross-Surface caret/selection parity harness.
 *
 * The same seeded document and the same trusted input sequence run on a DOM
 * Surface and on a Canvas Surface. Results are compared as Lexical selection
 * snapshots whose node identity is a tree path (node keys differ between two
 * editors), so every assertion stays Surface-neutral.
 */
import {
  $applyNodeReplacement,
  $createLineBreakNode,
  $createNodeSelection,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  DecoratorNode,
  defineExtension,
  ElementNode,
  type EditorConfig,
  type ElementDOMSlot,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type PointType,
} from "lexical";
import { userEvent } from "vitest/browser";

import { attachDomSurface } from "@soeditor/surface-dom";
import {
  registerDomInlineCaretPolicy,
  setDomInlineCaretOwnerTarget,
  setDomInlineCaretPartBoundaryTarget,
  SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
} from "@soeditor/surface-dom/extension";
import {
  CanvasSurfaceExtension,
  defineCanvasNodeAdapter,
  type CanvasInlineDecoration,
  type InlineCaretPartPolicy,
} from "@soeditor/surface-canvas/extension";

import {
  attachTestSurface,
  createTestEditor,
  layoutEditorStateForTest,
} from "../index.js";

export type CaretParityEngine = "dom" | "canvas";

// ---------------------------------------------------------------------------
// Fixture inline owners (test-only stand-ins for product inline owners)
// ---------------------------------------------------------------------------

const FIELD_POLICY_ID = "@soeditor/testing/caret-parity-field";
const CHIP_POLICY_ID = "@soeditor/testing/caret-parity-chip";

/**
 * `whole` opts into object-first navigation; `readonly` is a read-only
 * content owner whose shell presses resolve to the nearest content edge.
 */
export type CaretParityFieldMode = "field" | "whole" | "readonly";

/** Shell text painted before/after the editable content of a field owner. */
export const FIELD_BEFORE_TEXT = "<<";
export const FIELD_AFTER_TEXT = ">>";
export const CHIP_TEXT = "chip";

const BEFORE_CARET: InlineCaretPartPolicy = Object.freeze({
  start: "owner-before",
  interior: "presentation-before",
  end: "content-first",
});
const AFTER_CARET: InlineCaretPartPolicy = Object.freeze({
  start: "content-last",
  interior: "presentation-after",
  end: "owner-after",
});

/**
 * Source-backed inline owner: `contenteditable=false` decoration text around
 * one editable content slot, the shape Metadata/Revision products register.
 * `whole` additionally opts into object-first (whole-owner) navigation.
 */
export class CaretParityFieldNode extends ElementNode {
  __mode: CaretParityFieldMode;
  __before: string;
  __after: string;

  $config() {
    return this.config("caret-parity-field", { extends: ElementNode });
  }

  static getType(): string {
    return "caret-parity-field";
  }

  static clone(node: CaretParityFieldNode): CaretParityFieldNode {
    return new CaretParityFieldNode(
      node.__mode,
      node.__before,
      node.__after,
      node.getKey(),
    );
  }

  constructor(
    mode: CaretParityFieldMode = "field",
    before: string = FIELD_BEFORE_TEXT,
    after: string = FIELD_AFTER_TEXT,
    key?: NodeKey,
  ) {
    super(key);
    this.__mode = mode;
    this.__before = before;
    this.__after = after;
  }

  afterCloneFrom(previous: this): void {
    super.afterCloneFrom(previous);
    this.__mode = previous.__mode;
    this.__before = previous.__before;
    this.__after = previous.__after;
  }

  getMode(): CaretParityFieldMode {
    return this.getLatest().__mode;
  }

  getShellText(edge: "before" | "after"): string {
    const latest = this.getLatest();
    return edge === "before" ? latest.__before : latest.__after;
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const owner = document.createElement("span");
    owner.setAttribute("data-caret-parity-owner", this.__mode);
    setDomInlineCaretOwnerTarget(owner, {
      policyId: FIELD_POLICY_ID,
      nodeKey: this.getKey(),
      instanceId: this.getKey(),
    });
    const content = document.createElement("span");
    content.setAttribute(SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE, "");
    content.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, "content");
    content.setAttribute(
      SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
      "content-first",
    );
    content.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, "content-last");
    content.style.padding = "0";
    owner.append(
      shellPart("before", this.__before, BEFORE_CARET, this.getKey()),
      content,
      shellPart("after", this.__after, AFTER_CARET, this.getKey()),
    );
    return owner;
  }

  updateDOM(): boolean {
    return false;
  }

  getDOMSlot(element: HTMLElement): ElementDOMSlot<HTMLElement> {
    const content = element.querySelector<HTMLElement>(
      `[${SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE}]`,
    );
    if (content === null) throw new Error("missing caret parity content slot");
    return super.getDOMSlot(element).withElement(content);
  }

  isInline(): true {
    return true;
  }

  canBeEmpty(): false {
    return false;
  }

  canInsertTextBefore(): boolean {
    return true;
  }

  canInsertTextAfter(): boolean {
    return true;
  }
}

/** Atomic inline object (Tag/Button shape): one read-only shell, no content. */
export class CaretParityChipNode extends DecoratorNode<null> {
  $config() {
    return this.config("caret-parity-chip", { extends: DecoratorNode });
  }

  static getType(): string {
    return "caret-parity-chip";
  }

  static clone(node: CaretParityChipNode): CaretParityChipNode {
    return new CaretParityChipNode(node.getKey());
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const element = document.createElement("span");
    element.setAttribute("data-caret-parity-chip", "");
    element.setAttribute("contenteditable", "false");
    element.textContent = CHIP_TEXT;
    setDomInlineCaretOwnerTarget(element, {
      policyId: CHIP_POLICY_ID,
      nodeKey: this.getKey(),
      instanceId: this.getKey(),
    });
    return element;
  }

  updateDOM(): false {
    return false;
  }

  decorate(): null {
    return null;
  }

  isInline(): true {
    return true;
  }

  getTextContent(): string {
    return CHIP_TEXT;
  }
}

export function $createCaretParityFieldNode(
  mode: CaretParityFieldMode = "field",
  before: string = FIELD_BEFORE_TEXT,
  after: string = FIELD_AFTER_TEXT,
): CaretParityFieldNode {
  return $applyNodeReplacement(new CaretParityFieldNode(mode, before, after));
}

export function $createCaretParityChipNode(): CaretParityChipNode {
  return $applyNodeReplacement(new CaretParityChipNode());
}

function shellPart(
  id: string,
  text: string,
  caret: InlineCaretPartPolicy,
  ownerKey: string,
): HTMLElement {
  const part = document.createElement("span");
  part.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, id);
  part.setAttribute(SOEDITOR_INLINE_CARET_START_ATTRIBUTE, caret.start);
  if (caret.interior !== undefined) {
    part.setAttribute(SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE, caret.interior);
  }
  part.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, caret.end);
  part.setAttribute("contenteditable", "false");
  part.style.padding = "0";
  part.textContent = text;
  setDomInlineCaretPartBoundaryTarget(part, { nodeKey: ownerKey });
  return part;
}

function fieldDecoration(
  node: CaretParityFieldNode,
  edge: "before" | "after",
): CanvasInlineDecoration {
  const key = node.getKey();
  return Object.freeze({
    id: edge,
    text: node.getShellText(edge),
    caret: edge === "before" ? BEFORE_CARET : AFTER_CARET,
    source: Object.freeze({ key, type: "node-boundary" as const, edge }),
  });
}

const fieldCanvasAdapter = defineCanvasNodeAdapter({
  id: "@soeditor/testing/CaretParityFieldNode",
  node: CaretParityFieldNode,
  editing: "text",
  getEditingMode(node) {
    return node.getMode() === "readonly" ? "readonly" : "text";
  },
  project(node, context) {
    const mode = node.getMode();
    return context.inline(node, {
      children: context.projectChildren(node),
      contentNavigation: "text",
      ...(mode === "whole"
        ? { nodeSelection: "whole" as const, ownerSelection: "whole" as const }
        : mode === "readonly"
          ? {
              nodeSelection: "whole" as const,
              pointerSelection: "content-nearest" as const,
            }
          : {}),
      decorations: Object.freeze({
        before: Object.freeze([fieldDecoration(node, "before")]),
        after: Object.freeze([fieldDecoration(node, "after")]),
      }),
    });
  },
});

const chipCanvasAdapter = defineCanvasNodeAdapter({
  id: "@soeditor/testing/CaretParityChipNode",
  node: CaretParityChipNode,
  editing: "atomic",
  project(node, context) {
    return context.atom(node, {
      visual: Object.freeze([
        Object.freeze({
          kind: "text" as const,
          text: CHIP_TEXT,
          baselineAnchor: true as const,
        }),
      ]),
      flowStyle: Object.freeze({
        textWrap: "inline" as const,
        verticalAlignment: "text-baseline" as const,
      }),
      ownerSelection: "whole",
    });
  },
});

export const CaretParityFixtureExtension = defineExtension({
  name: "@soeditor/testing/caret-parity-fixture",
  nodes: [CaretParityFieldNode, CaretParityChipNode],
  dependencies: [CanvasSurfaceExtension],
  register(editor, _config, state) {
    const canvas = state.getDependency(CanvasSurfaceExtension).output;
    const cleanups = [
      registerDomInlineCaretPolicy(editor, {
        id: FIELD_POLICY_ID,
        resolveOwnerAccess(_editor, target, element) {
          const node = $getNodeByKey(target.nodeKey);
          if (
            !(node instanceof CaretParityFieldNode) ||
            !node.isAttached() ||
            target.instanceId !== node.getKey() ||
            editor.getElementByKey(node.getKey()) !== element
          ) {
            return { status: "inactive" };
          }
          const mode = node.getMode();
          return {
            status: "active",
            content: mode === "readonly" ? "readonly" : "editable",
            contentNavigation: "text",
            ...(mode === "whole"
              ? {
                  nodeSelection: "whole" as const,
                  ownerSelection: "whole" as const,
                }
              : mode === "readonly"
                ? {
                    nodeSelection: "whole" as const,
                    pointerSelection: "content-nearest" as const,
                  }
                : {}),
          };
        },
      }),
      registerDomInlineCaretPolicy(editor, {
        id: CHIP_POLICY_ID,
        resolveOwnerAccess(_editor, target, element) {
          const node = $getNodeByKey(target.nodeKey);
          return node instanceof CaretParityChipNode &&
            node.isAttached() &&
            target.instanceId === node.getKey() &&
            editor.getElementByKey(node.getKey()) === element
            ? { status: "active", content: "control", ownerSelection: "whole" }
            : { status: "inactive" };
        },
      }),
      canvas.registerNodeAdapter(fieldCanvasAdapter),
      canvas.registerNodeAdapter(chipCanvasAdapter),
    ];
    return () => {
      for (const cleanup of cleanups.reverse()) cleanup();
    };
  },
});

// ---------------------------------------------------------------------------
// Document seeding
// ---------------------------------------------------------------------------

/** Plain-data document description, so both editors seed identical trees. */
export type CaretParityInline =
  | string
  | Readonly<{ readonly lineBreak: true }>
  | Readonly<{
      readonly field: string;
      readonly mode?: CaretParityFieldMode;
      readonly before?: string;
      readonly after?: string;
    }>
  | Readonly<{ readonly chip: true }>;

export type CaretParityDocument = readonly (readonly CaretParityInline[])[];

function $seedDocument(document: CaretParityDocument): void {
  const root = $getRoot().clear();
  for (const children of document) {
    const paragraph = $createParagraphNode();
    for (const child of children) {
      if (typeof child === "string") {
        paragraph.append($createTextNode(child));
      } else if ("lineBreak" in child) {
        paragraph.append($createLineBreakNode());
      } else if ("chip" in child) {
        paragraph.append($createCaretParityChipNode());
      } else {
        paragraph.append(
          $createCaretParityFieldNode(
            child.mode ?? "field",
            child.before,
            child.after,
          ).append($createTextNode(child.field)),
        );
      }
    }
    root.append(paragraph);
  }
}

// ---------------------------------------------------------------------------
// Surface-neutral selection snapshots
// ---------------------------------------------------------------------------

/** Tree path from root, e.g. "0/1/0" = first paragraph, 2nd child, 1st child. */
export type CaretParityPath = string;

export interface CaretParityPoint {
  readonly path: CaretParityPath;
  readonly type: "text" | "element";
  readonly offset: number;
}

export type CaretParitySelection =
  | Readonly<{
      readonly kind: "range";
      readonly anchor: CaretParityPoint;
      readonly focus: CaretParityPoint;
    }>
  | Readonly<{ readonly kind: "node"; readonly nodes: readonly string[] }>
  | Readonly<{ readonly kind: "none" }>;

function $pathOf(node: LexicalNode): CaretParityPath {
  const segments: number[] = [];
  let current: LexicalNode | null = node;
  while (current !== null && current.getParent() !== null) {
    segments.unshift(current.getIndexWithinParent());
    current = current.getParent();
  }
  return segments.length === 0 ? "root" : segments.join("/");
}

function $nodeAtPath(path: CaretParityPath): LexicalNode {
  let node: LexicalNode = $getRoot();
  if (path === "root") return node;
  for (const segment of path.split("/")) {
    if (!$isElementNode(node)) throw new Error(`invalid path ${path}`);
    const child: LexicalNode | null = node.getChildAtIndex(Number(segment));
    if (child === null) throw new Error(`missing node at ${path}`);
    node = child;
  }
  return node;
}

function $pointSnapshot(point: PointType): CaretParityPoint {
  return Object.freeze({
    path: $pathOf(point.getNode()),
    type: point.type,
    offset: point.offset,
  });
}

export function readSelectionSnapshot(
  editor: LexicalEditor,
): CaretParitySelection {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();
    if ($isRangeSelection(selection)) {
      return Object.freeze({
        kind: "range" as const,
        anchor: $pointSnapshot(selection.anchor),
        focus: $pointSnapshot(selection.focus),
      });
    }
    if ($isNodeSelection(selection)) {
      return Object.freeze({
        kind: "node" as const,
        nodes: Object.freeze(selection.getNodes().map($pathOf).sort()),
      });
    }
    return Object.freeze({ kind: "none" as const });
  });
}

/** Text/structure snapshot of the document for mutation scenarios. */
export function readDocumentSnapshot(editor: LexicalEditor): unknown {
  return editor.getEditorState().read(() => {
    const describe = (node: LexicalNode): unknown => {
      if ($isTextNode(node)) return node.getTextContent();
      if (node instanceof CaretParityChipNode) return { chip: true };
      if (node instanceof CaretParityFieldNode) {
        return { field: node.getChildren().map(describe) };
      }
      if ($isElementNode(node)) {
        return node.getChildren().map(describe);
      }
      return { [node.getType()]: true };
    };
    return $getRoot().getChildren().map(describe);
  });
}

/** Collapsed range point helper for expected values. */
export function caret(
  path: CaretParityPath,
  offset: number,
  type: "text" | "element" = "text",
): CaretParitySelection {
  const point = Object.freeze({ path, type, offset });
  return Object.freeze({ kind: "range", anchor: point, focus: point });
}

export function nodeSelection(...paths: string[]): CaretParitySelection {
  return Object.freeze({
    kind: "node",
    nodes: Object.freeze([...paths].sort()),
  });
}

// ---------------------------------------------------------------------------
// Mounting
// ---------------------------------------------------------------------------

export const CARET_PARITY_WIDTH = 420;
export const CARET_PARITY_HEIGHT = 240;
export const CARET_PARITY_LINE_HEIGHT = 24;

export interface CaretParityHarness {
  readonly engine: CaretParityEngine;
  readonly editor: LexicalEditor;
  readonly host: HTMLElement;
  /** Programmatic Lexical selection seed (not a user action). */
  select(selection: CaretParitySelection): Promise<void>;
  /** Trusted Playwright keyboard input, then a settle. */
  press(keys: string): Promise<void>;
  /** Trusted click at a viewport point (optionally with Shift held), then a settle. */
  clickAt(
    point: Readonly<{ x: number; y: number }>,
    options?: Readonly<{ shift?: boolean }>,
  ): Promise<void>;
  selection(): CaretParitySelection;
  document(): unknown;
  /** Latest painted caret reported by this Surface, or null. */
  caret(): CaretParityCaretProbe | null;
  /**
   * Source-free presentation caret stop currently painted inside a shell
   * part, expressed Surface-neutrally as part id + UTF-16 local offset.
   */
  presentationCaret(): CaretParityPresentationStop | null;
  /** Viewport geometry of one source text range, measured by this engine. */
  textRect(path: CaretParityPath, start: number, end: number): DOMRect;
  /**
   * Viewport geometry of one grapheme of an owner's source-free shell part,
   * measured by this engine (DOM Range / Canvas paragraph selection rects).
   */
  shellGlyphRect(
    ownerPath: CaretParityPath,
    part: "before" | "after",
    graphemeIndex: number,
  ): DOMRect;
  /** Viewport geometry of an inline owner (decorations included). */
  ownerRect(path: CaretParityPath): DOMRect;
  /** Viewport geometry of one paragraph's line box. */
  paragraphRect(paragraphIndex: number): DOMRect;
  dispose(): void;
}

export interface CaretParityPresentationStop {
  readonly part: string;
  readonly offset: number;
}

export interface CaretParityCaretProbe {
  /** Caret client x reported by the Surface's own caret debug channel. */
  readonly clientX: number;
  readonly clientY: number;
  readonly raw: Readonly<Record<string, unknown>>;
}

const CARET_DEBUG_PREFIX = "[soeditor:caret] ";
type CaretDebugGlobal = typeof globalThis & {
  __SOEDITOR_CARET_DEBUG__?: boolean;
};

/**
 * Capture both Surfaces' caret-debug channel (sampled once per attach) so a
 * test can read the painted caret position, including presentation-only
 * caret stops that never enter Lexical selection.
 */
function captureCaretDebug(
  engine: CaretParityEngine,
  cleanups: Array<() => void>,
): () => CaretParityCaretProbe | null {
  const global = globalThis as CaretDebugGlobal;
  global.__SOEDITOR_CARET_DEBUG__ = true;
  const original = console.info;
  let latest: CaretParityCaretProbe | null = null;
  console.info = (...args: unknown[]) => {
    const line = String(args[0]);
    if (!line.startsWith(CARET_DEBUG_PREFIX)) {
      original.apply(console, args);
      return;
    }
    const payload = JSON.parse(line.slice(line.indexOf("{"))) as Record<
      string,
      unknown
    >;
    if (payload.surface !== engine) return;
    if (payload.event === "position-cleared") {
      latest = null;
      return;
    }
    const geometry = payload.geometry as
      { clientCss?: { x: number; y: number } } | undefined;
    const rect =
      geometry?.clientCss ??
      (payload.clientCssRect as { x: number; y: number } | undefined);
    if (rect === undefined) return;
    latest = Object.freeze({ clientX: rect.x, clientY: rect.y, raw: payload });
  };
  cleanups.push(() => {
    console.info = original;
    delete global.__SOEDITOR_CARET_DEBUG__;
  });
  return () => latest;
}

export async function mountCaretParityHarness(
  engine: CaretParityEngine,
  document_: CaretParityDocument,
  cleanups: Array<() => void>,
): Promise<CaretParityHarness> {
  const readCaret = captureCaretDebug(engine, cleanups);
  const editor = createTestEditor(CaretParityFixtureExtension);
  cleanups.push(() => editor.dispose());
  editor.update(() => $seedDocument(document_), { discrete: true });
  const host = document.createElement("div");
  host.setAttribute("data-caret-parity-engine", engine);
  host.style.cssText =
    engine === "dom"
      ? `width:${CARET_PARITY_WIDTH}px;padding:0;margin:0;` +
        "font-family:monospace;font-size:16px;line-height:24px;" +
        "white-space:pre-wrap;"
      : `width:${CARET_PARITY_WIDTH}px;height:${CARET_PARITY_HEIGHT}px;` +
        "padding:0;margin:0;";
  document.body.append(host);
  const surface =
    engine === "dom"
      ? attachDomSurface(editor, { mode: "dom", root: host })
      : attachTestSurface(editor, {
          mode: "canvas",
          container: host,
          options: {
            width: CARET_PARITY_WIDTH,
            height: CARET_PARITY_HEIGHT,
            padding: 0,
            textStyle: {
              heightMultiplier: CARET_PARITY_LINE_HEIGHT / 16,
            },
          },
        });
  cleanups.push(() => surface.dispose());
  await surface.ready;
  surface.focus();
  await settle();

  const canvasTarget = (): HTMLCanvasElement => {
    const canvas = host.querySelector<HTMLCanvasElement>(
      "[data-soeditor-canvas-target]",
    );
    if (canvas === null) throw new Error("missing Canvas target");
    return canvas;
  };
  const canvasLayout = () =>
    layoutEditorStateForTest(editor, {
      width: CARET_PARITY_WIDTH,
      padding: 0,
      lineHeight: CARET_PARITY_LINE_HEIGHT,
    });
  const canvasBlock = (paragraphIndex: number) => {
    const block = canvasLayout().blocks[paragraphIndex];
    if (block?.paragraph === undefined || block.paragraphOrigin === undefined) {
      throw new Error(`missing Canvas paragraph ${paragraphIndex}`);
    }
    return block;
  };
  const canvasRect = (
    paragraphIndex: number,
    start: number,
    end: number,
  ): DOMRect => {
    const block = canvasBlock(paragraphIndex);
    const rects = block.paragraph!.selectionRects({ start, end }).rects;
    if (rects.length === 0) throw new Error("missing Canvas range rect");
    const origin = canvasTarget().getBoundingClientRect();
    const left = Math.min(...rects.map((rect) => rect.x));
    const right = Math.max(...rects.map((rect) => rect.x + rect.width));
    const top = Math.min(...rects.map((rect) => rect.y));
    const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
    return new DOMRect(
      origin.left + block.paragraphOrigin!.x + left,
      origin.top + block.paragraphOrigin!.y + top,
      right - left,
      bottom - top,
    );
  };
  const harness: CaretParityHarness = {
    engine,
    editor,
    host,
    async select(selection) {
      editor.update(
        () => {
          if (selection.kind === "none") {
            $setSelection(null);
            return;
          }
          if (selection.kind === "node") {
            const next = $createNodeSelection();
            for (const path of selection.nodes)
              next.add($nodeAtPath(path).getKey());
            $setSelection(next);
            return;
          }
          const next = $createRangeSelection();
          next.anchor.set(
            $nodeAtPath(selection.anchor.path).getKey(),
            selection.anchor.offset,
            selection.anchor.type,
          );
          next.focus.set(
            $nodeAtPath(selection.focus.path).getKey(),
            selection.focus.offset,
            selection.focus.type,
          );
          $setSelection(next);
        },
        { discrete: true },
      );
      await settle();
    },
    async press(keys) {
      await userEvent.keyboard(keys);
      await settle();
    },
    async clickAt(point, options) {
      if (options?.shift === true) await userEvent.keyboard("{Shift>}");
      if (engine === "canvas") {
        const target = canvasTarget();
        const rect = target.getBoundingClientRect();
        await userEvent.click(target, {
          position: { x: point.x - rect.left, y: point.y - rect.top },
        });
      } else {
        const rect = host.getBoundingClientRect();
        await userEvent.click(host, {
          position: { x: point.x - rect.left, y: point.y - rect.top },
        });
      }
      if (options?.shift === true) await userEvent.keyboard("{/Shift}");
      await settle();
    },
    selection: () => readSelectionSnapshot(editor),
    caret: readCaret,
    presentationCaret() {
      if (engine === "canvas") {
        const stop = readCaret()?.raw.inlineCaret as
          | { partId: string; localOffset: number; action: string }
          | null
          | undefined;
        if (stop == null || !stop.action.startsWith("presentation-")) {
          return null;
        }
        return Object.freeze({ part: stop.partId, offset: stop.localOffset });
      }
      return domPresentationStop(host);
    },
    document: () => readDocumentSnapshot(editor),
    textRect(path, start, end) {
      if (engine === "dom") {
        const element = editor.getElementByKey(keyAtPath(path));
        const text = element?.firstChild;
        if (text == null) throw new Error(`missing DOM text at ${path}`);
        const domRange = document.createRange();
        domRange.setStart(text, start);
        domRange.setEnd(text, end);
        return domRange.getBoundingClientRect();
      }
      const [paragraphIndex, visualStart] = canvasSourceOffset(path, start);
      const [, visualEnd] = canvasSourceOffset(path, end);
      return canvasRect(paragraphIndex, visualStart, visualEnd);
    },
    shellGlyphRect(ownerPath, part, graphemeIndex) {
      if (engine === "dom") {
        const owner = editor.getElementByKey(keyAtPath(ownerPath));
        const element = owner?.querySelector<HTMLElement>(
          `[${SOEDITOR_INLINE_CARET_PART_ATTRIBUTE}="${part}"]`,
        );
        const text = element?.firstChild;
        if (text == null) throw new Error(`missing DOM shell part ${part}`);
        const bounds = graphemeBoundaries(text.textContent ?? "");
        const domRange = document.createRange();
        domRange.setStart(text, bounds[graphemeIndex]!);
        domRange.setEnd(text, bounds[graphemeIndex + 1]!);
        return domRange.getBoundingClientRect();
      }
      const paragraphIndex = paragraphIndexOf(ownerPath);
      const block = canvasBlock(paragraphIndex);
      const key = keyAtPath(ownerPath);
      const run = block.inlineDecorationCaretRuns?.find(
        (candidate) => candidate.ownerKey === key && candidate.partId === part,
      );
      if (run === undefined) throw new Error(`missing Canvas shell ${part}`);
      const bounds = graphemeBoundaries(block.text.slice(run.start, run.end));
      return canvasRect(
        paragraphIndex,
        run.start + bounds[graphemeIndex]!,
        run.start + bounds[graphemeIndex + 1]!,
      );
    },
    ownerRect(path) {
      if (engine === "dom") {
        const element = editor.getElementByKey(keyAtPath(path));
        if (element === null) throw new Error(`missing DOM owner at ${path}`);
        return element.getBoundingClientRect();
      }
      const [paragraphIndex, start, end] = canvasNodeRange(path);
      return canvasRect(paragraphIndex, start, end);
    },
    paragraphRect(paragraphIndex) {
      if (engine === "dom") {
        const paragraph = host.children[paragraphIndex];
        if (paragraph === undefined) throw new Error("missing DOM paragraph");
        return paragraph.getBoundingClientRect();
      }
      const block = canvasBlock(paragraphIndex);
      const origin = canvasTarget().getBoundingClientRect();
      return new DOMRect(
        origin.left + block.paragraphOrigin!.x,
        origin.top + block.paragraphOrigin!.y,
        CARET_PARITY_WIDTH,
        CARET_PARITY_LINE_HEIGHT,
      );
    },
    dispose() {
      surface.dispose();
    },
  };

  function keyAtPath(path: CaretParityPath): string {
    return editor.getEditorState().read(() => $nodeAtPath(path).getKey());
  }

  function paragraphIndexOf(path: CaretParityPath): number {
    return Number(path.split("/")[0]);
  }

  /** Map a source text point to this engine's paragraph-local UTF-16 offset. */
  function canvasSourceOffset(
    path: CaretParityPath,
    offset: number,
  ): readonly [number, number] {
    const paragraphIndex = paragraphIndexOf(path);
    const block = canvasBlock(paragraphIndex);
    const index = block.textNodeKeys.indexOf(keyAtPath(path));
    const textRange = block.textNodeRanges[index];
    if (textRange === undefined) {
      throw new Error(`missing Canvas text range at ${path}`);
    }
    return [paragraphIndex, textRange.start + offset];
  }

  function canvasNodeRange(
    path: CaretParityPath,
  ): readonly [number, number, number] {
    const paragraphIndex = paragraphIndexOf(path);
    const block = canvasBlock(paragraphIndex);
    const key = keyAtPath(path);
    const atom = block.atomRuns?.find((candidate) => candidate.key === key);
    if (atom !== undefined) return [paragraphIndex, atom.start, atom.end];
    const parts = (block.inlineDecorationCaretRuns ?? []).filter(
      (candidate) => candidate.ownerKey === key,
    );
    if (parts.length === 0) {
      throw new Error(`missing Canvas owner at ${path}`);
    }
    return [
      paragraphIndex,
      Math.min(...parts.map((part) => part.start)),
      Math.max(...parts.map((part) => part.end)),
    ];
  }

  return harness;
}

/**
 * Resolve the DOM boundary indicator's x back to the shell part grapheme edge
 * it paints at, using the browser's own shaping geometry.
 */
function domPresentationStop(
  host: HTMLElement,
): CaretParityPresentationStop | null {
  const indicator = document.body.querySelector<HTMLElement>(
    "[data-soeditor-inline-caret-boundary-indicator]",
  );
  if (indicator === null) return null;
  const x = indicator.getBoundingClientRect().left;
  let best: { stop: CaretParityPresentationStop; distance: number } | null =
    null;
  for (const part of host.querySelectorAll<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_PART_ATTRIBUTE}]:not([${SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE}])`,
  )) {
    const text = part.firstChild;
    const value = text?.textContent ?? "";
    if (text === null || value.length === 0) continue;
    for (const boundary of graphemeBoundaries(value)) {
      const domRange = document.createRange();
      domRange.setStart(text, boundary);
      domRange.setEnd(text, boundary);
      const rects = domRange.getClientRects();
      const edge =
        rects.length > 0
          ? rects[0]!.left
          : boundary === 0
            ? part.getBoundingClientRect().left
            : part.getBoundingClientRect().right;
      const distance = Math.abs(edge - x);
      if (best === null || distance < best.distance) {
        best = {
          stop: Object.freeze({
            part: part.getAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE)!,
            offset: boundary,
          }),
          distance,
        };
      }
    }
  }
  return best !== null && best.distance <= 1.5 ? best.stop : null;
}

export function graphemeBoundaries(value: string): readonly number[] {
  const boundaries = [0];
  for (const segment of new Intl.Segmenter(undefined, {
    granularity: "grapheme",
  }).segment(value)) {
    boundaries.push(segment.index + segment.segment.length);
  }
  return boundaries;
}

export async function settle(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
