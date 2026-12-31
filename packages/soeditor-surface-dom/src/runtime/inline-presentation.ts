import {
  $getNodeByKey,
  $getRoot,
  $isElementNode,
  $isTextNode,
  setDOMUnmanaged,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
} from "lexical";

import {
  SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
  registeredDomInlineCaretOwnerAncestor,
  setDomInlineCaretOwnerTarget,
  setDomInlineCaretPartBoundaryTarget,
} from "./inline-caret-protocol.js";
import { registerDomInlineCaretPolicy } from "./inline-caret-runtime.js";

export const SOEDITOR_DOM_PRESENTATION_HOST_ATTRIBUTE =
  "data-soeditor-dom-presentation-host";
export const SOEDITOR_DOM_PRESENTATION_SLOT_ATTRIBUTE =
  "data-soeditor-dom-presentation-slot";
export const SOEDITOR_DOM_PRESENTATION_PART_ATTRIBUTE =
  "data-soeditor-dom-presentation-part";

const PRESENTATION_CARET_POLICY_ID =
  "@soeditor/surface-dom/inline-presentation";

const VOID_TAGS = new Set([
  "AREA",
  "BASE",
  "BR",
  "COL",
  "EMBED",
  "HR",
  "IMG",
  "INPUT",
  "LINK",
  "META",
  "PARAM",
  "SOURCE",
  "TRACK",
  "WBR",
]);

export interface DomInlineDecoration {
  readonly id: string;
  readonly signature: string;
  readonly tagName?: "span" | "del" | "ins";
  readonly className?: string;
  readonly attributes?: Readonly<Record<string, string>>;
  readonly styles?: Readonly<Record<string, string>>;
  readonly caretPolicy?: "owner-before" | "owner-after";
  render(document: Document): Node;
  onClick?(event: MouseEvent): void;
}

export interface DomInlinePresentation {
  readonly before?: readonly DomInlineDecoration[];
  readonly after?: readonly DomInlineDecoration[];
  readonly classes?: readonly string[];
  readonly attributes?: Readonly<Record<string, string | null>>;
  readonly styles?: Readonly<Record<string, string | null>>;
}

export interface DomInlinePresentationSource {
  readonly id: string;
  /** Optional key set limiting DOM reconciliation to active nodes. */
  $keys?(): Iterable<NodeKey>;
  /** Called in the active EditorState read scope; return undefined for untouched nodes. */
  $read(node: LexicalNode): DomInlinePresentation | undefined;
  /** Presentation-only invalidations without writing EditorState. */
  subscribe(listener: () => void): () => void;
}

const hostSlots = new WeakMap<HTMLElement, HTMLElement>();

/** Associate a DOM presentation host wrapper with its inner Lexical DOM slot. */
export function bindDomPresentationSlot(
  host: HTMLElement,
  slot: HTMLElement,
): void {
  host.setAttribute(SOEDITOR_DOM_PRESENTATION_HOST_ATTRIBUTE, "");
  slot.setAttribute(SOEDITOR_DOM_PRESENTATION_SLOT_ATTRIBUTE, "");
  hostSlots.set(host, slot);
}

export function getDomPresentationSlot(host: HTMLElement): HTMLElement | null {
  return hostSlots.get(host) ?? null;
}

interface MountedDecoration {
  readonly element: HTMLElement;
  readonly side: "before" | "after";
  readonly id: string;
  readonly signature: string;
  readonly onClick: ((event: MouseEvent) => void) | undefined;
}

interface AppliedNodeState {
  target: HTMLElement;
  classes: Set<string>;
  attributes: Map<string, string | null>;
  styles: Map<string, string>;
  decorations: MountedDecoration[];
  caretBoundHost: HTMLElement | null;
}

interface RegisteredSource {
  readonly id: string;
  readonly $keys: (() => Iterable<NodeKey>) | undefined;
  readonly $read: (node: LexicalNode) => DomInlinePresentation | undefined;
  readonly unsubscribe: () => void;
}

interface MergedNodePlan {
  readonly key: NodeKey;
  readonly isText: boolean;
  readonly isEmptyText: boolean;
  readonly before: readonly DomInlineDecoration[];
  readonly after: readonly DomInlineDecoration[];
  readonly classes: readonly string[];
  readonly attributes: ReadonlyMap<string, string | null>;
  readonly styles: ReadonlyMap<string, string | null>;
}

