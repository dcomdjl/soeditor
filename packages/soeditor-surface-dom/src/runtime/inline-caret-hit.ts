import {
  adjacentInlineCaretStop,
  extendedGraphemeBoundaries,
  groupInlineCaretStops,
  isInlineCaretAction,
  isInlineCaretGraphemeBoundary,
  isInlineCaretSpanGraphemeAligned,
  isPresentationInlineCaretAction,
  nearestInlineCaretOccurrence,
  resolveInlineCaretActionAtOffset,
  sideOwnedByGrapheme,
  type InlineCaretAction,
  type InlineCaretAffinity,
  type InlineCaretPartPolicy,
  type InlineCaretPartSnapshot,
  type InlineCaretStopGeometry,
  type InlineCaretStopGroup,
  type InlineCaretVisualStop,
} from "@soeditor/render-kernel";
import {
  SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
  registeredDomInlineCaretOwnerAncestor,
} from "./inline-caret-protocol.js";

interface DomInlineCaretHit {
  readonly partId: string;
  readonly textLength: number;
  readonly localOffset: number;
  readonly action: InlineCaretAction;
  readonly affinity?: DomInlineCaretAffinity;
}

export type DomInlineCaretAffinity = InlineCaretAffinity;

interface DomInlineCaretOccurrence extends InlineCaretStopGeometry {
  readonly affinity: DomInlineCaretAffinity;
}

/**
 * Prove the physical outward side of a real logical text edge. The enclosing
 * paragraph's base direction is insufficient for mixed bidi runs.
 */
export function domTextBoundaryOutwardDirection(
  element: HTMLElement,
  first: boolean,
): "left" | "right" | null {
  const navigation = domTextBoundaryNavigation(element, first);
  if (navigation !== null) return navigation.direction;
  // Only a genuinely empty independent paragraph has no bidi glyph run to
  // query. Its own formatting direction defines the empty content boundary.
  const view = element.ownerDocument.defaultView;
  const style = view?.getComputedStyle(element);
  if (
    (element.textContent?.length ?? 0) !== 0 ||
    (style?.display !== "inline-block" && style?.display !== "block") ||
    !Array.from(element.getClientRects()).some(
      (rect) => rect.width > 0 && rect.height > 0,
    )
  )
    return null;
  return first !== (style.direction === "rtl") ? "left" : "right";
}

export function domTextBoundaryNavigation(
  element: HTMLElement,
  first: boolean,
): {
  readonly direction: "left" | "right";
  readonly text: Text;
  readonly inwardOffset: number;
  readonly glyphRect: DOMRect;
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
  readonly afterLastPaint: boolean;
} | null {
  const filter = element.ownerDocument.defaultView?.NodeFilter;
  if (filter === undefined) return null;
  const walker = element.ownerDocument.createTreeWalker(
    element,
    filter.SHOW_TEXT,
  );
  const texts: Text[] = [];
  let current = walker.nextNode();
  while (current !== null) {
    if ((current.textContent?.length ?? 0) > 0) texts.push(current as Text);
    current = walker.nextNode();
  }
  const text = first ? texts[0] : texts.at(-1);
  if (text === undefined) return null;
  const boundaries = extendedGraphemeBoundaries(text.data);
  if (boundaries === null) return null;
  const indices = boundaries.slice(0, -1).map((_, index) => index);
  if (!first) indices.reverse();
  for (const index of indices) {
    const start = boundaries[index]!;
    const end = boundaries[index + 1]!;
    const geometry = graphemeEdgeGeometry(text, start, end, true);
    if (geometry === null) continue;
    if (!first && end < (text.textContent?.length ?? 0)) {
      // A trailing invisible bidi control can end its embedding at another
      // physical caret. Query that real endpoint instead of treating the
      // last painted RTL glyph as the source's final position.
      const endpoint = text.ownerDocument.createRange();
      endpoint.setStart(text, text.textContent?.length ?? 0);
      endpoint.collapse(true);
      const rect = endpoint.getBoundingClientRect();
      if (rect.height > 0 && Math.abs(rect.x - geometry.logicalEndX) > 0.01) {
        for (
          let candidate = 0;
          candidate < boundaries.length - 1;
          candidate++
        ) {
          const a = boundaries[candidate]!;
          const b = boundaries[candidate + 1]!;
          const next = graphemeEdgeGeometry(text, a, b, true);
          if (
            next === null ||
            next.rect.bottom <= rect.top ||
            next.rect.top >= rect.bottom
          )
            continue;
          const atStart = Math.abs(next.logicalStartX - rect.x) <= 0.01;
          const atEnd = Math.abs(next.logicalEndX - rect.x) <= 0.01;
          if (!atStart && !atEnd) continue;
          return {
            direction:
              rect.x < next.rect.left + next.rect.width / 2 ? "left" : "right",
            text,
            inwardOffset: atStart ? b : a,
            glyphRect: next.rect,
            x: rect.x,
            top: next.rect.top,
            bottom: next.rect.bottom,
            afterLastPaint: true,
          };
        }
      }
    }
    const forward = geometry.logicalEndX > geometry.logicalStartX;
    return {
      direction: first
        ? forward
          ? "left"
          : "right"
        : forward
          ? "right"
          : "left",
      text,
      inwardOffset: first ? end : start,
      glyphRect: geometry.rect,
      x: first ? geometry.logicalStartX : geometry.logicalEndX,
      top: geometry.rect.top,
      bottom: geometry.rect.bottom,
      afterLastPaint: !first && end < (text.textContent?.length ?? 0),
    };
  }
  return null;
}

