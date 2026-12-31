import { describe, expect, it } from "vitest";

import {
  createCanvasFlowArtifactForTest,
  createCanvasSceneModelForTest,
  getCanvasFlowLayoutForTest,
} from "../../testing.js";
import {
  caretOccurrenceForOffset,
  visualPlacementsForSceneCaretOccurrence,
  createBlockBoxGeometry,
  resolveCanvasBlockBoxStyle,
  layoutUnpositionedBlockGrid,
  stackBlocks,
  fragmentCanvasLinearFlow,
  compileCanvasPrimitiveDisplayList,
  compileParagraphRasterDisplayList,
} from "@soeditor/render-kernel";
import type {
  DocumentLayout,
  CanvasSceneModel,
  FlowLayoutArtifact,
  UnpositionedBlock,
  UnpositionedBlockGridLayout,
  CanvasLinearFlowFragmentationInput,
} from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";

describe("nested descendant-flow fragmentation", () => {
  it("honors an explicit outer row break without repeating it on continuation", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 120,
      padding: 0,
      blockGap: 0,
      lineHeight: 20,
    });
    const grid = layoutUnpositionedBlockGrid(
      {
        columnWidths: [120],
        minimumRowHeights: [20, 20, 20],
        cellPadding: 0,
        lineHeight: 20,
        forcedBreakBeforeRows: [1],
        cells: [0, 1, 2].map((row) => ({
          source: {
            key: `cell-${row}`,
            row,
            column: 0,
            fragmentation: { breakInside: "auto" as const },
          },
          intrinsicBlocks: [
            sourceBackedBlock(`row-${row}`, `text-${row}`, "x", options),
          ],
        })),
      },
      options,
    );
    const block: UnpositionedBlock = {
      key: "forced-grid",
      type: "grid",
      text: "",
      textNodeKeys: [],
      textNodeRanges: [],
      box: createBlockBoxGeometry(
        resolveCanvasBlockBoxStyle(),
        120,
        grid.height,
      ),
      grid,
    };
    const layout = stackBlocks([block], options);
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({ id: "forced-rows", layout }),
      fragmentainerAt: fragmentainerAt(100),
    });
    expect(
      artifact.fragments.map((fragment) => fragment.layoutFragment?.height),
    ).toEqual([20, 40]);
    expect(artifact.fragments.map((fragment) => fragment.breakCause)).toEqual([
      "forced",
      "content-complete",
    ]);
    expect(artifact.diagnostics).toEqual([]);
    expect(() => sceneForArtifact(artifact)).not.toThrow();
  });

  it("retains a reused descendant overflow diagnostic when a later policy changes", () => {
    const base = createGridFlow({
      longText: "x",
      shortText: "x",
      shortLineHeight: 80,
    });
    const options = createDeterministicLayoutOptions({
      contentWidth: 120,
      padding: 0,
      blockGap: 0,
      lineHeight: 80,
    });
    const tails = [0, 1, 2, 3].map((index) =>
      sourceBackedBlock(`tail-${index}`, `tail-text-${index}`, "x", options),
    );
    const layout = stackBlocks(
      [...base.blocks.map((block) => block.intrinsic), ...tails],
      options,
    );
    const flow = createCanvasFlowArtifactForTest({
      id: "diagnostic-reuse",
      layout,
    });
    const before = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt: fragmentainerAt(40),
    });
    expect(
      before.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === "GRID_ATOM_OVERFLOW" &&
          diagnostic.ownerKey === "short-paragraph",
      ),
    ).toBe(true);
    expect(before.dependencyIndex.get("short-paragraph")).toEqual({
      first: 1,
      last: 1,
    });
    const breakPolicies = new Map([
      [
        "tail-3",
        {
          breakBefore: "forced" as const,
          breakInside: "auto" as const,
          keepWithNext: false,
          minimumStartUnits: 1,
          minimumEndUnits: 1,
        },
      ],
    ]);
    const full = fragmentCanvasLinearFlow({
      flow,
      breakPolicies,
      fragmentainerAt: fragmentainerAt(40),
    });
    const incremental = fragmentCanvasLinearFlow({
      flow,
      breakPolicies,
      fragmentainerAt: fragmentainerAt(40),
      previousAcceptedArtifact: before,
    });
    expect(incremental.stats.mode).toBe("incremental");
    expect(incremental.stats.reusedPrefixFragmentainers).toBeGreaterThan(0);
    expect(incremental.diagnostics).toEqual(full.diagnostics);
    expect(fragmentSummary(incremental)).toEqual(fragmentSummary(full));
  });

  it("fragments a tall cell only at authoritative descendant line seams", () => {
    const layout = createGridFlow({ longText: "abcdefghijklmnopqrstuvwx" });
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({ id: "nested-cell", layout }),
      fragmentainerAt: fragmentainerAt(40),
    });
    expect(artifact.fragments).toHaveLength(2);
    expect(artifact.diagnostics).toEqual([]);
    expect(
      artifact.fragments.map((fragment) => fragment.layoutFragment?.height),
    ).toEqual([40, 40]);
    const scene = sceneForArtifact(artifact);
    expect(fragmentCellRanges(scene)).toEqual([
      [
        {
          ownerKey: "long-cell",
          ranges: [
            [0, 6],
            [6, 12],
          ],
        },
        { ownerKey: "short-cell", ranges: [[0, 6]] },
      ],
      [
        {
          ownerKey: "long-cell",
          ranges: [
            [12, 18],
            [18, 24],
          ],
        },
        { ownerKey: "short-cell", ranges: [] },
      ],
    ]);
    const source = layout.blocks[0]!.grid!.cells[0]!.blocks[0]!;
    const receipts = scene.sourceOccurrencesByBlockKey.get(source.key)!;
    expect(receipts.map((receipt) => receipt.sourceLineIndex)).toEqual([
      0, 1, 2, 3,
    ]);
    expect(
      receipts.every(
        (receipt) =>
          receipt.sourceBlock === source &&
          receipt.fragmentRect.height === receipt.sourceRect.height,
      ),
    ).toBe(true);
    for (const fragment of artifact.fragments) {
      expect(Object.isFrozen(fragment.layoutFragment)).toBe(true);
    }
  });

  it("paginates non-collinear cell content without cutting native lines", () => {
    const layout = createGridFlow({
      longText: "abcdefghijklmnopqrstuvwx",
      shortVerticalAlign: "center",
    });
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "independent-cell-lines",
        layout,
      }),
      fragmentainerAt: fragmentainerAt(40),
    });
    expect(
      artifact.fragments.map((fragment) => fragment.layoutFragment?.height),
    ).toEqual([40, 40]);
    expect(artifact.diagnostics).toEqual([]);
    const scene = sceneForArtifact(artifact);
    expect(fragmentCellRanges(scene)).toEqual([
      [
        {
          ownerKey: "long-cell",
          ranges: [
            [0, 6],
            [6, 12],
          ],
        },
        { ownerKey: "short-cell", ranges: [[0, 6]] },
      ],
      [
        {
          ownerKey: "long-cell",
          ranges: [
            [12, 18],
            [18, 24],
          ],
        },
        { ownerKey: "short-cell", ranges: [] },
      ],
    ]);
    const short =
      scene.targets[0]!.placements[0]!.layout.blocks[0]!.grid!.cells[1]!;
    expect(short.blocks[0]!.lines[0]!.y).toBe(10);
  });

  it("assigns seam anchors once while retaining an end-of-paragraph anchor", () => {
    const layout = createGridFlow({
      longText: "abcdefghijklmnopqrstuvwx",
      anchorOffsets: [6, 24],
    });
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({ id: "nested-anchors", layout }),
      fragmentainerAt: fragmentainerAt(20),
    });
    const scene = sceneForArtifact(artifact);
    expect(
      logicalOwnerTargets(scene, "long-paragraph", "anchor:6", "text"),
    ).toEqual(["target:1"]);
    expect(
      logicalOwnerTargets(scene, "long-paragraph", "anchor:24", "text"),
    ).toEqual(["target:3"]);
  });

  it("assigns non-identity visual ranges to their canonical source boundary", () => {
    const layout = createGridFlow({
      longText: "abcdefghijklmnopqrstuvwx",
      additionalSourceRanges: Object.freeze([
        Object.freeze({
          key: "wide-anchor",
          type: "text" as const,
          start: 6,
          end: 18,
          sourceStart: 0,
          sourceEnd: 0,
          mapping: "anchor" as const,
        }),
        Object.freeze({
          key: "before-boundary",
          type: "element" as const,
          start: 6,
          end: 18,
          mapping: "node-boundary" as const,
          boundaryEdge: "before" as const,

          sourceStart: 0,
          sourceEnd: 0,
        }),
        Object.freeze({
          key: "after-boundary",
          type: "element" as const,
          start: 6,
          end: 18,
          mapping: "node-boundary" as const,
          boundaryEdge: "after" as const,

          sourceStart: 0,
          sourceEnd: 0,
        }),
      ]),
    });
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "nested-non-identity-ranges",
        layout,
      }),
      fragmentainerAt: fragmentainerAt(20),
    });
    const scene = sceneForArtifact(artifact);
    expect(
      logicalOwnerTargets(scene, "long-paragraph", "wide-anchor", "text"),
    ).toEqual(["target:1"]);
    expect(
      logicalOwnerTargets(
        scene,
        "long-paragraph",
        "before-boundary",
        "element",
      ),
    ).toEqual(["target:1"]);
    expect(
      logicalOwnerTargets(scene, "long-paragraph", "after-boundary", "element"),
    ).toEqual(["target:2"]);
  });

  it("reserves one source-backed prefix when a measured group seam resumes", () => {
    const layout = createGridFlow({
      longText: "abcdefghijklmnopqrstuvwx",
      repeatedHeader: true,
    });
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "nested-cell-with-prefix",
        layout,
      }),
      fragmentainerAt: fragmentainerAt(60),
    });
    expect(
      artifact.fragments.map((fragment) => fragment.layoutFragment?.height),
    ).toEqual([60, 60]);
    expect(artifact.diagnostics).toEqual([]);
    const scene = sceneForArtifact(artifact);
    for (const key of ["header-left", "header-right"]) {
      const headers = scene.sourceOccurrencesByBlockKey.get(key)!;
      expect(
        headers.map((occurrence) => [
          occurrence.role,
          occurrence.placement.address.targetId,
          occurrence.fragmentRect.y,
        ]),
      ).toEqual([
        ["canonical", "target:0", 0],
        ["replica", "target:1", 0],
      ]);
      expect(headers[1]!.sourceBlock).toBe(headers[0]!.sourceBlock);
    }
    expect(
      scene.sourceOccurrencesByBlockKey
        .get("long-paragraph")!
        .map((occurrence) => [
          occurrence.sourceLineIndex,
          occurrence.fragmentRect.y,
        ]),
    ).toEqual([
      [0, 20],
      [1, 40],
      [2, 20],
      [3, 40],
    ]);
  });

  it("proves first, middle, and final nested units across three continuations", () => {
    const layout = createGridFlow({
      longText: "x".repeat(48),
      minimumStartUnits: 2,
      minimumEndUnits: 3,
    });
    const sizes = [40, 40, 60] as const;
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "nested-three-part",
        layout,
      }),
      fragmentainerAt(index) {
        const blockSize = sizes[index] ?? 60;
        return Object.freeze({
          id: `nested-three-part:${index}`,
          rect: Object.freeze({
            x: 0,
            y: 0,
            width: 120,
            height: blockSize,
          }),
          blockSize,
          writingMode: "horizontal-tb" as const,
        });
      },
    });

    expect(
      artifact.fragments.map((fragment) => fragment.layoutFragment?.height),
    ).toEqual([40, 60, 60]);
    const scene = sceneForArtifact(artifact);
    expect(
      fragmentCellRanges(scene).map(
        (cells) =>
          cells.find((cell) => cell.ownerKey === "long-cell")?.ranges.length,
      ),
    ).toEqual([2, 3, 3]);
    expect(artifact.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "FRAGMENT_OVERFLOW",
          fragmentainerId: "nested-three-part:1",
        }),
      ]),
    );
  });

  it("matches full composition after an incremental checkpoint resume", () => {
    const previousLayout = createGridFlow({
      longText: "a".repeat(48),
      minimumStartUnits: 2,
      minimumEndUnits: 3,
      leadingBlocks: 2,
    });
    const nextLayout = createGridFlow({
      longText: "b".repeat(48),
      minimumStartUnits: 2,
      minimumEndUnits: 3,
      leadingBlocks: 2,
    });
    const fragmentainerAt = (index: number) => {
      const blockSize = index < 4 ? 40 : 60;
      return Object.freeze({
        id: `checkpoint:${index}`,
        rect: Object.freeze({
          x: 0,
          y: 0,
          width: 120,
          height: blockSize,
        }),
        blockSize,
        writingMode: "horizontal-tb" as const,
      });
    };
    const previous = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "nested-checkpoint",
        layout: previousLayout,
      }),
      fragmentainerAt,
    });
    const incremental = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "nested-checkpoint",
        layout: nextLayout,
      }),
      fragmentainerAt,
      intrinsicChangedObjectKeys: new Set(["grid"]),
      previousAcceptedArtifact: previous,
    });
    const full = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "nested-checkpoint",
        layout: nextLayout,
      }),
      fragmentainerAt,
    });

    expect(incremental.stats.mode).toBe("incremental");
    expect(incremental.stats.reusedPrefixFragmentainers).toBeGreaterThan(0);
    expect(fragmentSummary(incremental)).toEqual(fragmentSummary(full));
    const incrementalScene = sceneForArtifact(incremental);
    const fullScene = sceneForArtifact(full);
    expect(fragmentCellRanges(incrementalScene)).toEqual(
      fragmentCellRanges(fullScene),
    );
    const currentSource = nextLayout.blocks.at(-1)!.grid!.cells[0]!.blocks[0]!;
    const previousSource =
      previousLayout.blocks.at(-1)!.grid!.cells[0]!.blocks[0]!;
    const currentOccurrences =
      incrementalScene.sourceOccurrencesByBlockKey.get("long-paragraph")!;
    expect(currentOccurrences).toHaveLength(8);
    expect(
      currentOccurrences.every(
        (occurrence) =>
          occurrence.sourceBlock === currentSource &&
          occurrence.sourceBlock !== previousSource,
      ),
    ).toBe(true);
  });

  it.each([
    { lines: 7, policy: "auto", capacity: 200, heights: [140], firstLines: 7 },
    {
      lines: 7,
      policy: "auto",
      capacity: 100,
      heights: [100, 40],
      firstLines: 5,
    },
    { lines: 3, policy: "avoid", capacity: 200, heights: [135], firstLines: 3 },
    {
      lines: 3,
      policy: "avoid",
      capacity: 100,
      heights: [90, 45],
      firstLines: 3,
    },
  ] as const)(
    "keeps $lines-line $policy rowspan content continuous with capacity $capacity",
    ({ lines, policy, capacity, heights, firstLines }) => {
      const layout = createSpanningGridFlow(lines, policy);
      const flow = createCanvasFlowArtifactForTest({
        id: "spanning-paragraph-occurrences",
        layout,
      });
      const artifact = fragmentCanvasLinearFlow({
        flow,
        fragmentainerAt: fragmentainerAt(capacity),
      });
      expect(
        artifact.fragments.map((fragment) => fragment.layoutFragment!.height),
      ).toEqual(heights);
      expect(artifact.diagnostics).toEqual([]);
      const scene = sceneForArtifact(artifact);
      const original = layout.blocks[0]!.grid!.cells[0]!.blocks[0]!;
      const occurrences = scene.sourceOccurrencesByBlockKey.get(original.key)!;
      expect(
        occurrences.map((occurrence) => occurrence.sourceLineIndex),
      ).toEqual(Array.from({ length: lines }, (_, index) => index));
      expect(
        occurrences.every(
          (occurrence) =>
            occurrence.sourceBlock === original &&
            occurrence.role === "canonical",
        ),
      ).toBe(true);
      expect(
        occurrences
          .filter(
            (occurrence) =>
              occurrence.placement.address.targetId === "target:0",
          )
          .map((occurrence) => occurrence.sourceLineIndex),
      ).toEqual(Array.from({ length: firstLines }, (_, index) => index));
      const resources: unknown[] = [];
      for (const target of scene.targets) {
        const physical = target.placements[0]!.layout;
        const cell = physical.blocks[0]!.grid!.cells[0]!;
        const visibleLines = cell.blocks.flatMap((block) => block.lines);
        expect(visibleLines.map((line) => line.y)).toEqual(
          visibleLines.map((_, index) => index * 20),
        );
        expect(
          new Set(cell.blocks.map((block) => block.paragraphOrigin!.y)).size,
        ).toBeLessThanOrEqual(1);
        const commands = compileParagraphRasterDisplayList({
          layout: physical,
          dpr: 1,
          zoom: 1,
          sourceRect: {
            x: 0,
            y: 0,
            width: 120,
            height: target.target.rect.height,
          },
        }).commands.filter(
          (command) => command.resource.id === "spanning-paragraph",
        );
        expect(commands.map((command) => command.y)).toEqual(
          cell.blocks.map((block) => block.paragraphOrigin!.y),
        );
        for (const command of commands) {
          resources.push(command.resource);
          expect(command.contentClip!.y).toBeGreaterThanOrEqual(0);
          expect(
            command.contentClip!.y + command.contentClip!.height,
          ).toBeLessThanOrEqual(target.target.rect.height + 0.001);
        }
      }
      expect(resources.every((resource) => resource === resources[0])).toBe(
        true,
      );
      const lastOffset = (lines - 1) * 6;
      const caret = caretOccurrenceForOffset(
        original,
        lastOffset,
        "downstream",
      )!;
      const visuals = visualPlacementsForSceneCaretOccurrence(
        scene,
        flow.id,
        caret,
        { key: "spanning-text", type: "text", offset: lastOffset },
      );
      expect(visuals).toHaveLength(1);
      expect(visuals[0]!.address.targetId).toBe(
        lines > firstLines ? "target:1" : "target:0",
      );
      expect(visuals[0]!.targetPoint.y).toBe(
        (lines > firstLines ? lines - firstLines - 1 : lines - 1) * 20,
      );
    },
  );

  it("keeps the line box of a cell with no descendant blocks indivisible", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 120,
      padding: 0,
      blockGap: 0,
      lineHeight: 20,
    });
    const grid = layoutUnpositionedBlockGrid(
      {
        columnWidths: [120],
        minimumRowHeights: [0],
        cellPadding: 0,
        lineHeight: 20,
        cells: [
          {
            source: {
              key: "empty-cell",
              row: 0,
              column: 0,
              fragmentation: { breakInside: "auto" },
            },
            intrinsicBlocks: [],
          },
        ],
      },
      options,
    );
    expect(grid.height).toBe(20);
    const outer: UnpositionedBlock = {
      key: "empty-grid",
      type: "grid",
      text: "",
      textNodeKeys: [],
      textNodeRanges: [],
      box: createBlockBoxGeometry(
        resolveCanvasBlockBoxStyle(),
        120,
        grid.height,
      ),
      grid,
    };
    const layout = stackBlocks([outer], options);
    const flow = createCanvasFlowArtifactForTest({
      id: "empty-grid-structure",
      layout,
    });
    for (const capacity of [100, 10]) {
      const artifact = fragmentCanvasLinearFlow({
        flow,
        fragmentainerAt: fragmentainerAt(capacity),
      });
      expect(artifact.completed).toBe(true);
      // An empty cell owns one indivisible line box; it overflows rather
      // than splitting into minimum-height-only fragments.
      expect(
        artifact.fragments.map((fragment) => fragment.layoutFragment!.height),
      ).toEqual([20]);
      expect(artifact.diagnostics.map((entry) => entry.code)).toEqual(
        capacity === 100 ? [] : ["GRID_ATOM_OVERFLOW", "FRAGMENT_OVERFLOW"],
      );
      expect(() => sceneForArtifact(artifact)).not.toThrow();
    }
  });

  it.each([
    { row: "auto", cell: "avoid" },
    { row: undefined, cell: "avoid" },
    { row: "auto", cell: null },
  ] as const)(
    "honors $cell cell keep policy with $row row policy after preceding content",
    ({ row, cell }) => {
      const layout = createGridFlow({
        longText: "a".repeat(18),
        shortText: "b".repeat(60),
        longBreakInside: cell,
        ...(row === undefined ? {} : { rowBreakInside: row }),
        leadingBlocks: 1,
        leadingBlockHeight: 50,
      });
      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "independent-cell-avoid",
          layout,
        }),
        fragmentainerAt: fragmentainerAt(100),
      });
      const scene = sceneForArtifact(artifact);
      expect(
        artifact.fragments.map((fragment) => fragment.layoutFragment?.height),
      ).toEqual([90, 100, 60]);
      expect(artifact.diagnostics).toEqual([]);
      const avoid = scene.sourceOccurrencesByBlockKey.get("long-paragraph")!;
      expect(
        avoid.map((occurrence) => [
          occurrence.sourceLineIndex,
          occurrence.placement.address.targetId,
        ]),
      ).toEqual([
        [0, "target:1"],
        [1, "target:1"],
        [2, "target:1"],
      ]);
      const auto = scene.sourceOccurrencesByBlockKey.get("short-paragraph")!;
      expect(
        auto
          .filter(
            (occurrence) =>
              occurrence.placement.address.targetId === "target:0",
          )
          .map((occurrence) => occurrence.sourceLineIndex),
      ).toEqual([0, 1]);
      expect(auto.map((occurrence) => occurrence.sourceLineIndex)).toEqual(
        Array.from({ length: 10 }, (_, index) => index),
      );
    },
  );

  it("accepts all 5,000 cell lines through both paged and unbounded public fragmentation", () => {
    const layout = createLargeGridFlow();
    const flow = createCanvasFlowArtifactForTest({
      id: "large-public-grid",
      layout,
    });
    const paged = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt: (index) => ({
        id: `large-page:${index}`,
        rect: { x: 0, y: 0, width: 300, height: 400 },
        blockSize: 400,
        writingMode: "horizontal-tb",
      }),
    });
    expect(paged.fragments).toHaveLength(50);
    expect(
      paged.fragments.every(
        (fragment) => fragment.layoutFragment?.height === 400,
      ),
    ).toBe(true);
    expect(paged.diagnostics).toEqual([]);
    const pagedScene = sceneForArtifact(paged);
    const unbounded = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt: (index) =>
        index === 0
          ? {
              id: "large-unbounded",
              rect: { x: 0, y: 0, width: 300, height: layout.height },
              blockSize: "unbounded",
              writingMode: "horizontal-tb",
            }
          : null,
    });
    expect(unbounded.fragments).toHaveLength(1);
    expect(unbounded.completed).toBe(true);
    expect(unbounded.diagnostics).toEqual([]);
    const unboundedScene = sceneForArtifact(unbounded);
    const summarize = (scene: CanvasSceneModel) =>
      [...scene.sourceOccurrencesByBlockKey].map(([key, occurrences]) => {
        expect(occurrences).toHaveLength(1);
        expect(occurrences[0]!.role).toBe("canonical");
        return [key, occurrences[0]!.sourceLineIndex];
      });
    expect(pagedScene.sourceOccurrencesByBlockKey.size).toBe(5000);
    expect(summarize(pagedScene)).toEqual(summarize(unboundedScene));
  });

  it("keeps grid layout and paged fragmentation work linear in the row count", () => {
    const measure = (rows: number) => {
      const started = performance.now();
      const layout = createLargeGridFlow(rows);
      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({ id: `linear-${rows}`, layout }),
        fragmentainerAt: (index) => ({
          id: `linear-page:${index}`,
          rect: { x: 0, y: 0, width: 300, height: 400 },
          blockSize: 400,
          writingMode: "horizontal-tb",
        }),
      });
      expect(artifact.completed).toBe(true);
      return performance.now() - started;
    };
    measure(100);
    const small = measure(250);
    const large = measure(1000);
    // Linear work is ~4x. The retired global seam proof grew ~16x.
    expect(large).toBeLessThan(Math.max(25, small) * 10);
  });

  it("matches a full recomposition after editing the middle of a table with many independent cell continuations", () => {
    const text = "a".repeat(720);
    const create = (longText: string) =>
      createGridFlow({
        longText,
        shortText: "b".repeat(600),
        shortLineHeight: 24,
        leadingBlocks: 4,
      });
    const previousLayout = create(text);
    const nextLayout = create(
      text.slice(0, 300) + "insertedtext" + text.slice(300),
    );
    const before = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "long-grid-edit",
        layout: previousLayout,
      }),
      fragmentainerAt: fragmentainerAt(80),
    });
    const flow = createCanvasFlowArtifactForTest({
      id: "long-grid-edit",
      layout: nextLayout,
    });
    const incremental = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt: fragmentainerAt(80),
      previousAcceptedArtifact: before,
      intrinsicChangedObjectKeys: new Set(["grid"]),
    });
    const full = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt: fragmentainerAt(80),
    });
    expect(before.fragments.length).toBeGreaterThan(10);
    expect(incremental.stats.mode).toBe("incremental");
    expect(incremental.stats.reusedPrefixFragmentainers).toBeGreaterThan(0);
    expect(fragmentSummary(incremental)).toEqual(fragmentSummary(full));
    const incrementalScene = sceneForArtifact(incremental);
    const fullScene = sceneForArtifact(full);
    expect(fragmentCellRanges(incrementalScene)).toEqual(
      fragmentCellRanges(fullScene),
    );
    const sourceCells = nextLayout.blocks.at(-1)!.grid!.cells;
    for (const cell of sourceCells) {
      const source = cell.blocks[0]!;
      const receipts = incrementalScene.sourceOccurrencesByBlockKey.get(
        source.key,
      )!;
      expect(
        receipts.every(
          (receipt) =>
            receipt.sourceBlock === source && receipt.role === "canonical",
        ),
      ).toBe(true);
      expect(receipts.map((receipt) => receipt.sourceLineIndex)).toEqual(
        source.lines.map((_, index) => index),
      );
    }
    const firstGridPage = fragmentCellRanges(incrementalScene).find(
      (cells) => cells.length > 0,
    )!;
    expect(firstGridPage.map((cell) => cell.ranges.length)).toEqual([4, 3]);
  });

  it("does not recursively copy a long source fingerprint into every continuation", () => {
    const longText = "x".repeat(1_200);
    const layout = createGridFlow({ longText });
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "nested-space-audit",
        layout,
      }),
      fragmentainerAt: fragmentainerAt(40),
    });
    expect(artifact.fragments).toHaveLength(100);
    const cursors = artifact.fragments.flatMap((fragment) =>
      fragment.nextCursor === null ? [] : [fragment.nextCursor],
    );
    expect(
      Math.max(...cursors.map((cursor) => cursor.fingerprint.length)),
    ).toBeLessThan(2_048);
    expect(
      Math.max(...artifact.fragments.map((fragment) => fragment.id.length)),
    ).toBeLessThan(4_096);
    expect(
      cursors.every((cursor) => !cursor.fingerprint.includes(longText)),
    ).toBe(true);
    // The grid continuation addresses source by identity, never by content.
    expect(
      Math.max(
        ...cursors.map((cursor) => JSON.stringify(cursor.continuation).length),
      ),
    ).toBeLessThan(1_024);
    const scene = sceneForArtifact(artifact);
    const occurrences =
      scene.sourceOccurrencesByBlockKey.get("long-paragraph")!;
    expect(occurrences).toHaveLength(200);
    expect(
      new Set(occurrences.map((occurrence) => occurrence.sourceLineIndex)).size,
    ).toBe(200);
  });

  it("materializes source-owned cell chrome and one collapsed continuation edge in accepted fragments", () => {
    const layout = createGridFlow({ longText: "abcdefghijklmnopqrstuvwx" });
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({ id: "fragment-chrome", layout }),
      fragmentainerAt: fragmentainerAt(40),
    });
    const scene = sceneForArtifact(artifact);
    const firstLayout = scene.targets[0]!.placements[0]!.layout;
    const secondLayout = scene.targets[1]!.placements[0]!.layout;
    const rect = Object.freeze({ x: 0, y: 0, width: 120, height: 40 });
    const firstBackground = primitiveList(firstLayout, rect, "background");
    const secondBackground = primitiveList(secondLayout, rect, "background");
    for (const [column, color] of [
      [0, "#fee2e2"],
      [1, "#dbeafe"],
    ] as const) {
      expect(backgroundChrome(firstBackground, color)).toEqual([
        {
          rect: { x: column * 60, y: 0, width: 60, height: 80 },
          radius: 6,
          clip: { x: column * 60, y: 0, width: 60, height: 40 },
        },
      ]);
      expect(backgroundChrome(secondBackground, color)).toEqual([
        {
          rect: { x: column * 60, y: -40, width: 60, height: 80 },
          radius: 6,
          clip: { x: column * 60, y: 0, width: 60, height: 40 },
        },
      ]);
    }
    expect(
      [firstBackground, secondBackground].map(
        (list) =>
          list.commands.filter(
            (command) =>
              command.kind === "chrome" &&
              command.operation.kind === "box-shadow",
          ).length,
      ),
    ).toEqual([2, 2]);
    const firstForeground = primitiveList(firstLayout, rect, "foreground");
    const secondForeground = primitiveList(secondLayout, rect, "foreground");
    expect(horizontalSeamRects(firstForeground, 39)).toEqual([
      { x: 0, y: 39, width: 120, height: 1 },
    ]);
    expect(horizontalSeamRects(secondForeground, 0)).toEqual([
      { x: 0, y: 0, width: 120, height: 1 },
    ]);
    const firstParagraph = compileParagraphRasterDisplayList({
      layout: firstLayout,
      dpr: 1,
      zoom: 1,
      sourceRect: rect,
    });
    const secondParagraph = compileParagraphRasterDisplayList({
      layout: secondLayout,
      dpr: 1,
      zoom: 1,
      sourceRect: rect,
    });
    expect(
      firstParagraph.commands.map((command) => command.resource.id),
    ).toEqual(["long-paragraph", "short-paragraph"]);
    expect(
      secondParagraph.commands.map((command) => command.resource.id),
    ).toEqual(["long-paragraph"]);
    expect(secondParagraph.commands[0]!.resource).toBe(
      firstParagraph.commands[0]!.resource,
    );
    expect(layout.blocks[0]!.grid!.cells.map((cell) => cell.rect)).toEqual([
      { x: 0, y: 0, width: 60, height: 80 },
      { x: 60, y: 0, width: 60, height: 80 },
    ]);
  });

  it("uses one explicit cut-edge owner without changing collapsed border width", () => {
    const layout = createGridFlow({
      longText: "abcdefghijklmnopqrstuvwx",
      fragmentEdges: Object.freeze({
        blockStart: "suppress",
        blockEnd: "paint",
      }),
    });
    const artifact = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "fragment-edge-policy",
        layout,
      }),
      fragmentainerAt: fragmentainerAt(40),
    });
    const scene = sceneForArtifact(artifact);
    const rect = Object.freeze({ x: 0, y: 0, width: 120, height: 40 });
    const first = primitiveList(
      scene.targets[0]!.placements[0]!.layout,
      rect,
      "foreground",
    );
    const second = primitiveList(
      scene.targets[1]!.placements[0]!.layout,
      rect,
      "foreground",
    );
    expect(horizontalSeamRects(first, 39)).toEqual([
      { x: 0, y: 39, width: 120, height: 1 },
    ]);
    expect(horizontalSeamRects(second, 0)).toEqual([]);
  });
});