interface DomInlinePresentationRuntime {
  readonly sources: Map<string, RegisteredSource>;
  readonly applied: Map<NodeKey, AppliedNodeState>;
  readonly decorationMeta: WeakMap<HTMLElement, MountedDecoration>;
  readonly activeCaretHosts: Set<NodeKey>;
  render(): void;
  dispose(): void;
}

const runtimes = new WeakMap<LexicalEditor, DomInlinePresentationRuntime>();

function assertSourceId(id: string): void {
  if (typeof id !== "string" || id.trim().length === 0) {
    throw new TypeError(
      "Dom inline presentation source requires a non-empty id",
    );
  }
}

function collectAllKeys(): NodeKey[] {
  const keys: NodeKey[] = [];
  const visit = (node: LexicalNode): void => {
    keys.push(node.getKey());
    if ($isElementNode(node)) {
      for (const child of node.getChildren()) visit(child);
    }
  };
  visit($getRoot());
  return keys;
}

function resolveVisualTarget(dom: HTMLElement): HTMLElement {
  const slot = getDomPresentationSlot(dom);
  if (slot !== null) return slot;
  const content = dom.querySelector<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE}]`,
  );
  return content ?? dom;
}

function resolveDecorationMount(dom: HTMLElement): {
  readonly container: HTMLElement;
  readonly anchor: HTMLElement | null;
} | null {
  const slot = getDomPresentationSlot(dom);
  if (slot !== null && slot.parentElement === dom) {
    return { container: dom, anchor: slot };
  }
  const content = dom.querySelector<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE}]`,
  );
  if (content !== null && content.parentElement !== null) {
    return { container: content.parentElement, anchor: content };
  }
  if (VOID_TAGS.has(dom.tagName)) return null;
  return { container: dom, anchor: null };
}

function clearAppliedState(
  state: AppliedNodeState,
  decorationMeta: WeakMap<HTMLElement, MountedDecoration>,
): void {
  for (const cls of state.classes) {
    state.target.classList.remove(cls);
  }
  state.classes.clear();
  for (const [name, previous] of state.attributes) {
    if (previous === null) state.target.removeAttribute(name);
    else state.target.setAttribute(name, previous);
  }
  state.attributes.clear();
  for (const [prop, previous] of state.styles) {
    if (previous) state.target.style.setProperty(prop, previous);
    else state.target.style.removeProperty(prop);
  }
  state.styles.clear();
  for (const decoration of state.decorations) {
    decorationMeta.delete(decoration.element);
    decoration.element.remove();
  }
  state.decorations = [];
  if (state.caretBoundHost !== null) {
    setDomInlineCaretOwnerTarget(state.caretBoundHost, null);
    state.caretBoundHost = null;
  }
}

function applyClassesAndAttributes(
  target: HTMLElement,
  state: AppliedNodeState,
  nextClasses: readonly string[],
  nextAttributes: ReadonlyMap<string, string | null>,
  nextStyles: ReadonlyMap<string, string | null>,
): void {
  if (state.target !== target) {
    for (const cls of state.classes) state.target.classList.remove(cls);
    state.classes.clear();
    for (const [name, previous] of state.attributes) {
      if (previous === null) state.target.removeAttribute(name);
      else state.target.setAttribute(name, previous);
    }
    state.attributes.clear();
    for (const [prop, previous] of state.styles) {
      if (previous) state.target.style.setProperty(prop, previous);
      else state.target.style.removeProperty(prop);
    }
    state.styles.clear();
    state.target = target;
  }

  const desiredClasses = new Set(nextClasses);
  for (const existing of [...state.classes]) {
    if (!desiredClasses.has(existing)) {
      target.classList.remove(existing);
      state.classes.delete(existing);
    }
  }
  for (const cls of desiredClasses) {
    if (!state.classes.has(cls)) {
      target.classList.add(cls);
      state.classes.add(cls);
    }
  }

  for (const [name, previous] of [...state.attributes]) {
    if (!nextAttributes.has(name)) {
      if (previous === null) target.removeAttribute(name);
      else target.setAttribute(name, previous);
      state.attributes.delete(name);
    }
  }
  for (const [name, value] of nextAttributes) {
    if (!state.attributes.has(name)) {
      state.attributes.set(name, target.getAttribute(name));
    }
    if (value === null) target.removeAttribute(name);
    else if (target.getAttribute(name) !== value)
      target.setAttribute(name, value);
  }

  for (const [prop, previous] of [...state.styles]) {
    if (!nextStyles.has(prop)) {
      if (previous) target.style.setProperty(prop, previous);
      else target.style.removeProperty(prop);
      state.styles.delete(prop);
    }
  }
  for (const [prop, value] of nextStyles) {
    if (!state.styles.has(prop)) {
      state.styles.set(prop, target.style.getPropertyValue(prop));
    }
    if (value === null) target.style.removeProperty(prop);
    else if (target.style.getPropertyValue(prop) !== value)
      target.style.setProperty(prop, value);
  }
}

