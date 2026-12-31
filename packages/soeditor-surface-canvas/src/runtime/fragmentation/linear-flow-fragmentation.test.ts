import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { describe, expect, it } from "vitest";

import {
  createCanvasFlowArtifactForTest,
  createTestEditor,
  layoutEditorStateForTest,
} from "../../testing.js";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import {
  compileCanvasPrimitiveDisplayList,
  resizeBlockBoxGeometry,
  stackBlocks,
  fragmentCanvasLinearFlow,
} from "@soeditor/render-kernel";
import type {
  FlowLayoutArtifact,
  CanvasFragmentainerSpec,
  CanvasLinearFlowFragmentationInput,
} from "@soeditor/render-kernel";

function fragmentainerAt(
  blockSize: number,
): CanvasLinearFlowFragmentationInput["fragmentainerAt"] {
  return (index: number): CanvasFragmentainerSpec =>
    Object.freeze({
      id: `frame-${index}`,
      rect: Object.freeze({
        x: 0,
        y: 0,
        width: 100,
        height: blockSize,
      }),
      blockSize,
      writingMode: "horizontal-tb",
    });
}

function paragraphLayout(
  texts: readonly string[],
  width = 100,
): FlowLayoutArtifact {
  const editor = createTestEditor();
  try {
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            ...texts.map((text) =>
              $createParagraphNode().append($createTextNode(text)),
            ),
          );
      },
      { discrete: true },
    );
    return layoutEditorStateForTest(editor, {
      width,
      padding: 0,
      lineHeight: 20,
      measureText: (text) => text.length * 10,
    });
  } finally {
    editor.dispose();
  }
}