function createGridFlow(input: {
  readonly longText: string;
  readonly shortText?: string;
  readonly shortLineHeight?: number;
  readonly longBreakInside?: "auto" | "avoid" | null;
  readonly rowBreakInside?: "auto" | "avoid";
  readonly shortVerticalAlign?: "start" | "center" | "end";
  readonly fragmentation?: boolean;
  readonly repeatedHeader?: boolean;
  readonly anchorOffsets?: readonly number[];
  readonly additionalSourceRanges?: readonly NonNullable<
    UnpositionedBlock["sourceRanges"]
  >[number][];
  readonly minimumStartUnits?: number;
  readonly minimumEndUnits?: number;
  readonly leadingBlocks?: number;
  readonly leadingBlockHeight?: number;
  readonly fragmentEdges?: Readonly<{
    readonly blockStart: "paint" | "suppress";
    readonly blockEnd: "paint" | "suppress";
  }>;
}): FlowLayoutArtifact {
  const options = createDeterministicLayoutOptions({
    contentWidth: 120,
    padding: 0,
    blockGap: 0,
    lineHeight: 20,
    unitWidth: 10,
  });
  const longBase = sourceBackedBlock(
    "long-paragraph",
    "long-text",
    input.longText,
    { ...options, contentWidth: 60 },
  );
  const additionalSourceRanges = [
    ...(input.anchorOffsets ?? []).map((offset) =>
      Object.freeze({
        key: `anchor:${offset}`,
        type: "text" as const,
        start: offset,
        end: offset,
        sourceStart: 0,
        sourceEnd: 0,
        mapping: "anchor" as const,
      }),
    ),
    ...(input.additionalSourceRanges ?? []),
  ];
  const long =
    additionalSourceRanges.length === 0
      ? longBase
      : Object.freeze({
          ...longBase,
          sourceRanges: Object.freeze([
            ...(longBase.sourceRanges ?? []),
            ...additionalSourceRanges,
          ]),
        });
  const shortOptions =
    input.shortLineHeight === undefined
      ? { ...options, contentWidth: 60 }
      : createDeterministicLayoutOptions({
          contentWidth: 60,
          padding: 0,
          blockGap: 0,
          lineHeight: input.shortLineHeight,
          unitWidth: 10,
        });
  const short = sourceBackedBlock(
    "short-paragraph",
    "short-text",
    input.shortText ?? "short!",
    shortOptions,
  );
  const headerLeft = sourceBackedBlock(
    "header-left",
    "header-left-text",
    "H1",
    {
      ...options,
      contentWidth: 60,
    },
  );
  const headerRight = sourceBackedBlock(
    "header-right",
    "header-right-text",
    "H2",
    { ...options, contentWidth: 60 },
  );
  const fragmentation =
    input.fragmentation === false
      ? undefined
      : Object.freeze({
          breakInside: "auto" as const,
          minimumStartUnits: input.minimumStartUnits ?? 1,
          minimumEndUnits: input.minimumEndUnits ?? 1,
          fragmentEdges:
            input.fragmentEdges ??
            Object.freeze({
              blockStart: "paint" as const,
              blockEnd: "paint" as const,
            }),
        });
  const grid = layoutUnpositionedBlockGrid(
    {
      columnWidths: [60, 60],
      minimumRowHeights: input.repeatedHeader === true ? [20, 0] : [0],
      cells: Object.freeze([
        ...(input.repeatedHeader === true
          ? [
              Object.freeze({
                source: Object.freeze({
                  key: "header-left-cell",
                  row: 0,
                  column: 0,
                }),
                intrinsicBlocks: Object.freeze([headerLeft]),
              }),
              Object.freeze({
                source: Object.freeze({
                  key: "header-right-cell",
                  row: 0,
                  column: 1,
                }),
                intrinsicBlocks: Object.freeze([headerRight]),
              }),
            ]
          : []),
        Object.freeze({
          source: Object.freeze({
            key: "long-cell",
            row: input.repeatedHeader === true ? 1 : 0,
            column: 0,
            chromeStyle: Object.freeze({
              background: Object.freeze({ kind: "solid", color: "#fee2e2" }),
              borderRadius: 6,
              boxShadows: Object.freeze([
                Object.freeze({
                  color: "rgba(0, 0, 0, 0.2)",
                  offsetX: 0,
                  offsetY: 1,
                  blurRadius: 2,
                }),
              ]),
            }),
            ...(fragmentation === undefined || input.longBreakInside === null
              ? {}
              : {
                  fragmentation: Object.freeze({
                    ...fragmentation,
                    breakInside:
                      input.longBreakInside ?? fragmentation.breakInside,
                  }),
                }),
          }),
          intrinsicBlocks: Object.freeze([long]),
        }),
        Object.freeze({
          source: Object.freeze({
            key: "short-cell",
            row: input.repeatedHeader === true ? 1 : 0,
            column: 1,
            verticalAlign: input.shortVerticalAlign ?? "start",
            chromeStyle: Object.freeze({
              background: Object.freeze({ kind: "solid", color: "#dbeafe" }),
              borderRadius: 6,
              boxShadows: Object.freeze([
                Object.freeze({
                  color: "rgba(0, 0, 0, 0.2)",
                  offsetX: 0,
                  offsetY: 1,
                  blurRadius: 2,
                }),
              ]),
            }),
            ...(fragmentation === undefined ? {} : { fragmentation }),
          }),
          intrinsicBlocks: Object.freeze([short]),
        }),
      ]),
      cellPadding: 0,
      lineHeight: 20,
      borderColor: "#000000",
      ...(input.rowBreakInside === undefined
        ? {}
        : {
            rowFragmentation: Object.freeze(
              Array.from(
                { length: input.repeatedHeader === true ? 2 : 1 },
                () => Object.freeze({ breakInside: input.rowBreakInside! }),
              ),
            ),
          }),
      ...(input.repeatedHeader === true
        ? { continuationPrefixRows: Object.freeze({ startRow: 0, endRow: 1 }) }
        : {}),
    },
    options,
  );
  const outer: UnpositionedBlock = Object.freeze({
    key: "grid",
    type: "grid",
    text: "",
    box: createBlockBoxGeometry(resolveCanvasBlockBoxStyle(), 120, grid.height),
    textNodeKeys: Object.freeze([]),
    textNodeRanges: Object.freeze([]),
    sourceRanges: Object.freeze([]),
    grid,
  });
  const leadingOptions =
    input.leadingBlockHeight === undefined
      ? options
      : createDeterministicLayoutOptions({
          contentWidth: 120,
          padding: 0,
          blockGap: 0,
          lineHeight: input.leadingBlockHeight,
          unitWidth: 10,
        });
  const leading = Array.from({ length: input.leadingBlocks ?? 0 }, (_, index) =>
    sourceBackedBlock(
      `leading-block:${index}`,
      `leading-text:${index}`,
      input.leadingBlockHeight === undefined
        ? String(index).repeat(24)
        : String(index),
      leadingOptions,
    ),
  );
  return stackBlocks(Object.freeze([...leading, outer]), options);
}