function buildDecorationElement(
  doc: Document,
  side: "before" | "after",
  key: NodeKey,
  decoration: DomInlineDecoration,
  bindCaret: boolean,
): HTMLElement {
  const element = doc.createElement(decoration.tagName ?? "span");
  element.setAttribute(SOEDITOR_DOM_PRESENTATION_PART_ATTRIBUTE, side);
  element.contentEditable = "false";
  if (decoration.className) element.className = decoration.className;
  if (decoration.attributes) {
    for (const [name, value] of Object.entries(decoration.attributes)) {
      element.setAttribute(name, value);
    }
  }
  if (decoration.styles) {
    for (const [prop, value] of Object.entries(decoration.styles)) {
      element.style.setProperty(prop, value);
    }
  }
  if (bindCaret && decoration.caretPolicy) {
    element.setAttribute(
      SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
      `${side}-${decoration.id}`,
    );
    element.setAttribute(
      SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
      decoration.caretPolicy,
    );
    element.setAttribute(
      SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
      decoration.caretPolicy,
    );
    element.setAttribute(
      SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
      decoration.caretPolicy,
    );
    setDomInlineCaretPartBoundaryTarget(element, { nodeKey: key });
  }
  element.append(decoration.render(doc));
  setDOMUnmanaged(element, { captureSelection: true });
  return element;
}