export function domInlineCaretHitFromPoint(
  part: HTMLElement,
  clientX: number,
  clientY: number,
  graphemeContext?: HTMLElement,
): DomInlineCaretHit | null {
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  const policy = inlineCaretPartPolicy(part);
  const partId = part.getAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE) ?? "";
  const sourceFree = !part.hasAttribute(
    SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  );
  const sourceFreeText = sourceFree ? sourceFreeTextSnapshot(part) : null;
  const textLength = sourceFree
    ? (sourceFreeText?.value.length ?? 0)
    : (part.textContent?.length ?? 0);
  if (policy === null || partId.length === 0) return null;
  if (textLength === 0) {
    if (
      sourceFree ||
      policy.start !== "content-first" ||
      policy.end !== "content-last"
    )
      return null;
    const inside = Array.from(part.getClientRects()).some(
      (rect) =>
        rect.width > 0 &&
        rect.height > 0 &&
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom,
    );
    return inside
      ? Object.freeze({
          partId,
          textLength: 0,
          localOffset: 0,
          action: "content-first" as const,
        })
      : null;
  }
  if (sourceFree && sourceFreeText === null) return null;
  if (
    sourceFree &&
    sourceFreeText !== null &&
    !isContextPartGraphemeAligned(
      part,
      sourceFreeText.text,
      sourceFreeText.value.length,
      graphemeContext,
    )
  ) {
    return null;
  }
  const offset = caretOffsetFromPoint(
    part,
    clientX,
    clientY,
    sourceFreeText?.boundaries,
  );
  if (offset !== null) {
    if (
      sourceFree &&
      sourceFreeText !== null &&
      !isContextGraphemeBoundary(
        part,
        sourceFreeText.text,
        offset,
        graphemeContext,
      )
    ) {
      return null;
    }
    const affinity =
      sourceFree && sourceFreeText !== null
        ? nearestInlineCaretOccurrence(
            domInlineCaretOccurrencesAtLocalOffset(part, offset),
            clientX,
            clientY,
          )?.affinity
        : undefined;
    const hit = resolvedDomInlineCaretHit(
      policy,
      partId,
      textLength,
      offset,
      affinity,
    );
    if (hit !== null && hit.action !== "preserve") {
      if (
        sourceFree &&
        isPresentationInlineCaretAction(hit.action) &&
        hit.affinity === undefined
      ) {
        return null;
      }
      return hit;
    }
  }
  const edgeOffset = edgeOffsetFromPoint(part, clientX, clientY);
  if (edgeOffset !== null) {
    if (
      sourceFree &&
      sourceFreeText !== null &&
      !isContextGraphemeBoundary(
        part,
        sourceFreeText.text,
        edgeOffset,
        graphemeContext,
      )
    ) {
      return null;
    }
    const affinity =
      sourceFree && sourceFreeText !== null
        ? nearestInlineCaretOccurrence(
            domInlineCaretOccurrencesAtLocalOffset(part, edgeOffset),
            clientX,
            clientY,
          )?.affinity
        : undefined;
    const edgeHit = resolvedDomInlineCaretHit(
      policy,
      partId,
      textLength,
      edgeOffset,
      affinity,
    );
    return edgeHit !== null &&
      isPresentationInlineCaretAction(edgeHit.action) &&
      edgeHit.affinity === undefined
      ? null
      : edgeHit;
  }
  // Source-free geometry must be proven. Never manufacture localOffset=0:
  // the policy runtime will preserve the frozen selection when geometry is
  // unavailable instead of accidentally committing the part's start action.
  return offset === null
    ? null
    : resolvedDomInlineCaretHit(policy, partId, textLength, offset);
}

/**
 * Re-resolve an already known part-local stop against the current DOM
 * protocol/text. Presentation leases use this to fail closed after DOM reuse
 * or product reconfiguration without asking geometry to hit-test again.
 */