function createSpanningGridFlow(
  lineCount: number,
  policy: "auto" | "avoid",
): FlowLayoutArtifact {
  const options = createDeterministicLayoutOptions({
    contentWidth: 120,
    padding: 0,
    blockGap: 0,
    lineHeight: 20,
    unitWidth: 10,
  });
  const spanning = sourceBackedBlock(
    "spanning-paragraph",
    "spanning-text",
    "x".repeat(lineCount * 6),
    { ...options, contentWidth: 60 },
  );
  const grid = layoutUnpositionedBlockGrid(
    {
      columnWidths: [60, 60],
      minimumRowHeights: [45, 45, 45],
      cellPadding: 0,
      lineHeight: 20,
      cells: [
        {
          source: {
            key: "spanning-cell",
            row: 0,
            column: 0,
            rowSpan: 3,
            fragmentation: { breakInside: policy },
          },
          intrinsicBlocks: [spanning],
        },
        ...[0, 1, 2].map((row) => ({
          source: {
            key: `cell:${row}`,
            row,
            column: 1,
            fragmentation: { breakInside: "auto" as const },
          },
          intrinsicBlocks: [
            sourceBackedBlock(`paragraph:${row}`, `text:${row}`, "x", {
              ...options,
              contentWidth: 60,
            }),
          ],
        })),
      ],
    },
    options,
  );
  const outer: UnpositionedBlock = {
    key: "spanning-grid",
    type: "grid",
    text: "",
    textNodeKeys: [],
    textNodeRanges: [],
    box: createBlockBoxGeometry(resolveCanvasBlockBoxStyle(), 120, grid.height),
    grid,
  };
  return stackBlocks([outer], options);
}