function createRuntime(editor: LexicalEditor): DomInlinePresentationRuntime {
  const sources = new Map<string, RegisteredSource>();
  const applied = new Map<NodeKey, AppliedNodeState>();
  const decorationMeta = new WeakMap<HTMLElement, MountedDecoration>();
  const activeCaretHosts = new Set<NodeKey>();
  let disposed = false;
  let rendering = false;

  const unregisterCaretPolicy = registerDomInlineCaretPolicy(editor, {
    id: PRESENTATION_CARET_POLICY_ID,
    resolveOwnerAccess(_editor, target, owner) {
      if (!activeCaretHosts.has(target.nodeKey)) {
        return { status: "inactive" };
      }
      const node = $getNodeByKey(target.nodeKey);
      if (
        !$isTextNode(node) ||
        !node.isAttached() ||
        target.instanceId !== node.getKey() ||
        editor.getElementByKey(node.getKey()) !== owner
      ) {
        return { status: "inactive" };
      }
      return { status: "active", content: "editable" };
    },
  });

  const handleDecorationPointer = (event: MouseEvent): void => {
    const root = editor.getRootElement();
    const target = event.target;
    const view = root?.ownerDocument.defaultView;
    if (!root || !view || !(target instanceof view.Element)) return;
    const part = target.closest<HTMLElement>(
      `[${SOEDITOR_DOM_PRESENTATION_PART_ATTRIBUTE}]`,
    );
    if (!part || !root.contains(part)) return;
    const meta = decorationMeta.get(part);
    if (!meta) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "click") {
      meta.onClick?.(event);
    }
  };

  const render = (): void => {
    if (disposed || rendering) return;
    const root = editor.getRootElement();
    if (!root) return;
    rendering = true;
    try {
      const plans = editor.read("latest", (): Map<NodeKey, MergedNodePlan> => {
        const candidateKeys = new Set<NodeKey>(applied.keys());
        let scanAll = false;
        for (const source of sources.values()) {
          if (source.$keys) {
            for (const key of source.$keys()) candidateKeys.add(key);
          } else {
            scanAll = true;
          }
        }
        if (scanAll) {
          for (const key of collectAllKeys()) candidateKeys.add(key);
        }
        const merged = new Map<NodeKey, MergedNodePlan>();
        for (const key of candidateKeys) {
          const node = $getNodeByKey(key);
          if (!node || !node.isAttached()) continue;
          const before: DomInlineDecoration[] = [];
          const after: DomInlineDecoration[] = [];
          const classes: string[] = [];
          const attributes = new Map<string, string | null>();
          const styles = new Map<string, string | null>();
          let hasAny = false;
          for (const source of sources.values()) {
            const presentation = source.$read(node);
            if (!presentation) continue;
            hasAny = true;
            if (presentation.before) before.push(...presentation.before);
            if (presentation.after) after.push(...presentation.after);
            if (presentation.classes) classes.push(...presentation.classes);
            if (presentation.attributes) {
              for (const [attr, val] of Object.entries(
                presentation.attributes,
              )) {
                attributes.set(attr, val);
              }
            }
            if (presentation.styles) {
              for (const [prop, val] of Object.entries(presentation.styles)) {
                styles.set(prop, val);
              }
            }
          }
          if (hasAny) {
            merged.set(key, {
              key,
              isText: $isTextNode(node),
              isEmptyText: $isTextNode(node) && node.getTextContentSize() === 0,
              before,
              after,
              classes,
              attributes,
              styles,
            });
          }
        }
        return merged;
      });

      activeCaretHosts.clear();

      for (const [key, state] of [...applied]) {
        if (!plans.has(key) || !editor.getElementByKey(key)) {
          clearAppliedState(state, decorationMeta);
          applied.delete(key);
        }
      }

      const doc = root.ownerDocument;
      for (const [key, plan] of plans) {
        const dom = editor.getElementByKey(key);
        if (!dom) continue;
        const visualTarget = resolveVisualTarget(dom);
        let state = applied.get(key);
        if (!state) {
          state = {
            target: visualTarget,
            classes: new Set(),
            attributes: new Map(),
            styles: new Map(),
            decorations: [],
            caretBoundHost: null,
          };
          applied.set(key, state);
        }

        applyClassesAndAttributes(
          visualTarget,
          state,
          plan.classes,
          plan.attributes,
          plan.styles,
        );

        const isHostWrapper = getDomPresentationSlot(dom) !== null;
        const insideOuterOwner =
          registeredDomInlineCaretOwnerAncestor(dom.parentElement) !== null;
        const needsCaretPolicy =
          plan.isText &&
          isHostWrapper &&
          !insideOuterOwner &&
          (plan.before.some((item) => item.caretPolicy !== undefined) ||
            (plan.isEmptyText &&
              plan.after.some((item) => item.caretPolicy !== undefined)));

        if (needsCaretPolicy) {
          activeCaretHosts.add(key);
          if (state.caretBoundHost !== dom) {
            if (state.caretBoundHost !== null) {
              setDomInlineCaretOwnerTarget(state.caretBoundHost, null);
            }
            setDomInlineCaretOwnerTarget(dom, {
              policyId: PRESENTATION_CARET_POLICY_ID,
              nodeKey: key,
              instanceId: key,
            });
            state.caretBoundHost = dom;
          }
        } else if (state.caretBoundHost !== null) {
          setDomInlineCaretOwnerTarget(state.caretBoundHost, null);
          state.caretBoundHost = null;
        }

        const mount = resolveDecorationMount(dom);
        const desiredList: Array<{
          readonly side: "before" | "after";
          readonly item: DomInlineDecoration;
        }> = [
          ...plan.before.map((item) => ({ side: "before" as const, item })),
          ...plan.after.map((item) => ({ side: "after" as const, item })),
        ];

        if (!mount || desiredList.length === 0) {
          for (const existing of state.decorations) {
            decorationMeta.delete(existing.element);
            existing.element.remove();
          }
          state.decorations = [];
          continue;
        }

        const isMountedInPlace =
          state.decorations.length === desiredList.length &&
          state.decorations.every((existing, index) => {
            const desired = desiredList[index]!;
            return (
              existing.side === desired.side &&
              existing.id === desired.item.id &&
              existing.signature === desired.item.signature &&
              existing.element.parentElement === mount.container
            );
          });

        if (isMountedInPlace) {
          // Keep onClick references fresh even when DOM is reused.
          state.decorations = state.decorations.map((existing, index) => {
            const nextMeta: MountedDecoration = {
              ...existing,
              onClick: desiredList[index]!.item.onClick,
            };
            decorationMeta.set(existing.element, nextMeta);
            return nextMeta;
          });
          continue;
        }

        for (const existing of state.decorations) {
          decorationMeta.delete(existing.element);
          existing.element.remove();
        }
        state.decorations = [];

        const beforeFragment = doc.createDocumentFragment();
        const afterFragment = doc.createDocumentFragment();
        const nextDecorations: MountedDecoration[] = [];
        for (const { side, item } of desiredList) {
          const element = buildDecorationElement(
            doc,
            side,
            key,
            item,
            needsCaretPolicy,
          );
          const meta: MountedDecoration = {
            element,
            side,
            id: item.id,
            signature: item.signature,
            onClick: item.onClick,
          };
          decorationMeta.set(element, meta);
          nextDecorations.push(meta);
          if (side === "before") beforeFragment.append(element);
          else afterFragment.append(element);
        }

        if (beforeFragment.childNodes.length > 0) {
          mount.container.insertBefore(
            beforeFragment,
            mount.anchor ?? mount.container.firstChild,
          );
        }
        if (afterFragment.childNodes.length > 0) {
          if (mount.anchor !== null) {
            mount.container.insertBefore(
              afterFragment,
              mount.anchor.nextSibling,
            );
          } else {
            mount.container.append(afterFragment);
          }
        }
        state.decorations = nextDecorations;
      }
    } finally {
      rendering = false;
    }
  };

  const unregisterRoot = editor.registerRootListener((nextRoot, prevRoot) => {
    prevRoot?.removeEventListener("mousedown", handleDecorationPointer, true);
    prevRoot?.removeEventListener("click", handleDecorationPointer, true);
    for (const state of applied.values()) {
      clearAppliedState(state, decorationMeta);
    }
    applied.clear();
    activeCaretHosts.clear();
    if (nextRoot) {
      nextRoot.addEventListener("mousedown", handleDecorationPointer, true);
      nextRoot.addEventListener("click", handleDecorationPointer, true);
      render();
    }
  });

  const unregisterUpdate = editor.registerUpdateListener(() => {
    render();
  });

  return {
    sources,
    applied,
    decorationMeta,
    activeCaretHosts,
    render,
    dispose() {
      if (disposed) return;
      disposed = true;
      unregisterUpdate();
      unregisterRoot();
      unregisterCaretPolicy();
      const root = editor.getRootElement();
      root?.removeEventListener("mousedown", handleDecorationPointer, true);
      root?.removeEventListener("click", handleDecorationPointer, true);
      for (const state of applied.values()) {
        clearAppliedState(state, decorationMeta);
      }
      applied.clear();
      activeCaretHosts.clear();
      runtimes.delete(editor);
    },
  };
}