export function domInlineCaretHitAtLocalOffset(
  part: HTMLElement,
  localOffset: number,
  graphemeContext?: HTMLElement,
  affinity?: DomInlineCaretAffinity,
): DomInlineCaretHit | null {
  const current = currentDomInlineCaretPart(
    part,
    localOffset,
    graphemeContext,
    affinity,
  );
  return current === null
    ? null
    : resolvedDomInlineCaretHit(
        current.policy,
        current.partId,
        current.textLength,
        localOffset,
        current.affinity,
      );
}

/**
 * Snapshot of a part for kernel stop-address currentness. The affinity is
 * proven only for a source-free part that still paints an occurrence with it.
 */
export function domInlineCaretPartSnapshotAtLocalOffset(
  part: HTMLElement,
  localOffset: number,
  graphemeContext: HTMLElement | undefined,
  affinity: DomInlineCaretAffinity,
): InlineCaretPartSnapshot | null {
  const current = currentDomInlineCaretPart(
    part,
    localOffset,
    graphemeContext,
    affinity,
  );
  return current === null
    ? null
    : Object.freeze({
        partId: current.partId,
        textLength: current.textLength,
        policy: current.policy,
        affinityProven: current.affinity === affinity,
      });
}

function currentDomInlineCaretPart(
  part: HTMLElement,
  localOffset: number,
  graphemeContext: HTMLElement | undefined,
  affinity: DomInlineCaretAffinity | undefined,
): {
  readonly policy: InlineCaretPartPolicy;
  readonly partId: string;
  readonly textLength: number;
  readonly affinity?: DomInlineCaretAffinity;
} | null {
  const policy = inlineCaretPartPolicy(part);
  const partId = part.getAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE) ?? "";
  if (policy === null || partId.length === 0) return null;
  const sourceFree = !part.hasAttribute(
    SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  );
  if (sourceFree) {
    const snapshot = sourceFreeTextSnapshot(part);
    if (
      snapshot === null ||
      !isContextPartGraphemeAligned(
        part,
        snapshot.text,
        snapshot.value.length,
        graphemeContext,
      ) ||
      !snapshot.boundaries.includes(localOffset) ||
      !isContextGraphemeBoundary(
        part,
        snapshot.text,
        localOffset,
        graphemeContext,
      )
    ) {
      return null;
    }
    if (
      affinity !== undefined &&
      !domInlineCaretOccurrencesAtLocalOffset(part, localOffset).some(
        (occurrence) => occurrence.affinity === affinity,
      )
    ) {
      return null;
    }
    return {
      policy,
      partId,
      textLength: snapshot.value.length,
      ...(affinity === undefined ? {} : { affinity }),
    };
  }
  return { policy, partId, textLength: part.textContent?.length ?? 0 };
}

/** Integral MouseEvent coordinates may lie up to one pixel left/above. */
const INTEGRAL_COORDINATE_TOLERANCE = 1;

const precisePointerCoordinates = new WeakMap<
  Document,
  Readonly<{ readonly x: number; readonly y: number }>
>();

/**
 * Record the fractional coordinates of the current pointer gesture. Mouse
 * and click events of the same gesture carry integral coordinates, which
 * cannot decide a glyph seam that Canvas resolves with fractional ones.
 */
export function recordDomPointerCoordinates(event: PointerEvent): void {
  const target = event.target as Node | null;
  const document =
    target === null
      ? null
      : target.nodeType === 9
        ? (target as Document)
        : target.ownerDocument;
  if (document === null) return;
  precisePointerCoordinates.set(
    document,
    Object.freeze({ x: event.clientX, y: event.clientY }),
  );
}

function pointerCoordinates(
  document: Document,
  event: Pick<MouseEvent, "clientX" | "clientY">,
): Readonly<{ x: number; y: number; tolerance: number }> {
  const precise = precisePointerCoordinates.get(document);
  return precise !== undefined &&
    Math.abs(precise.x - event.clientX) < 1 &&
    Math.abs(precise.y - event.clientY) < 1
    ? { x: precise.x, y: precise.y, tolerance: 0 }
    : {
        x: event.clientX,
        y: event.clientY,
        tolerance: INTEGRAL_COORDINATE_TOLERANCE,
      };
}

/**
 * Correct a misattributed native pointer target to the caret part whose
 * glyph advance box contains the viewport point; null keeps the target.
 *
 * Native element hit testing may assign a point inside one part's advance to
 * a neighbour (ink overflow), including surrounding text outside the owner,
 * while Canvas resolves parts with SkParagraph glyph advances. The native
 * target is kept whenever its own box (with a one-pixel tolerance for
 * integral MouseEvent coordinates) contains the point, so only clearly
 * misattributed targets are reassigned. Advance boxes are half-open on the
 * inline axis; the deepest containing part wins.
 */