function createLargeGridFlow(rows = 1000): FlowLayoutArtifact {
  const options = createDeterministicLayoutOptions({
    contentWidth: 300,
    padding: 0,
    blockGap: 0,
    lineHeight: 20,
    unitWidth: 10,
  });
  const grid = layoutUnpositionedBlockGrid(
    {
      columnWidths: [60, 60, 60, 60, 60],
      minimumRowHeights: Array.from({ length: rows }, () => 20),
      cellPadding: 0,
      lineHeight: 20,
      cells: Array.from({ length: rows }, (_, row) =>
        Array.from({ length: 5 }, (_, column) => ({
          source: {
            key: `cell:${row}:${column}`,
            row,
            column,
            fragmentation: { breakInside: "auto" as const },
          },
          intrinsicBlocks: [
            sourceBackedBlock(
              `paragraph:${row}:${column}`,
              `text:${row}:${column}`,
              "cell",
              { ...options, contentWidth: 60 },
            ),
          ],
        })),
      ).flat(),
    },
    options,
  );
  const block: UnpositionedBlock = Object.freeze({
    key: "large-grid",
    type: "grid",
    text: "",
    box: createBlockBoxGeometry(resolveCanvasBlockBoxStyle(), 300, grid.height),
    textNodeKeys: Object.freeze([]),
    textNodeRanges: Object.freeze([]),
    grid,
  });
  return stackBlocks([block], options);
}