/**
 * Register a Surface-DOM inline presentation source symmetric to
 * CanvasSurfaceExtension's `registerInlinePresentationSource`.
 *
 * The DOM Surface owns unmanaged decoration lifecycle, class/attribute
 * restoration, pointer click interception, and conditional inline-caret
 * boundary binding without colliding with outer inline owners.
 */
export function registerDomInlinePresentationSource(
  editor: LexicalEditor,
  source: DomInlinePresentationSource,
): () => void {
  if (typeof source !== "object" || source === null) {
    throw new TypeError("Dom inline presentation source must be an object");
  }
  assertSourceId(source.id);
  if (typeof source.$read !== "function") {
    throw new TypeError(
      "Dom inline presentation source requires a $read function",
    );
  }
  if (typeof source.subscribe !== "function") {
    throw new TypeError(
      "Dom inline presentation source requires a subscribe function",
    );
  }
  if (source.$keys !== undefined && typeof source.$keys !== "function") {
    throw new TypeError(
      "Dom inline presentation source $keys must be a function",
    );
  }

  let runtime = runtimes.get(editor);
  if (!runtime) {
    runtime = createRuntime(editor);
    runtimes.set(editor, runtime);
  }
  if (runtime.sources.has(source.id)) {
    throw new TypeError(
      `Duplicate Dom inline presentation source id: ${source.id}`,
    );
  }

  let active = true;
  const currentRuntime = runtime;
  const unsubscribe = source.subscribe(() => {
    if (!active) return;
    currentRuntime.render();
  });

  currentRuntime.sources.set(source.id, {
    id: source.id,
    $keys: source.$keys,
    $read: source.$read,
    unsubscribe,
  });
  currentRuntime.render();

  return () => {
    if (!active) return;
    active = false;
    const entry = currentRuntime.sources.get(source.id);
    currentRuntime.sources.delete(source.id);
    try {
      entry?.unsubscribe();
    } finally {
      if (currentRuntime.sources.size === 0) {
        currentRuntime.dispose();
      } else {
        currentRuntime.render();
      }
    }
  };
}