export function domInlineCaretPartAtPoint(
  scope: HTMLElement,
  nativeTarget: HTMLElement,
  clientX: number,
  clientY: number,
  tolerance = INTEGRAL_COORDINATE_TOLERANCE,
): HTMLElement | null {
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  const within = (rect: DOMRect, tolerance: number): boolean =>
    rect.width > 0 &&
    clientX >= rect.left - tolerance &&
    clientX < rect.right + tolerance &&
    clientY >= rect.top &&
    clientY < rect.bottom;
  const nativeRects = Array.from(nativeTarget.getClientRects()).filter(
    (rect) => rect.width > 0,
  );
  // Without native geometry there is no proof of misattribution.
  if (
    nativeRects.length === 0 ||
    nativeRects.some((rect) => within(rect, tolerance))
  ) {
    return null;
  }
  const range = scope.ownerDocument.createRange();
  let best: HTMLElement | null = null;
  for (const part of scope.querySelectorAll<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_PART_ATTRIBUTE}]`,
  )) {
    if ((part.textContent?.length ?? 0) === 0) continue;
    range.selectNodeContents(part);
    if (!Array.from(range.getClientRects()).some((rect) => within(rect, 0)))
      continue;
    if (best === null || best.contains(part)) best = part;
  }
  return best;
}

/**
 * The pointer target every DOM consumer of inline caret parts must use: the
 * native target, or — when native hit testing misattributed the point — the
 * deepest element inside the caret part whose glyph advance contains it.
 * Caret selection and product activation therefore agree on one target.
 */
export function resolveDomInlinePointerTarget(
  root: HTMLElement,
  event: Pick<MouseEvent, "target" | "clientX" | "clientY">,
): EventTarget | null {
  const view = root.ownerDocument.defaultView;
  const target = event.target;
  const element =
    view !== null && target instanceof view.Element
      ? target
      : view !== null && target instanceof view.Node
        ? target.parentElement
        : null;
  if (element === null || !root.contains(element)) return target;
  const point = pointerCoordinates(root.ownerDocument, event);
  const part = domInlineCaretPartAtPoint(
    root,
    element as HTMLElement,
    point.x,
    point.y,
    point.tolerance,
  );
  if (part === null) return target;
  let deepest: Element = part;
  for (const candidate of part.querySelectorAll("*")) {
    if (!deepest.contains(candidate)) continue;
    const contains = Array.from(candidate.getClientRects()).some(
      (rect) =>
        rect.width > 0 &&
        point.x >= rect.left &&
        point.x < rect.right &&
        point.y >= rect.top &&
        point.y < rect.bottom,
    );
    if (contains) deepest = candidate;
  }
  return deepest;
}

export function domInlineCaretActionFromPoint(
  part: HTMLElement,
  clientX: number,
  clientY: number,
): InlineCaretAction | null {
  const hit = domInlineCaretHitFromPoint(part, clientX, clientY);
  if (hit !== null) return hit.action;
  if (
    !Number.isFinite(clientX) ||
    !Number.isFinite(clientY) ||
    inlineCaretPartPolicy(part) === null ||
    (part.getAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE) ?? "").length ===
      0 ||
    (part.textContent?.length ?? 0) === 0
  ) {
    return null;
  }
  return part.hasAttribute(SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE)
    ? null
    : "preserve";
}

interface DomInlineCaretAdjacentHit extends DomInlineCaretHit {
  readonly part: HTMLElement;
}

/**
 * Resolve one horizontal visual neighbor while the caret is inside read-only
 * presentation text. This keeps navigation inside the shared caret protocol rather than
 * letting a browser normalize DOM-only text into Lexical selection truth.
 */
export function adjacentDomInlineCaretHit(
  owner: HTMLElement,
  part: HTMLElement,
  localOffset: number,
  affinity: DomInlineCaretAffinity,
  direction: "left" | "right",
  graphemeContext?: HTMLElement,
): DomInlineCaretAdjacentHit | null {
  const graph = domInlineCaretVisualGraph(owner, graphemeContext);
  if (graph === null) return null;
  const target = adjacentInlineCaretStop(
    graph,
    (stop) =>
      stop.part === part &&
      stop.localOffset === localOffset &&
      stop.affinity === affinity,
    direction,
  );
  return target === null || target.affinity === undefined
    ? null
    : Object.freeze({
        part: target.part,
        partId: target.partId,
        textLength: target.textLength,
        localOffset: target.localOffset,
        action: target.action,
        affinity: target.affinity,
      });
}

interface DomInlineCaretVisualStop
  extends DomInlineCaretHit, InlineCaretVisualStop {
  readonly part: HTMLElement;
}

function domInlineCaretVisualGraph(
  owner: HTMLElement,
  graphemeContext: HTMLElement | undefined,
): readonly InlineCaretStopGroup<DomInlineCaretVisualStop>[] | null {
  const parts = Array.from(
    owner.querySelectorAll<HTMLElement>(
      `[${SOEDITOR_INLINE_CARET_PART_ATTRIBUTE}]`,
    ),
  ).filter(
    (candidate) => registeredDomInlineCaretOwnerAncestor(candidate) === owner,
  );
  const stops: DomInlineCaretVisualStop[] = [];
  for (let partOrder = 0; partOrder < parts.length; partOrder += 1) {
    const part = parts[partOrder]!;
    const text = firstTextDescendant(part);
    const value = text?.textContent ?? "";
    if (text === null || value.length === 0) continue;
    const boundaries = extendedGraphemeBoundaries(value);
    if (boundaries === null) return null;
    for (let index = 0; index < boundaries.length; index += 1) {
      const localOffset = boundaries[index]!;
      const hit = domInlineCaretHitAtLocalOffset(
        part,
        localOffset,
        graphemeContext,
      );
      if (hit === null || hit.action === "preserve") continue;
      const occurrences = occurrencesAtBoundary(text, boundaries, index);
      if (occurrences.length === 0) return null;
      for (const occurrence of occurrences) {
        stops.push(
          Object.freeze({
            part,
            ...hit,
            ...occurrence,
            partOrder,
          }),
        );
      }
    }
  }
  return stops.length === 0 ? null : groupInlineCaretStops(stops);
}

export function domInlineCaretOccurrencesAtLocalOffset(
  part: HTMLElement,
  localOffset: number,
): readonly DomInlineCaretOccurrence[] {
  const text = firstTextDescendant(part);
  const value = text?.textContent ?? "";
  if (text === null || value.length === 0) return Object.freeze([]);
  const boundaries = extendedGraphemeBoundaries(value);
  if (boundaries === null) return Object.freeze([]);
  const index = boundaries.indexOf(localOffset);
  if (index < 0) return Object.freeze([]);
  return occurrencesAtBoundary(text, boundaries, index);
}

function occurrencesAtBoundary(
  text: Text,
  boundaries: readonly number[],
  index: number,
): readonly DomInlineCaretOccurrence[] {
  const localOffset = boundaries[index]!;
  const occurrences: DomInlineCaretOccurrence[] = [];
  let upstreamWidth = 0;
  let downstreamWidth = 0;
  if (index > 0) {
    const geometry = graphemeEdgeGeometry(
      text,
      boundaries[index - 1]!,
      localOffset,
    );
    if (geometry !== null) {
      upstreamWidth = geometry.rect.width;
      occurrences.push(
        Object.freeze({
          affinity: "upstream",
          x: geometry.logicalEndX,
          top: geometry.rect.top,
          bottom: geometry.rect.bottom,
          ownsSide: sideOwnedByGrapheme(
            geometry.logicalEndX,
            geometry.rect.left + geometry.rect.width / 2,
          ),
        }),
      );
    }
  }
  if (index + 1 < boundaries.length) {
    const geometry = graphemeEdgeGeometry(
      text,
      localOffset,
      boundaries[index + 1]!,
    );
    if (geometry !== null) {
      downstreamWidth = geometry.rect.width;
      occurrences.push(
        Object.freeze({
          affinity: "downstream",
          x: geometry.logicalStartX,
          top: geometry.rect.top,
          bottom: geometry.rect.bottom,
          ownsSide: sideOwnedByGrapheme(
            geometry.logicalStartX,
            geometry.rect.left + geometry.rect.width / 2,
          ),
        }),
      );
    }
  }
  return Object.freeze(
    joinContinuousOccurrences(
      text,
      localOffset,
      occurrences,
      upstreamWidth,
      downstreamWidth,
    ),
  );
}

/**
 * One boundary inside a single-direction run is one physical caret position,
 * even when the two adjacent grapheme boxes disagree by ink overhang (WebKit
 * widens a combining-mark cluster such as `e`+U+0301 past the next glyph's
 * start). Left unjoined, the two affinities would become two visual stops at
 * the same logical offset and an arrow key would appear to stop twice.
 *
 * Only joins occurrences on the same line whose graphemes lie on opposite
 * sides of the boundary (run continuity) and whose separation is below half
 * the narrower grapheme, so a genuine bidi run seam keeps both stops.
 */
function joinContinuousOccurrences(
  text: Text,
  localOffset: number,
  occurrences: readonly DomInlineCaretOccurrence[],
  upstreamWidth: number,
  downstreamWidth: number,
): readonly DomInlineCaretOccurrence[] {
  if (occurrences.length !== 2) return occurrences;
  const [upstream, downstream] = occurrences as readonly [
    DomInlineCaretOccurrence,
    DomInlineCaretOccurrence,
  ];
  const separation = Math.abs(upstream.x - downstream.x);
  if (
    separation <= 0.01 ||
    upstream.ownsSide === null ||
    downstream.ownsSide === null ||
    upstream.ownsSide === downstream.ownsSide ||
    Math.abs(upstream.top - downstream.top) > 1 ||
    separation >= Math.min(upstreamWidth, downstreamWidth) / 2
  )
    return occurrences;
  const low = Math.min(upstream.x, downstream.x);
  const high = Math.max(upstream.x, downstream.x);
  const native = collapsedRangeX(text, localOffset);
  const x =
    native !== null && native >= low - 0.75 && native <= high + 0.75
      ? Math.min(high, Math.max(low, native))
      : (low + high) / 2;
  return [
    Object.freeze({ ...upstream, x }),
    Object.freeze({ ...downstream, x }),
  ];
}

function inlineCaretPartPolicy(
  element: HTMLElement,
): InlineCaretPartPolicy | null {
  const start = element.getAttribute(SOEDITOR_INLINE_CARET_START_ATTRIBUTE);
  const interior = element.getAttribute(
    SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
  );
  const end = element.getAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE);
  return isInlineCaretAction(start) &&
    (interior === null || isInlineCaretAction(interior)) &&
    isInlineCaretAction(end)
    ? Object.freeze({
        start,
        ...(interior === null ? {} : { interior }),
        end,
      })
    : null;
}

function resolvedDomInlineCaretHit(
  policy: InlineCaretPartPolicy,
  partId: string,
  textLength: number,
  localOffset: number,
  affinity?: DomInlineCaretAffinity,
): DomInlineCaretHit | null {
  if (partId.length === 0) return null;
  const action = resolveInlineCaretActionAtOffset(
    policy,
    textLength,
    localOffset,
  );
  return action === null
    ? null
    : Object.freeze({
        partId,
        textLength,
        localOffset,
        action,
        ...(affinity === undefined ? {} : { affinity }),
      });
}

/**
 * Geometry fallback for engines whose native caret-from-point API cannot
 * resolve a source-free span. The window is bounded to the actual first/last
 * grapheme rect and line, and logical direction is inferred from DOM caret
 * positions instead of the element's base `direction` alone.
 */
function edgeOffsetFromPoint(
  part: HTMLElement,
  clientX: number,
  clientY: number,
): number | null {
  const text = firstTextDescendant(part);
  const value = text?.textContent ?? "";
  if (text === null || value.length === 0) return null;
  const boundaries = extendedGraphemeBoundaries(value);
  if (boundaries === null || boundaries.length < 2) return null;

  const start = graphemeEdgeGeometry(text, boundaries[0]!, boundaries[1]!);
  const end = graphemeEdgeGeometry(
    text,
    boundaries[boundaries.length - 2]!,
    boundaries[boundaries.length - 1]!,
  );
  if (start !== null && pointInTextRect(start.rect, clientX, clientY)) {
    const midpoint = start.rect.left + start.rect.width / 2;
    const atLogicalStart =
      start.logicalStartX <= start.logicalEndX
        ? clientX <= midpoint
        : clientX >= midpoint;
    if (atLogicalStart) {
      return 0;
    }
  }
  if (end !== null && pointInTextRect(end.rect, clientX, clientY)) {
    const midpoint = end.rect.left + end.rect.width / 2;
    const atLogicalEnd =
      end.logicalStartX <= end.logicalEndX
        ? clientX >= midpoint
        : clientX <= midpoint;
    if (atLogicalEnd) {
      return value.length;
    }
  }
  return null;
}

export function domTextGraphemeGeometry(
  text: Text,
  start: number,
  end: number,
) {
  return graphemeEdgeGeometry(text, start, end, true);
}

function graphemeEdgeGeometry(
  text: Text,
  start: number,
  end: number,
  requirePhysicalProof = false,
): Readonly<{
  readonly rect: DOMRect;
  readonly logicalStartX: number;
  readonly logicalEndX: number;
}> | null {
  const range = text.ownerDocument.createRange();
  range.setStart(text, start);
  range.setEnd(text, end);
  const rect = range.getBoundingClientRect();
  if (!validTextRect(rect)) return null;
  const nativeDirection = nativeGraphemeLogicalEdges(text, start, end, rect);
  if (nativeDirection !== null) {
    return Object.freeze({ rect, ...nativeDirection });
  }
  const startX = collapsedRangeX(text, start);
  const endX = collapsedRangeX(text, end);
  if (startX !== null && endX !== null && Math.abs(startX - endX) > 0.01) {
    return Object.freeze({ rect, logicalStartX: startX, logicalEndX: endX });
  }
  if (requirePhysicalProof) return null;
  const ownerWindow = text.ownerDocument.defaultView;
  const parent = text.parentElement;
  const rtl =
    ownerWindow !== null &&
    parent !== null &&
    ownerWindow.getComputedStyle(parent).direction === "rtl";
  return Object.freeze({
    rect,
    logicalStartX: rtl ? rect.right : rect.left,
    logicalEndX: rtl ? rect.left : rect.right,
  });
}

function nativeGraphemeLogicalEdges(
  text: Text,
  start: number,
  end: number,
  rect: DOMRect,
): Readonly<{
  readonly logicalStartX: number;
  readonly logicalEndX: number;
}> | null {
  const parent = text.parentElement;
  if (parent === null) return null;
  const sampleY = rect.top + rect.height / 2;
  const inset = Math.max(0.5, Math.min(rect.width * 0.2, 2));
  const left = nativeCaretPoint(text.ownerDocument, rect.left + inset, sampleY);
  const right = nativeCaretPoint(
    text.ownerDocument,
    rect.right - inset,
    sampleY,
  );
  if (left === null || right === null) return null;
  const leftOffset = textOffsetWithin(parent, left.node, left.offset);
  const rightOffset = textOffsetWithin(parent, right.node, right.offset);
  if (leftOffset === start && rightOffset === end) {
    return Object.freeze({
      logicalStartX: rect.left,
      logicalEndX: rect.right,
    });
  }
  if (leftOffset === end && rightOffset === start) {
    return Object.freeze({
      logicalStartX: rect.right,
      logicalEndX: rect.left,
    });
  }
  return null;
}

function collapsedRangeX(text: Text, offset: number): number | null {
  const range = text.ownerDocument.createRange();
  range.setStart(text, offset);
  range.collapse(true);
  const rect = range.getBoundingClientRect();
  return Number.isFinite(rect.left) ? rect.left : null;
}

function pointInTextRect(rect: DOMRect, x: number, y: number): boolean {
  const epsilon = 0.5;
  return (
    x >= rect.left - epsilon &&
    x <= rect.right + epsilon &&
    y >= rect.top - epsilon &&
    y <= rect.bottom + epsilon
  );
}

function validTextRect(rect: DOMRect): boolean {
  return (
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.right) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.bottom) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function caretOffsetFromPoint(
  part: HTMLElement,
  clientX: number,
  clientY: number,
  sourceFreeBoundaries: readonly number[] | undefined,
): number | null {
  const native = nativeCaretPoint(part.ownerDocument, clientX, clientY);
  if (native !== null) {
    const within = textOffsetWithin(part, native.node, native.offset);
    if (
      within !== null &&
      (sourceFreeBoundaries === undefined ||
        sourceFreeBoundaries.includes(within))
    )
      return within;
  }
  return nearestDOMRangeOffset(part, clientX, clientY, sourceFreeBoundaries);
}

function nativeCaretPoint(
  document: Document,
  clientX: number,
  clientY: number,
): Readonly<{ readonly node: Node; readonly offset: number }> | null {
  const caretDocument = document as Document & {
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => Readonly<{ offsetNode: Node; offset: number }> | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const position = caretDocument.caretPositionFromPoint?.(clientX, clientY);
  if (position !== undefined && position !== null) {
    return Object.freeze({
      node: position.offsetNode,
      offset: position.offset,
    });
  }
  const range = caretDocument.caretRangeFromPoint?.(clientX, clientY);
  return range === undefined || range === null
    ? null
    : Object.freeze({ node: range.startContainer, offset: range.startOffset });
}

function textOffsetWithin(
  part: HTMLElement,
  node: Node,
  offset: number,
): number | null {
  if (!Number.isSafeInteger(offset) || offset < 0) return null;
  if (node !== part && !part.contains(node)) return null;
  try {
    const range = part.ownerDocument.createRange();
    range.selectNodeContents(part);
    range.setEnd(node, offset);
    return range.toString().length;
  } catch {
    return null;
  }
}

function nearestDOMRangeOffset(
  part: HTMLElement,
  clientX: number,
  clientY: number,
  sourceFreeBoundaries: readonly number[] | undefined,
): number | null {
  const text = firstTextDescendant(part);
  if (text === null) return null;
  const value = text.textContent ?? "";
  if (value.length === 0) return null;
  const boundaries = sourceFreeBoundaries ?? extendedGraphemeBoundaries(value);
  if (boundaries === null) return null;
  const partBounds = part.getBoundingClientRect();
  if (
    !Number.isFinite(partBounds.left) ||
    !Number.isFinite(partBounds.right) ||
    partBounds.right <= partBounds.left
  ) {
    return null;
  }
  let bestOffset: number | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < boundaries.length; index += 1) {
    const offset = boundaries[index]!;
    const offsetX = collapsedRangeX(text, offset);
    const lineRect = caretLineRect(text, boundaries, index);
    if (
      offsetX === null ||
      lineRect === null ||
      offsetX < partBounds.left - 1 ||
      offsetX > partBounds.right + 1
    ) {
      continue;
    }
    const blockDistance =
      clientY < lineRect.top
        ? lineRect.top - clientY
        : clientY > lineRect.bottom
          ? clientY - lineRect.bottom
          : 0;
    if (sourceFreeBoundaries !== undefined && blockDistance > 1) {
      continue;
    }
    const distance = Math.abs(clientX - offsetX) + blockDistance * 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      bestOffset = offset;
    }
  }
  return bestOffset;
}

function caretLineRect(
  text: Text,
  boundaries: readonly number[],
  boundaryIndex: number,
): DOMRect | null {
  const atEnd = boundaryIndex === boundaries.length - 1;
  const start = atEnd
    ? boundaries[Math.max(0, boundaryIndex - 1)]!
    : boundaries[boundaryIndex]!;
  const end = atEnd
    ? boundaries[boundaryIndex]!
    : boundaries[Math.min(boundaries.length - 1, boundaryIndex + 1)]!;
  if (start === end) return null;
  const range = text.ownerDocument.createRange();
  range.setStart(text, start);
  range.setEnd(text, end);
  const rect = range.getBoundingClientRect();
  return validTextRect(rect) ? rect : null;
}

export function firstTextDescendant(element: HTMLElement): Text | null {
  const ownerWindow = element.ownerDocument.defaultView;
  const nodeFilter = ownerWindow?.NodeFilter;
  if (nodeFilter === undefined) return null;
  const walker = element.ownerDocument.createTreeWalker(
    element,
    nodeFilter.SHOW_TEXT,
  );
  const first = walker.nextNode();
  return first?.nodeType === 3 ? (first as Text) : null;
}

function sourceFreeTextSnapshot(element: HTMLElement): Readonly<{
  readonly text: Text;
  readonly value: string;
  readonly boundaries: readonly number[];
}> | null {
  const ownerWindow = element.ownerDocument.defaultView;
  const nodeFilter = ownerWindow?.NodeFilter;
  if (nodeFilter === undefined) return null;
  const walker = element.ownerDocument.createTreeWalker(
    element,
    nodeFilter.SHOW_TEXT,
  );
  const first = walker.nextNode();
  if (first?.nodeType !== 3 || walker.nextNode() !== null) return null;
  const text = first as Text;
  const value = text.textContent ?? "";
  if (
    value.length === 0 ||
    value.length !== (element.textContent?.length ?? 0)
  ) {
    return null;
  }
  // Exact grapheme presentation carets require Segmenter. Falling back to
  // code points would split combining/ZWJ clusters differently from Canvas.
  const boundaries = extendedGraphemeBoundaries(value);
  if (boundaries === null) return null;
  return Object.freeze({ text, value, boundaries });
}

function isContextGraphemeBoundary(
  part: HTMLElement,
  text: Text,
  localOffset: number,
  graphemeContext: HTMLElement | undefined,
): boolean {
  const owner = graphemeContext ?? registeredDomInlineCaretOwnerAncestor(part);
  // The geometry primitive is also used in isolated tests/diagnostics before
  // an owner target is registered. Local grapheme validation still applies in
  // that case; the editor runtime always provides a registered owner and thus
  // gets the stronger whole-owner topology check below.
  if (owner === null) return true;
  if (!owner.contains(part)) return false;
  const topology = domTextTopology(owner, text, localOffset);
  return (
    topology !== null &&
    isInlineCaretGraphemeBoundary(topology.value, topology.offset)
  );
}

function isContextPartGraphemeAligned(
  part: HTMLElement,
  text: Text,
  textLength: number,
  graphemeContext: HTMLElement | undefined,
): boolean {
  const container =
    graphemeContext ?? registeredDomInlineCaretOwnerAncestor(part);
  if (container === null) return true;
  if (!container.contains(part)) return false;
  const start = domTextTopology(container, text, 0);
  const end = domTextTopology(container, text, textLength);
  if (start === null || end === null || start.value !== end.value) return false;
  return isInlineCaretSpanGraphemeAligned(
    start.value,
    start.offset,
    end.offset,
  );
}

function domTextTopology(
  container: HTMLElement,
  targetText: Text,
  targetLocalOffset: number,
): Readonly<{ readonly value: string; readonly offset: number }> | null {
  let value = "";
  let targetOffset: number | null = null;
  const visit = (node: Node): void => {
    if (node.nodeType === 3) {
      const text = node as Text;
      const textValue = text.textContent ?? "";
      if (text === targetText) {
        if (
          targetLocalOffset < 0 ||
          targetLocalOffset > textValue.length ||
          !Number.isSafeInteger(targetLocalOffset)
        ) {
          return;
        }
        targetOffset = value.length + targetLocalOffset;
      }
      value += textValue;
      return;
    }
    if (node.nodeType === 1 && (node as Element).tagName === "BR") {
      // Canvas block text models a real Lexical LineBreakNode as one newline
      // grapheme. DOM textContent omits BR, so topology must encode it
      // explicitly rather than using textContent/Range stringification.
      value += "\n";
      return;
    }
    for (const child of node.childNodes) visit(child);
  };
  for (const child of container.childNodes) visit(child);
  return targetOffset === null
    ? null
    : Object.freeze({ value, offset: targetOffset });
}