function fragmentSummary(
  artifact: ReturnType<typeof fragmentCanvasLinearFlow>,
) {
  return artifact.fragments.map((fragment) => ({
    cursor: fragment.nextCursor?.fingerprint ?? null,
    source: [fragment.sourceStart, fragment.sourceEnd],
    size:
      fragment.layoutFragment?.height ??
      fragment.sourceEnd - fragment.sourceStart,
    fragment: fragment.layoutFragment?.fingerprint ?? null,
  }));
}

function sceneForArtifact(
  artifact: ReturnType<typeof fragmentCanvasLinearFlow>,
): CanvasSceneModel {
  const layout = getCanvasFlowLayoutForTest(artifact.flow);
  let top = 0;
  const targets = artifact.fragments.map((fragment, index) => {
    const height =
      fragment.layoutFragment?.height ??
      fragment.sourceEnd - fragment.sourceStart;
    const width = fragment.layoutFragment?.width ?? layout.width;
    const target = {
      id: `target:${index}`,
      rect: { x: 0, y: top, width, height },
      placements: [
        {
          id: `placement:${index}`,
          flowId: artifact.flowId,
          fragmentId: fragment.id,
          ...(fragment.layoutFragment === undefined
            ? {}
            : { fragment: fragment.layoutFragment }),
          sourceRect: {
            x: 0,
            y: fragment.layoutFragment === undefined ? fragment.sourceStart : 0,
            width,
            height,
          },
          rect: { x: 0, y: 0, width, height },
        },
      ],
    };
    top += height;
    return target;
  });
  return createCanvasSceneModelForTest([artifact.flow], {
    width: layout.width,
    height: top,
    targets,
  });
}