describe("fragmentCanvasLinearFlow", () => {
  it("materializes half-open line source spans and keeps both display-list slices visible", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 60,
      padding: 0,
      blockGap: 0,
      lineHeight: 20,
      unitWidth: 10,
    });
    const base = stackBlocks(
      Object.freeze([
        createDeterministicUnpositionedBlock({
          key: "natural-overlap",
          text: "abcdefghijkl",
          textRuns: Object.freeze([
            Object.freeze({
              key: "first-line",
              start: 0,
              end: 6,
              chromeStyle: Object.freeze({
                background: Object.freeze({ kind: "solid", color: "#ff0000" }),
              }),
            }),
            Object.freeze({
              key: "second-line",
              start: 6,
              end: 12,
              chromeStyle: Object.freeze({
                background: Object.freeze({ kind: "solid", color: "#0000ff" }),
              }),
            }),
          ]),
          options,
        }),
      ]),
      options,
    );
    const block = base.blocks[0]!;
    expect(block.lines).toHaveLength(2);
    const normalizedBlock = Object.freeze({
      ...block,
      lines: Object.freeze(
        block.lines.map((line) =>
          Object.freeze({
            ...line,
            nativeRect: Object.freeze({
              ...line.nativeRect,
              height: line.nativeRect.height + 0.4,
            }),
          }),
        ),
      ),
    });
    const normalizedLayout = Object.freeze({
      ...base,
      blocks: Object.freeze([normalizedBlock]),
    });
    const overlappingFlowLayout = Object.freeze({
      ...normalizedLayout,
      blocks: Object.freeze([
        Object.freeze({
          ...normalizedBlock,
          lines: Object.freeze(
            normalizedBlock.lines.map((line) =>
              Object.freeze({ ...line, height: line.height + 0.4 }),
            ),
          ),
        }),
      ]),
    });
    const overlapArtifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "legacy-overlapping-flow-lines",
        layout: overlappingFlowLayout,
      }),
      fragmentainerAt: fragmentainerAt(20),
    });
    expect(
      overlapArtifact.fragments.map(({ sourceStart, sourceEnd }) => [
        sourceStart,
        sourceEnd,
      ]),
    ).toEqual([
      [0, 20],
      [20, 40],
    ]);

    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "normalized-native-overlap",
        layout: normalizedLayout,
      }),
      fragmentainerAt: fragmentainerAt(20),
    });
    const lists = artifact.fragments.map((fragment) =>
      compileCanvasPrimitiveDisplayList({
        layout: normalizedLayout,
        cssWidth: normalizedLayout.width,
        cssHeight: fragment.sourceEnd - fragment.sourceStart,
        background: "#ffffff",
        dpr: 1,
        zoom: 1,
        color: "#111827",
        caret: null,
        selection: null,
        gridSelection: null,
        gridResizePreview: null,
        showCaret: false,
        sourceRect: Object.freeze({
          x: 0,
          y: fragment.sourceStart,
          width: normalizedLayout.width,
          height: fragment.sourceEnd - fragment.sourceStart,
        }),
        pass: "background",
      }),
    );
    const fillColors = lists.map((list) =>
      list.commands
        .filter(
          (command) =>
            command.kind === "chrome" &&
            command.operation.kind === "fill" &&
            command.operation.paint.kind === "solid",
        )
        .map((command) =>
          command.kind === "chrome" &&
          command.operation.kind === "fill" &&
          command.operation.paint.kind === "solid"
            ? command.operation.paint.color
            : null,
        ),
    );
    expect(fillColors[0]).toContain("#ff0000");
    expect(fillColors[1]).toEqual(["#0000ff"]);
  });

  it("keeps first/last block box insets in line fragmentation units", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 100,
      padding: 0,
      lineHeight: 20,
      unitWidth: 10,
    });
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "boxed-lines",
          text: "abcdefghijkl",
          options,
          boxStyle: {
            margin: { top: 3, right: 0, bottom: 3, left: 0 },
            padding: { top: 5, right: 0, bottom: 5, left: 0 },
            background: { kind: "solid", color: "#fef3c7" },
            borderRadius: 8,
            boxShadows: [
              {
                color: "rgba(0, 0, 0, 0.2)",
                offsetX: 0,
                offsetY: 2,
                blurRadius: 4,
              },
            ],
            border: {
              top: {
                paint: { kind: "solid", color: "#000000" },
                width: 2,
              },
              bottom: {
                paint: { kind: "solid", color: "#000000" },
                width: 2,
              },
            },
          },
        }),
      ],
      options,
    );
    expect(layout.blocks[0]!.lines).toHaveLength(2);
    expect(layout.blocks[0]!.box.marginBox.height).toBe(60);

    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "boxed-lines",
        layout,
      }),
      fragmentainerAt: fragmentainerAt(30),
    });

    expect(
      artifact.fragments.map((fragment) => [
        fragment.sourceStart,
        fragment.sourceEnd,
      ]),
    ).toEqual([
      [0, 30],
      [30, 60],
    ]);

    const backgroundLists = artifact.fragments.map((fragment) =>
      compileCanvasPrimitiveDisplayList({
        layout,
        cssWidth: layout.width,
        cssHeight: fragment.sourceEnd - fragment.sourceStart,
        background: "#ffffff",
        dpr: 1,
        zoom: 1,
        color: "#111827",
        caret: null,
        selection: null,
        gridSelection: null,
        gridResizePreview: null,
        showCaret: false,
        sourceRect: Object.freeze({
          x: 0,
          y: fragment.sourceStart,
          width: layout.width,
          height: fragment.sourceEnd - fragment.sourceStart,
        }),
        pass: "background",
      }),
    );
    const foregroundLists = artifact.fragments.map((fragment) =>
      compileCanvasPrimitiveDisplayList({
        layout,
        cssWidth: layout.width,
        cssHeight: fragment.sourceEnd - fragment.sourceStart,
        background: "#ffffff",
        dpr: 1,
        zoom: 1,
        color: "#111827",
        caret: null,
        selection: null,
        gridSelection: null,
        gridResizePreview: null,
        showCaret: false,
        sourceRect: Object.freeze({
          x: 0,
          y: fragment.sourceStart,
          width: layout.width,
          height: fragment.sourceEnd - fragment.sourceStart,
        }),
        pass: "foreground",
      }),
    );
    const backgroundChrome = backgroundLists.map((list) =>
      list.commands
        .filter((command) => command.kind === "chrome")
        .map((command) =>
          command.kind === "chrome"
            ? {
                kind: command.operation.kind,
                rect: command.operation.rect,
                radius: command.operation.borderRadius,
                clip: command.contentClip,
              }
            : null,
        ),
    );
    // Radius/background/shadow retain the original source box in every
    // fragment; only the mandatory fragment clip changes, so chrome does not
    // restart and top/bottom padding is not synthesized again.
    expect(backgroundChrome).toEqual([
      [
        {
          kind: "box-shadow",
          rect: { x: 0, y: 3, width: 100, height: 54 },
          radius: 8,
          clip: { x: 0, y: 0, width: 100, height: 30 },
        },
        {
          kind: "fill",
          rect: { x: 0, y: 3, width: 100, height: 54 },
          radius: 8,
          clip: { x: 0, y: 0, width: 100, height: 30 },
        },
      ],
      [
        {
          kind: "box-shadow",
          rect: { x: 0, y: 3, width: 100, height: 54 },
          radius: 8,
          clip: { x: 0, y: 30, width: 100, height: 30 },
        },
        {
          kind: "fill",
          rect: { x: 0, y: 3, width: 100, height: 54 },
          radius: 8,
          clip: { x: 0, y: 30, width: 100, height: 30 },
        },
      ],
    ]);
    expect(
      foregroundLists.map((list) =>
        list.commands.flatMap((command) =>
          command.kind === "box-border-side" ? [command.side] : [],
        ),
      ),
    ).toEqual([["top"], ["bottom"]]);
  });

  it("owns runtime-readonly policy and forced-break snapshots", () => {
    const layout = paragraphLayout(["short"]);
    const block = layout.blocks[0]!;
    const policy = Object.freeze({
      breakBefore: "auto" as const,
      breakInside: "auto" as const,
      keepWithNext: false,
      minimumStartUnits: 1,
      minimumEndUnits: 1,
    });
    const breakPolicies = new Map([[block.key, policy]]);
    const forcedBreakSourceKey = block.sourceRanges?.find((range) =>
      block.lines.some(
        (line) =>
          range.start >= line.startOffset && range.end <= line.endOffset,
      ),
    )?.key;
    if (forcedBreakSourceKey === undefined) {
      throw new Error("fixture block must retain one text source range");
    }
    const forcedBreakSourceKeys = new Set([forcedBreakSourceKey]);
    const frameAt = fragmentainerAt(100);
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "readonly-snapshots",
        layout,
      }),
      fragmentainerAt(index) {
        // A product callback may re-enter user code. The active fragmentation
        // run and its artifact must retain the input snapshot it started with.
        breakPolicies.clear();
        forcedBreakSourceKeys.clear();
        return frameAt(index);
      },
      breakPolicies,
      forcedBreakSourceKeys,
    });

    expect(artifact.breakPolicies.get(block.key)).toBe(policy);
    expect(artifact.forcedBreakSourceKeys.has(forcedBreakSourceKey)).toBe(true);
    expect(
      (artifact.breakPolicies as unknown as { set?: unknown }).set,
    ).toBeUndefined();
    expect(
      (artifact.forcedBreakSourceKeys as unknown as { add?: unknown }).add,
    ).toBeUndefined();
    expect(() =>
      (
        artifact.breakPolicies as unknown as {
          set(key: string, value: typeof policy): void;
        }
      ).set("mutated", policy),
    ).toThrow(TypeError);
    expect(() =>
      (
        artifact.forcedBreakSourceKeys as unknown as {
          add(value: string): void;
        }
      ).add("mutated"),
    ).toThrow(TypeError);
  });

  it("uses the same source for paragraph lines and minimum-unit constraints", () => {
    const layout = paragraphLayout([
      "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwx",
    ]);
    const block = layout.blocks[0]!;
    expect(block.lines).toHaveLength(5);

    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({ id: "body", layout }),
      fragmentainerAt: fragmentainerAt(80),
      breakPolicies: new Map([
        [
          block.key,
          Object.freeze({
            breakBefore: "auto",
            breakInside: "auto",
            keepWithNext: false,
            minimumStartUnits: 2,
            minimumEndUnits: 2,
          }),
        ],
      ]),
    });

    expect(
      artifact.fragments.map(
        (fragment) => fragment.sourceEnd - fragment.sourceStart,
      ),
    ).toEqual([60, 40]);
    expect(artifact.diagnostics).toEqual([]);
  });

  it("proves first, middle, and final minimum units from the actual cursor span", () => {
    const layout = paragraphLayout(["x".repeat(80)]);
    const block = layout.blocks[0]!;
    expect(block.lines).toHaveLength(8);
    const sizes = [40, 40, 60] as const;
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "three-part-minimum-units",
        layout,
      }),
      fragmentainerAt(index) {
        const blockSize = sizes[index] ?? 60;
        return Object.freeze({
          id: `three-part:${index}`,
          rect: Object.freeze({
            x: 0,
            y: 0,
            width: 100,
            height: blockSize,
          }),
          blockSize,
          writingMode: "horizontal-tb" as const,
        });
      },
      breakPolicies: new Map([
        [
          block.key,
          Object.freeze({
            breakBefore: "auto" as const,
            breakInside: "auto" as const,
            keepWithNext: false,
            minimumStartUnits: 2,
            minimumEndUnits: 3,
          }),
        ],
      ]),
    });

    // The second 40px fragmentainer naturally fits two lines, but a middle
    // slice owns both constraints and therefore expands to max(2, 3) lines.
    expect(
      artifact.fragments.map((fragment) => [
        fragment.sourceStart,
        fragment.sourceEnd,
      ]),
    ).toEqual([
      [0, 40],
      [40, 100],
      [100, 160],
    ]);
    const middle = artifact.fragments[1];
    expect(middle).toBeDefined();
    if (middle === undefined) {
      throw new Error("three-part fixture requires a middle fragment");
    }
    expect(middle.sourceEnd - middle.sourceStart).toBe(60);
    expect(artifact.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "FRAGMENT_CONSTRAINT",
          constraint: "minimum-units",
        }),
        expect.objectContaining({
          code: "FRAGMENT_OVERFLOW",
          fragmentainerId: "three-part:1",
        }),
      ]),
    );
  });

  it("continues an exhausted accepted artifact when fragmentainers are added", () => {
    const layout = paragraphLayout([
      "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwx",
    ]);
    const frameAt = fragmentainerAt(60);
    const first = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({ id: "expandable", layout }),
      fragmentainerAt(index) {
        return index === 0 ? frameAt(index) : null;
      },
    });

    expect(first.completed).toBe(false);
    expect(first.nextCursor).not.toBeNull();
    expect(first.fragments).toHaveLength(1);
    expect(first.diagnostics).toEqual([
      expect.objectContaining({ code: "FRAGMENTAINER_EXHAUSTED" }),
    ]);

    const expanded = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({ id: "expandable", layout }),
      fragmentainerAt: frameAt,
      previousAcceptedArtifact: first,
    });

    expect(expanded.stats.mode).toBe("incremental");
    expect(expanded.stats.reusedPrefixFragmentainers).toBe(1);
    expect(expanded.stats.recomputedFragmentainers).toBe(1);
    expect(expanded.completed).toBe(true);
    expect(expanded.nextCursor).toBeNull();
    expect(expanded.fragments).toHaveLength(2);
    expect(
      expanded.diagnostics.some(
        (diagnostic) => diagnostic.code === "FRAGMENTAINER_EXHAUSTED",
      ),
    ).toBe(false);
  });

  it("supports progressive time-sliced pagination via maxFragmentainers without recomputing earlier pages", () => {
    const layout = paragraphLayout(
      Array.from({ length: 600 }, (_, index) => `slice-${index}`),
      200,
    );
    const flow = createCanvasFlowArtifactForTest({ id: "sliced", layout });
    const frameAt = fragmentainerAt(100);

    const slice1 = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt: frameAt,
      maxFragmentainers: 5,
    });
    expect(slice1.completed).toBe(false);
    expect(slice1.fragments).toHaveLength(5);
    expect(slice1.stats.mode).toBe("full");

    const slice2 = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt: frameAt,
      maxFragmentainers: 50,
      previousAcceptedArtifact: slice1,
    });
    expect(slice2.completed).toBe(false);
    expect(slice2.fragments).toHaveLength(50);
    expect(slice2.stats).toMatchObject({
      mode: "incremental",
      reusedPrefixFragmentainers: 5,
      recomputedFragmentainers: 45,
    });

    const sliceFinal = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt: frameAt,
      previousAcceptedArtifact: slice2,
    });
    const full = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt: frameAt,
    });
    expect(sliceFinal.completed).toBe(true);
    expect(sliceFinal.nextCursor).toBeNull();
    expect(sliceFinal.fragments).toHaveLength(200);
    expect(sliceFinal.stats).toMatchObject({
      mode: "incremental",
      reusedPrefixFragmentainers: 50,
      recomputedFragmentainers: 150,
      stablePointReached: true,
    });
    expect(
      sliceFinal.fragments.map((f) => [
        f.fragmentainer.id,
        f.startCursor?.objectKey,
        f.endCursor?.objectKey,
        f.sourceStart,
        f.sourceEnd,
      ]),
    ).toEqual(
      full.fragments.map((f) => [
        f.fragmentainer.id,
        f.startCursor?.objectKey,
        f.endCursor?.objectKey,
        f.sourceStart,
        f.sourceEnd,
      ]),
    );
  });

  it("reports product-neutral keep and minimum-unit diagnostics", () => {
    const layout = paragraphLayout([
      "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwx",
    ]);
    const block = layout.blocks[0]!;
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({ id: "constrained", layout }),
      fragmentainerAt: fragmentainerAt(40),
      breakPolicies: new Map([
        [
          block.key,
          Object.freeze({
            breakBefore: "auto",
            breakInside: "avoid",
            keepWithNext: false,
            minimumStartUnits: 3,
            minimumEndUnits: 3,
          }),
        ],
      ]),
    });

    expect(artifact.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "FRAGMENT_CONSTRAINT",
          constraint: "keep-together",
        }),
        expect.objectContaining({
          code: "FRAGMENT_CONSTRAINT",
          constraint: "minimum-units",
        }),
      ]),
    );
    expect(
      artifact.diagnostics.every(
        (diagnostic) => !diagnostic.code.startsWith("PAGE_"),
      ),
    ).toBe(true);
  });

  it("keeps accepted 200-fragmentainer propagation bounded for a late edit", () => {
    const layout = paragraphLayout(
      Array.from({ length: 600 }, (_, index) => `block-${index}`),
      200,
    );
    const first = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({ id: "long", layout }),
      fragmentainerAt: fragmentainerAt(100),
    });
    expect(first.fragments).toHaveLength(200);

    const lastIndex = layout.blocks.length - 1;
    const last = layout.blocks[lastIndex]!;
    const lastLine = last.lines[0]!;
    const changedLast = Object.freeze({
      ...last,
      box: resizeBlockBoxGeometry(
        last.box,
        last.box.contentBox.width,
        last.box.contentBox.height + 1,
      ),
      lines: Object.freeze([
        Object.freeze({ ...lastLine, height: lastLine.height + 1 }),
      ]),
    });
    const changed: FlowLayoutArtifact = Object.freeze({
      ...layout,
      height: layout.height + 1,
      blocks: Object.freeze([
        ...layout.blocks.slice(0, lastIndex),
        changedLast,
      ]),
    });
    const next = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({ id: "long", layout: changed }),
      fragmentainerAt: fragmentainerAt(100),
      intrinsicChangedObjectKeys: new Set([last.key]),
      previousAcceptedArtifact: first,
    });

    expect(next.stats).toMatchObject({
      mode: "incremental",
      reusedPrefixFragmentainers: 199,
      recomputedFragmentainers: 1,
      scannedObjects: 3,
      stablePointReached: true,
    });
    expect(next.stats.scannedUnits).toBeLessThan(6);
  });

  it("incrementally reuses prefix and converges suffix when inserting or deleting blocks in a 200-fragmentainer flow", () => {
    const editor = createTestEditor();
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              ...Array.from({ length: 600 }, (_, index) =>
                $createParagraphNode().append(
                  $createTextNode(`block-${index}`),
                ),
              ),
            );
        },
        { discrete: true },
      );
      const layoutOptions = {
        width: 200,
        padding: 0,
        lineHeight: 20,
        measureText: (text: string) => text.length * 10,
      };
      const frameAt = fragmentainerAt(100);
      const initialLayout = layoutEditorStateForTest(editor, layoutOptions);
      const initial = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "structural-inc",
          layout: initialLayout,
        }),
        fragmentainerAt: frameAt,
      });
      expect(initial.fragments).toHaveLength(200);

      const snapshotSummary = (
        artifact: ReturnType<typeof fragmentCanvasLinearFlow>,
      ) =>
        artifact.fragments.map((fragment) => ({
          id: fragment.fragmentainer.id,
          sourceStart: fragment.sourceStart,
          sourceEnd: fragment.sourceEnd,
          startKey: fragment.startCursor?.objectKey ?? null,
          endKey: fragment.endCursor?.objectKey ?? null,
          nextKey: fragment.nextCursor?.objectKey ?? null,
          breakCause: fragment.breakCause,
        }));

      // 1) Insert 3 blocks in the middle (adds exactly 1 page -> suffix converges cleanly)
      let insertedKeys: string[] = [];
      editor.update(
        () => {
          const root = $getRoot();
          const anchor = root.getChildAtIndex(150)!;
          const inserted = [0, 1, 2].map((offset) => {
            const p = $createParagraphNode().append(
              $createTextNode(`inserted-${offset}`),
            );
            insertedKeys.push(p.getKey());
            return p;
          });
          for (const node of inserted) {
            anchor.insertBefore(node);
          }
        },
        { discrete: true },
      );
      const afterInsertLayout = layoutEditorStateForTest(editor, layoutOptions);
      const afterInsertIncremental = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "structural-inc",
          layout: afterInsertLayout,
        }),
        fragmentainerAt: frameAt,
        intrinsicChangedObjectKeys: new Set(insertedKeys),
        previousAcceptedArtifact: initial,
      });
      const afterInsertFull = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "structural-inc",
          layout: afterInsertLayout,
        }),
        fragmentainerAt: frameAt,
      });
      expect(afterInsertIncremental.stats.mode).toBe("incremental");
      expect(
        afterInsertIncremental.stats.reusedPrefixFragmentainers,
      ).toBeGreaterThanOrEqual(49);
      expect(
        afterInsertIncremental.stats.reusedSuffixFragmentainers,
      ).toBeGreaterThan(100);
      expect(afterInsertIncremental.stats.stablePointReached).toBe(true);
      expect(snapshotSummary(afterInsertIncremental)).toEqual(
        snapshotSummary(afterInsertFull),
      );

      // 2) Append one block at the tail -> reuses all preceding pages
      let appendedKey = "";
      editor.update(
        () => {
          const tail = $createParagraphNode().append($createTextNode("tail"));
          appendedKey = tail.getKey();
          $getRoot().append(tail);
        },
        { discrete: true },
      );
      const afterAppendLayout = layoutEditorStateForTest(editor, layoutOptions);
      const afterAppendIncremental = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "structural-inc",
          layout: afterAppendLayout,
        }),
        fragmentainerAt: frameAt,
        intrinsicChangedObjectKeys: new Set([appendedKey]),
        previousAcceptedArtifact: afterInsertIncremental,
      });
      const afterAppendFull = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "structural-inc",
          layout: afterAppendLayout,
        }),
        fragmentainerAt: frameAt,
      });
      expect(afterAppendIncremental.stats.mode).toBe("incremental");
      expect(
        afterAppendIncremental.stats.reusedPrefixFragmentainers,
      ).toBeGreaterThanOrEqual(200);
      expect(
        afterAppendIncremental.stats.recomputedFragmentainers,
      ).toBeLessThanOrEqual(2);
      expect(snapshotSummary(afterAppendIncremental)).toEqual(
        snapshotSummary(afterAppendFull),
      );

      // 3) Delete the 3 inserted blocks in the middle -> incremental reuse + suffix convergence
      editor.update(
        () => {
          const root = $getRoot();
          for (let i = 0; i < 3; i += 1) {
            root.getChildAtIndex(150)!.remove();
          }
        },
        { discrete: true },
      );
      const afterDeleteLayout = layoutEditorStateForTest(editor, layoutOptions);
      const afterDeleteIncremental = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "structural-inc",
          layout: afterDeleteLayout,
        }),
        fragmentainerAt: frameAt,
        intrinsicChangedObjectKeys: new Set(insertedKeys),
        previousAcceptedArtifact: afterAppendIncremental,
      });
      const afterDeleteFull = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "structural-inc",
          layout: afterDeleteLayout,
        }),
        fragmentainerAt: frameAt,
      });
      expect(afterDeleteIncremental.stats.mode).toBe("incremental");
      expect(
        afterDeleteIncremental.stats.reusedPrefixFragmentainers,
      ).toBeGreaterThanOrEqual(49);
      expect(
        afterDeleteIncremental.stats.reusedSuffixFragmentainers,
      ).toBeGreaterThan(100);
      expect(snapshotSummary(afterDeleteIncremental)).toEqual(
        snapshotSummary(afterDeleteFull),
      );

      // 4) Delete first 3 blocks at the very start (startFragmentainerIndex === 0)
      const removedHeadKeys: string[] = [];
      editor.update(
        () => {
          const root = $getRoot();
          for (let i = 0; i < 3; i += 1) {
            const first = root.getChildAtIndex(0)!;
            removedHeadKeys.push(first.getKey());
            first.remove();
          }
        },
        { discrete: true },
      );
      const afterHeadDeleteLayout = layoutEditorStateForTest(
        editor,
        layoutOptions,
      );
      const afterHeadDeleteIncremental = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "structural-inc",
          layout: afterHeadDeleteLayout,
        }),
        fragmentainerAt: frameAt,
        intrinsicChangedObjectKeys: new Set(removedHeadKeys),
        previousAcceptedArtifact: afterDeleteIncremental,
      });
      const afterHeadDeleteFull = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "structural-inc",
          layout: afterHeadDeleteLayout,
        }),
        fragmentainerAt: frameAt,
      });
      expect(afterHeadDeleteIncremental.stats.mode).toBe("incremental");
      expect(afterHeadDeleteIncremental.stats.reusedPrefixFragmentainers).toBe(
        0,
      );
      expect(
        afterHeadDeleteIncremental.stats.reusedSuffixFragmentainers,
      ).toBeGreaterThan(190);
      expect(snapshotSummary(afterHeadDeleteIncremental)).toEqual(
        snapshotSummary(afterHeadDeleteFull),
      );
    } finally {
      editor.dispose();
    }
  });
});
