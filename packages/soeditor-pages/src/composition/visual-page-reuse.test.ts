import { describe, expect, it } from "vitest";

import type {
  CanvasVisualFragmentPlacement,
  CanvasVisualFragmentSourceOwnership,
  CanvasVisualFragmentSourceRange,
} from "@soeditor/surface-canvas/extension";

import type { VisualPage } from "./pages-compose-types.js";
import { reuseVisualPages } from "./visual-page-reuse.js";

const BASE_RANGE: CanvasVisualFragmentSourceRange = Object.freeze({
  key: "text-a",
  type: "text",
  start: 1,
  end: 4,
  sourceStart: 11,
  sourceEnd: 14,
  mapping: "identity",
  boundaryEdge: "before",
});

function ownershipWithRange(
  range: CanvasVisualFragmentSourceRange = BASE_RANGE,
  ownerKey = "cell-a",
): readonly CanvasVisualFragmentSourceOwnership[] {
  return Object.freeze([
    Object.freeze({
      ownerKey,
      sourceRanges: Object.freeze([Object.freeze({ ...range })]),
    }),
  ]);
}

function visualPage(
  sourceOwnership: readonly CanvasVisualFragmentSourceOwnership[] | undefined,
  fragment?: CanvasVisualFragmentPlacement["fragment"],
): VisualPage {
  return Object.freeze({
    id: "page-1",
    pageNumber: 1,
    logicalPageNumber: 1,
    formattedPageNumber: "1",
    sectionKey: "section-a",
    sectionIndex: 0,
    sectionPageNumber: 1,
    formattedSectionPageNumber: "1",
    isBlank: false,
    templateId: "default",
    bodySourceStart: 0,
    bodySourceEnd: 20,
    target: Object.freeze({
      id: "page-1",
      kind: "page",
      ariaLabel: "Page 1",
      rect: Object.freeze({ x: 0, y: 0, width: 140, height: 180 }),
      placements: Object.freeze([
        Object.freeze({
          id: "page-1:body",
          flowId: "body",
          fragmentId: "fragment-1",
          sourceRect: Object.freeze({ x: 0, y: 0, width: 100, height: 20 }),
          rect: Object.freeze({ x: 20, y: 20, width: 100, height: 20 }),
          ...(sourceOwnership === undefined ? {} : { sourceOwnership }),
          ...(fragment === undefined ? {} : { fragment }),
        }),
      ]),
    }),
  });
}

describe("Pages visual page reuse", () => {
  it("requires the same flow-bound fragment receipt even when geometry and fingerprint match", () => {
    // This is the Pages value comparator only; Scene separately authenticates
    // opaque receipts before accepting any fragment geometry.
    const fragment = Object.freeze({
      kind: "flow-fragment" as const,
      id: "grid-fragment-1",
      flowId: "body",
      width: 100,
      height: 20,
      fingerprint: "left:2,right:1",
    });
    const previous = visualPage(undefined, fragment);
    const same = visualPage(undefined, fragment);
    expect(reuseVisualPages([same], [previous]).reusedPages).toBe(1);
    const equalGeometry = visualPage(undefined, Object.freeze({ ...fragment }));
    expect(reuseVisualPages([equalGeometry], [previous]).reusedPages).toBe(0);
    const changed = visualPage(
      undefined,
      Object.freeze({ ...fragment, fingerprint: "left:1,right:2" }),
    );
    expect(reuseVisualPages([changed], [previous]).reusedPages).toBe(0);
    expect(
      reuseVisualPages([visualPage(undefined)], [previous]).reusedPages,
    ).toBe(0);
  });
  it("reuses a page when separately snapshotted source ownership is equal", () => {
    const previous = visualPage(ownershipWithRange());
    const current = visualPage(ownershipWithRange({ ...BASE_RANGE }));

    const result = reuseVisualPages([current], [previous]);

    expect(result.reusedPages).toBe(1);
    expect(result.pages[0]).toBe(previous);
  });

  it.each([
    ["owner key", ownershipWithRange(BASE_RANGE, "cell-b")],
    ["source key", ownershipWithRange({ ...BASE_RANGE, key: "text-b" })],
    ["source type", ownershipWithRange({ ...BASE_RANGE, type: "element" })],
    ["visual start", ownershipWithRange({ ...BASE_RANGE, start: 2 })],
    ["visual end", ownershipWithRange({ ...BASE_RANGE, end: 5 })],
    [
      "logical source start",
      ownershipWithRange({ ...BASE_RANGE, sourceStart: 12 }),
    ],
    [
      "logical source end",
      ownershipWithRange({ ...BASE_RANGE, sourceEnd: 15 }),
    ],
    ["mapping", ownershipWithRange({ ...BASE_RANGE, mapping: "anchor" })],
    [
      "boundary edge",
      ownershipWithRange({ ...BASE_RANGE, boundaryEdge: "after" }),
    ],
    [
      "source range count",
      Object.freeze([
        Object.freeze({
          ownerKey: "cell-a",
          sourceRanges: Object.freeze([
            BASE_RANGE,
            Object.freeze({ ...BASE_RANGE, key: "text-b" }),
          ]),
        }),
      ]),
    ],
    [
      "owner count",
      Object.freeze([
        ...ownershipWithRange(),
        ...ownershipWithRange({ ...BASE_RANGE, key: "text-b" }, "cell-b"),
      ]),
    ],
  ] as const)("rebuilds the page when %s changes", (_label, ownership) => {
    const previous = visualPage(ownershipWithRange());
    const current = visualPage(ownership);

    const result = reuseVisualPages([current], [previous]);

    expect(result.reusedPages).toBe(0);
    expect(result.pages[0]).toBe(current);
    expect(result.pages[0]).not.toBe(previous);
  });

  it("distinguishes omitted ownership from an explicitly empty sidecar", () => {
    const previous = visualPage(undefined);
    const current = visualPage(Object.freeze([]));

    const result = reuseVisualPages([current], [previous]);

    expect(result.reusedPages).toBe(0);
    expect(result.pages[0]).toBe(current);
  });
});