function fragmentCellRanges(scene: CanvasSceneModel) {
  return scene.targets.map((target) =>
    target.placements.flatMap((placement) =>
      placement.layout.blocks
        .filter(
          (block) =>
            placement.placement.fragment !== undefined ||
            (block.box.marginBox.y >= placement.placement.sourceRect.y &&
              block.box.marginBox.y + block.box.marginBox.height <=
                placement.placement.sourceRect.y +
                  placement.placement.sourceRect.height),
        )
        .flatMap((block) =>
          (block.grid?.cells ?? []).map((cell) => ({
            ownerKey: cell.source.key,
            ranges: cell.blocks.flatMap((child) =>
              child.lines.map((line) => [line.startOffset, line.endOffset]),
            ),
          })),
        ),
    ),
  );
}

function logicalOwnerTargets(
  scene: CanvasSceneModel,
  blockKey: string,
  key: string,
  type: "text" | "element",
) {
  const receipts = scene.sourceOccurrencesByBlockKey.get(blockKey)!;
  const block = receipts[0]!.sourceBlock;
  return block.lines.flatMap((line) => {
    const occurrence = caretOccurrenceForOffset(
      block,
      line.startOffset,
      "downstream",
    );
    if (occurrence === null)
      throw new Error("Fixture source requires a native caret");
    return visualPlacementsForSceneCaretOccurrence(
      scene,
      scene.flows[0]!.id,
      occurrence,
      { key, type, offset: 0 },
    ).map((visual) => visual.address.targetId);
  });
}

function primitiveList(
  layout: DocumentLayout,
  sourceRect: Readonly<{ x: number; y: number; width: number; height: number }>,
  pass: "background" | "foreground",
) {
  return compileCanvasPrimitiveDisplayList({
    layout,
    cssWidth: layout.width,
    cssHeight: layout.height,
    background: "#ffffff",
    dpr: 1,
    zoom: 1,
    color: "#111827",
    caret: null,
    selection: null,
    gridSelection: null,
    gridResizePreview: null,
    showCaret: false,
    sourceRect,
    pass,
  });
}

function backgroundChrome(
  list: ReturnType<typeof compileCanvasPrimitiveDisplayList>,
  color: string,
) {
  return list.commands.flatMap((command) =>
    command.kind === "chrome" &&
    command.operation.kind === "fill" &&
    command.operation.paint.kind === "solid" &&
    command.operation.paint.color === color
      ? [
          {
            rect: command.operation.rect,
            radius: command.operation.borderRadius,
            clip: command.contentClip,
          },
        ]
      : [],
  );
}

function horizontalSeamRects(
  list: ReturnType<typeof compileCanvasPrimitiveDisplayList>,
  y: number,
) {
  return list.commands.flatMap((command) =>
    command.kind === "fill-rect" &&
    command.color === "#000000" &&
    command.rect.y === y &&
    command.rect.height === 1
      ? [command.rect]
      : [],
  );
}

function sourceBackedBlock(
  blockKey: string,
  textKey: string,
  text: string,
  options: Parameters<
    typeof createDeterministicUnpositionedBlock
  >[0]["options"],
): UnpositionedBlock {
  const block = createDeterministicUnpositionedBlock({
    key: blockKey,
    text,
    options,
  });
  return Object.freeze({
    ...block,
    textNodeKeys: Object.freeze([textKey]),
    textNodeRanges: Object.freeze([{ start: 0, end: text.length }]),
    sourceRanges: Object.freeze([
      Object.freeze({
        key: textKey,
        type: "text" as const,
        start: 0,
        end: text.length,

        sourceStart: 0,
        sourceEnd: text.length,
        mapping: "identity" as const,
      }),
    ]),
  });
}

function fragmentainerAt(
  blockSize: number,
): CanvasLinearFlowFragmentationInput["fragmentainerAt"] {
  return (index) =>
    Object.freeze({
      id: `fragmentainer:${index}`,
      rect: Object.freeze({ x: 0, y: 0, width: 120, height: blockSize }),
      blockSize,
      writingMode: "horizontal-tb",
    });
}
