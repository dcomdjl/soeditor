/**
 * Cross-Surface caret/selection parity baseline.
 *
 * Every scenario seeds the same document into two editors, applies the same
 * trusted (Playwright) keyboard/pointer sequence to a DOM Surface and to a
 * Canvas Surface, and records the Lexical selection after each step plus the
 * final document. Each scenario yields three tests:
 *
 * - `[dom]` / `[canvas]` pin each engine's current behavior (refactor guard);
 * - `parity` asserts both engines produce the identical trace. A known
 *   divergence instead asserts that the traces still differ (an inverted
 *   `it.fails`: plain `it.fails` would make Vitest browser mode write a
 *   failure screenshot on every green run). Converging a divergence turns
 *   that test red and forces both baselines to be updated together.
 *
 * Trace notation (paths are tree indices from root, keys differ per editor):
 *   `0/1/0:t2`       collapsed text point, offset 2
 *   `0:e1`           collapsed element point (paragraph 0, child offset 1)
 *   `a->b`           anchor -> focus range
 *   `node[0/1]`      NodeSelection
 *   `…{before:1}`    painted source-free presentation caret: shell part + offset
 *   `doc=…`          final document snapshot
 */
import { afterEach, describe, expect, it } from "vitest";
import { server } from "vitest/browser";

import {
  caret,
  mountCaretParityHarness,
  nodeSelection,
  type CaretParityDocument,
  type CaretParityEngine,
  type CaretParityHarness,
  type CaretParitySelection,
} from "./caret-parity.test-support.js";

type BrowserName = "chromium" | "firefox" | "webkit";

const BROWSER = server.browser as BrowserName;
const APPLE = server.platform === "darwin";

const cleanups: Array<() => void> = [];

afterEach(() => {
  const errors: unknown[] = [];
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  document.body.replaceChildren();
  if (errors.length > 0) {
    throw new AggregateError(errors, "Caret parity fixture cleanup failed");
  }
});

// ---------------------------------------------------------------------------
// Scenario model
// ---------------------------------------------------------------------------

interface PointerStep {
  readonly label: string;
  readonly at: (harness: CaretParityHarness) => { x: number; y: number };
  /** Hold Shift for the click (extend the current selection). */
  readonly shift?: boolean;
}

type Step = string | PointerStep;
type Trace = readonly string[];
type PerBrowser = Readonly<
  { default: Trace } & Partial<Record<BrowserName, Trace>>
>;

interface Scenario {
  readonly name: string;
  readonly doc: CaretParityDocument;
  readonly start: CaretParitySelection;
  readonly steps: readonly Step[];
  readonly dom: Trace | PerBrowser;
  readonly canvas: Trace | PerBrowser;
  /** Why the scenario only runs on some environments. */
  readonly onlyIf?: Readonly<{
    readonly when: boolean;
    readonly reason: string;
  }>;
}

function resolve(expected: Trace | PerBrowser): Trace {
  if (Array.isArray(expected)) return expected as Trace;
  const perBrowser = expected as PerBrowser;
  return perBrowser[BROWSER] ?? perBrowser.default;
}

function format(selection: CaretParitySelection): string {
  if (selection.kind === "none") return "none";
  if (selection.kind === "node") return `node[${selection.nodes.join(",")}]`;
  const point = (value: { path: string; type: string; offset: number }) =>
    `${value.path}:${value.type === "text" ? "t" : "e"}${value.offset}`;
  const { anchor, focus } = selection;
  return anchor.path === focus.path &&
    anchor.type === focus.type &&
    anchor.offset === focus.offset
    ? point(anchor)
    : `${point(anchor)}->${point(focus)}`;
}

function snapshot(harness: CaretParityHarness): string {
  const stop = harness.presentationCaret();
  return `${format(harness.selection())}${
    stop === null ? "" : `{${stop.part}:${stop.offset}}`
  }`;
}

async function runTrace(
  engine: CaretParityEngine,
  scenario: Scenario,
): Promise<Trace> {
  const harness = await mountCaretParityHarness(engine, scenario.doc, cleanups);
  await harness.select(scenario.start);
  const trace = [snapshot(harness)];
  for (const step of scenario.steps) {
    if (typeof step === "string") {
      await harness.press(step);
    } else {
      await harness.clickAt(step.at(harness), { shift: step.shift === true });
    }
    trace.push(snapshot(harness));
  }
  trace.push(`doc=${JSON.stringify(harness.document())}`);
  harness.dispose();
  return trace;
}

function defineScenario(scenario: Scenario): void {
  const dom = resolve(scenario.dom);
  const canvas = resolve(scenario.canvas);
  const agree = JSON.stringify(dom) === JSON.stringify(canvas);
  const traces = new Map<CaretParityEngine, Trace>();
  const run = async (engine: CaretParityEngine): Promise<Trace> => {
    const cached = traces.get(engine);
    if (cached !== undefined) return cached;
    const trace = await runTrace(engine, scenario);
    traces.set(engine, trace);
    return trace;
  };
  const enabled = scenario.onlyIf?.when ?? true;
  const title = enabled
    ? scenario.name
    : `${scenario.name} (skipped: ${scenario.onlyIf!.reason})`;
  describe.skipIf(!enabled)(title, () => {
    it("[dom] baseline", async () => {
      expect(await run("dom")).toEqual(dom);
    });
    it("[canvas] baseline", async () => {
      expect(await run("canvas")).toEqual(canvas);
    });
    it(agree ? "parity" : "parity: KNOWN DOM/Canvas divergence", async () => {
      const domTrace = await run("dom");
      const canvasTrace = await run("canvas");
      if (agree) {
        expect(canvasTrace).toEqual(domTrace);
      } else {
        expect(canvasTrace).not.toEqual(domTrace);
      }
    });
  });
}

const R = "{ArrowRight}";
const L = "{ArrowLeft}";
const SHIFT_R = "{Shift>}{ArrowRight}{/Shift}";
const SHIFT_L = "{Shift>}{ArrowLeft}{/Shift}";

const center = (rect: DOMRect, fraction = 0.5) => ({
  x: rect.left + rect.width * fraction,
  y: rect.top + rect.height / 2,
});

// ---------------------------------------------------------------------------
// Plain text
// ---------------------------------------------------------------------------

const GRAPHEMES = "aé\u{1F600}b"; // a, e+combining acute, emoji, b

describe("plain text", () => {
  defineScenario({
    name: "ArrowRight/ArrowLeft step by grapheme (combining mark, emoji)",
    doc: [[GRAPHEMES]],
    start: caret("0/0", 0),
    steps: [R, R, R, R, R, L, L, L, L, L],
    dom: [
      "0/0:t0",
      "0/0:t1",
      "0/0:t3",
      "0/0:t5",
      "0/0:t6",
      "0/0:t6",
      "0/0:t5",
      "0/0:t3",
      "0/0:t1",
      "0/0:t0",
      "0/0:t0",
      `doc=[["${GRAPHEMES}"]]`,
    ],
    canvas: [
      "0/0:t0",
      "0/0:t1",
      "0/0:t3",
      "0/0:t5",
      "0/0:t6",
      "0/0:t6",
      "0/0:t5",
      "0/0:t3",
      "0/0:t1",
      "0/0:t0",
      "0/0:t0",
      `doc=[["${GRAPHEMES}"]]`,
    ],
  });

  defineScenario({
    name: "Escape then ArrowRight in plain text",
    doc: [["abc"]],
    start: caret("0/0", 1),
    steps: ["{Escape}", R],
    // Both engines dispatch KEY_ESCAPE_COMMAND; Lexical RichText's default
    // blurs the editor (keyboard users can leave it), so focus leaves to
    // <body> and the following Arrow never reaches the Surface.
    dom: ["0/0:t1", "0/0:t1", "0/0:t1", 'doc=[["abc"]]'],
    canvas: ["0/0:t1", "0/0:t1", "0/0:t1", 'doc=[["abc"]]'],
  });

  defineScenario({
    name: "Shift+Arrow extends and shrinks a range, ArrowLeft collapses to start",
    doc: [["abcdef"]],
    start: caret("0/0", 1),
    steps: [SHIFT_R, SHIFT_R, SHIFT_L, L],
    dom: [
      "0/0:t1",
      "0/0:t1->0/0:t2",
      "0/0:t1->0/0:t3",
      "0/0:t1->0/0:t2",
      "0/0:t1",
      'doc=[["abcdef"]]',
    ],
    canvas: [
      "0/0:t1",
      "0/0:t1->0/0:t2",
      "0/0:t1->0/0:t3",
      "0/0:t1->0/0:t2",
      "0/0:t1",
      'doc=[["abcdef"]]',
    ],
  });

  defineScenario({
    name: "Shift+ArrowLeft extends backwards, ArrowRight collapses to end",
    doc: [["abcdef"]],
    start: caret("0/0", 3),
    steps: [SHIFT_L, SHIFT_L, R],
    dom: [
      "0/0:t3",
      "0/0:t3->0/0:t2",
      "0/0:t3->0/0:t1",
      "0/0:t3",
      'doc=[["abcdef"]]',
    ],
    canvas: [
      "0/0:t3",
      "0/0:t3->0/0:t2",
      "0/0:t3->0/0:t1",
      "0/0:t3",
      'doc=[["abcdef"]]',
    ],
  });

  defineScenario({
    name: "Shift+Home selects to line start",
    doc: [["abc def"]],
    start: caret("0/0", 3),
    steps: ["{Shift>}{Home}{/Shift}"],
    dom: ["0/0:t3", "0/0:t3->0/0:t0", 'doc=[["abc def"]]'],
    canvas: ["0/0:t3", "0/0:t3->0/0:t0", 'doc=[["abc def"]]'],
  });

  // Shift+click extends the current range to the clicked caret position.
  // macOS editing behavior (Blink/WebKit) keeps the endpoint farther from the
  // click as the new anchor; other platforms keep the anchor.
  const at = (path: string, offset: number) => (h: CaretParityHarness) =>
    center(h.textRect(path, offset, offset + 1), 0.1);

  defineScenario({
    name: "Shift+click extends a caret into a range",
    doc: [["abcdef"]],
    start: caret("0/0", 1),
    steps: [{ label: "before e", at: at("0/0", 4), shift: true }],
    dom: ["0/0:t1", "0/0:t1->0/0:t4", 'doc=[["abcdef"]]'],
    canvas: ["0/0:t1", "0/0:t1->0/0:t4", 'doc=[["abcdef"]]'],
  });

  defineScenario({
    name: "Shift+click extends across paragraphs",
    doc: [["abcd"], ["efgh"]],
    start: caret("0/0", 2),
    steps: [{ label: "before g", at: at("1/0", 2), shift: true }],
    dom: ["0/0:t2", "0/0:t2->1/0:t2", 'doc=[["abcd"],["efgh"]]'],
    canvas: ["0/0:t2", "0/0:t2->1/0:t2", 'doc=[["abcd"],["efgh"]]'],
  });

  const SHIFT_CLICK_BEFORE_RANGE = APPLE
    ? ["0/0:t2->0/0:t4", "0/0:t4->0/0:t1", 'doc=[["abcdef"]]']
    : ["0/0:t2->0/0:t4", "0/0:t2->0/0:t1", 'doc=[["abcdef"]]'];
  defineScenario({
    name: "Shift+click before a forward range (platform base endpoint)",
    doc: [["abcdef"]],
    start: {
      kind: "range",
      anchor: { path: "0/0", type: "text", offset: 2 },
      focus: { path: "0/0", type: "text", offset: 4 },
    },
    steps: [{ label: "before b", at: at("0/0", 1), shift: true }],
    dom: SHIFT_CLICK_BEFORE_RANGE,
    canvas: SHIFT_CLICK_BEFORE_RANGE,
  });

  // Line-boundary keys are platform editing commands. On macOS, Home/End are
  // native scroll commands and Cmd+Arrow moves to the line edge.
  defineScenario({
    name: "Home moves to line start (non-Apple platforms)",
    doc: [["abc def"]],
    start: caret("0/0", 3),
    steps: ["{Home}"],
    dom: ["0/0:t3", "0/0:t0", 'doc=[["abc def"]]'],
    canvas: ["0/0:t3", "0/0:t0", 'doc=[["abc def"]]'],
    onlyIf: { when: !APPLE, reason: "macOS maps Home to scrolling" },
  });

  defineScenario({
    name: "End moves to line end (non-Apple platforms)",
    doc: [["abc def"]],
    start: caret("0/0", 3),
    steps: ["{End}"],
    dom: ["0/0:t3", "0/0:t7", 'doc=[["abc def"]]'],
    canvas: ["0/0:t3", "0/0:t7", 'doc=[["abc def"]]'],
    onlyIf: { when: !APPLE, reason: "macOS maps End to scrolling" },
  });

  defineScenario({
    name: "macOS Home key",
    doc: [["abc def"]],
    start: caret("0/0", 3),
    steps: ["{Home}"],
    dom: {
      default: ["0/0:t3", "0/0:t3", 'doc=[["abc def"]]'],
      chromium: ["0/0:t3", "0/0:t0", 'doc=[["abc def"]]'],
    },
    canvas: ["0/0:t3", "0/0:t0", 'doc=[["abc def"]]'],
    onlyIf: { when: APPLE, reason: "macOS-specific key binding baseline" },
  });

  defineScenario({
    name: "macOS End key",
    doc: [["abc def"]],
    start: caret("0/0", 3),
    steps: ["{End}"],
    dom: ["0/0:t3", "0/0:t3", 'doc=[["abc def"]]'],
    canvas: ["0/0:t3", "0/0:t7", 'doc=[["abc def"]]'],
    onlyIf: { when: APPLE, reason: "macOS-specific key binding baseline" },
  });

  defineScenario({
    name: "macOS Cmd+ArrowLeft / Cmd+ArrowRight move to line edges",
    doc: [["abc def"]],
    start: caret("0/0", 3),
    steps: ["{Meta>}{ArrowLeft}{/Meta}", "{Meta>}{ArrowRight}{/Meta}"],
    dom: ["0/0:t3", "0/0:t0", "0/0:t7", 'doc=[["abc def"]]'],
    canvas: ["0/0:t3", "0/0:t2", "0/0:t3", 'doc=[["abc def"]]'],
    onlyIf: { when: APPLE, reason: "Cmd+Arrow is the macOS line command" },
  });

  // Explicit LineBreakNode keeps both engines' line boxes identical without
  // relying on soft-wrap widths (DOM monospace vs deterministic Canvas glyphs).
  const LINES: CaretParityDocument = [["abcd", { lineBreak: true }, "efgh"]];
  const LINES_DOC = 'doc=[["abcd",{"linebreak":true},"efgh"]]';

  defineScenario({
    name: "ArrowDown/ArrowUp across an explicit line break keep the column",
    doc: LINES,
    start: caret("0/0", 2),
    steps: ["{ArrowDown}", "{ArrowUp}"],
    dom: ["0/0:t2", "0/2:t2", "0/0:t2", LINES_DOC],
    canvas: ["0/0:t2", "0/2:t2", "0/0:t2", LINES_DOC],
  });

  defineScenario({
    name: "ArrowUp on the first line",
    doc: LINES,
    start: caret("0/0", 2),
    steps: ["{ArrowUp}"],
    dom: ["0/0:t2", "0/0:t0", LINES_DOC],
    canvas: ["0/0:t2", "0/0:t2", LINES_DOC],
  });

  defineScenario({
    name: "ArrowDown on the last line",
    doc: LINES,
    start: caret("0/2", 2),
    steps: ["{ArrowDown}"],
    dom: ["0/2:t2", "0/2:t4", LINES_DOC],
    canvas: ["0/2:t2", "0/2:t2", LINES_DOC],
  });
});

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

describe("blocks", () => {
  const TWO: CaretParityDocument = [["ab"], ["cd"]];
  const TWO_DOC = 'doc=[["ab"],["cd"]]';

  defineScenario({
    name: "ArrowDown/ArrowUp between paragraphs keep the column",
    doc: [["abcd"], ["efgh"]],
    start: caret("0/0", 2),
    steps: ["{ArrowDown}", "{ArrowUp}"],
    dom: ["0/0:t2", "1/0:t2", "0/0:t2", 'doc=[["abcd"],["efgh"]]'],
    canvas: ["0/0:t2", "1/0:t2", "0/0:t2", 'doc=[["abcd"],["efgh"]]'],
  });

  defineScenario({
    name: "ArrowRight at paragraph end / ArrowLeft at paragraph start cross blocks",
    doc: TWO,
    start: caret("0/0", 2),
    steps: [R, L, L],
    dom: ["0/0:t2", "1/0:t0", "0/0:t2", "0/0:t1", TWO_DOC],
    canvas: ["0/0:t2", "1/0:t0", "0/0:t2", "0/0:t1", TWO_DOC],
  });

  defineScenario({
    name: "Shift+ArrowRight extends across the paragraph boundary",
    doc: TWO,
    start: caret("0/0", 1),
    steps: [SHIFT_R, SHIFT_R, SHIFT_R],
    dom: [
      "0/0:t1",
      "0/0:t1->0/0:t2",
      "0/0:t1->1/0:t0",
      "0/0:t1->1/0:t1",
      TWO_DOC,
    ],
    canvas: [
      "0/0:t1",
      "0/0:t1->0/0:t2",
      "0/0:t1->1/0:t0",
      "0/0:t1->1/0:t1",
      TWO_DOC,
    ],
  });

  defineScenario({
    name: "Backspace at paragraph start merges into the previous paragraph",
    doc: TWO,
    start: caret("1/0", 0),
    steps: ["{Backspace}"],
    dom: ["1/0:t0", "0/0:t2", 'doc=[["abcd"]]'],
    canvas: ["1/0:t0", "0/0:t2", 'doc=[["abcd"]]'],
  });

  defineScenario({
    name: "Delete at paragraph end merges the next paragraph",
    doc: TWO,
    start: caret("0/0", 2),
    steps: ["{Delete}"],
    dom: ["0/0:t2", "0/0:t2", 'doc=[["abcd"]]'],
    canvas: ["0/0:t2", "0/0:t2", 'doc=[["abcd"]]'],
  });
});

// ---------------------------------------------------------------------------
// Inline owners
// ---------------------------------------------------------------------------

/** `A` + field(`<<` content `xy` `>>`) + `B`. */
const FIELD: CaretParityDocument = [["A", { field: "xy" }, "B"]];
const FIELD_DOC = 'doc=[["A",{"field":["xy"]},"B"]]';
/** Same with object-first (`ownerSelection: "whole"`) navigation. */
const WHOLE: CaretParityDocument = [["A", { field: "xy", mode: "whole" }, "B"]];
const WHOLE_DOC = FIELD_DOC;
/** `A` + atomic chip + `B`. */
const CHIP: CaretParityDocument = [["A", { chip: true }, "B"]];
const CHIP_DOC = 'doc=[["A",{"chip":true},"B"]]';
/** Multi-grapheme shell text: `<`, `e`+U+0301, emoji. */
const SHELL_GRAPHEMES = "<é\u{1F600}";
const GRAPHEME_FIELD: CaretParityDocument = [
  ["A", { field: "xy", before: SHELL_GRAPHEMES }, "B"],
];

describe("inline owner: keyboard traversal", () => {
  defineScenario({
    name: "field: ArrowRight from before the owner through to after it",
    doc: FIELD,
    start: caret("0/0", 1),
    steps: [R, R, R, R, R, R],
    dom: [
      "0/0:t1",
      "0/1/0:t0",
      "0/1/0:t1",
      "0/1/0:t2",
      "0:e2",
      "0/2:t1",
      "0/2:t1",
      FIELD_DOC,
    ],
    canvas: [
      "0/0:t1",
      "0/1/0:t0",
      "0/1/0:t1",
      "0/1/0:t2",
      "0:e2",
      "0/2:t1",
      "0/2:t1",
      FIELD_DOC,
    ],
  });

  defineScenario({
    name: "field: ArrowLeft from after the owner through to before it",
    doc: FIELD,
    start: caret("0/2", 0),
    steps: [L, L, L, L, L, L],
    dom: [
      "0/2:t0",
      "0/1/0:t2",
      "0/1/0:t1",
      "0/1/0:t0",
      "0:e1",
      "0/0:t0",
      "0/0:t0",
      FIELD_DOC,
    ],
    canvas: [
      "0/2:t0",
      "0/1/0:t2",
      "0/1/0:t1",
      "0/1/0:t0",
      "0:e1",
      "0/0:t0",
      "0/0:t0",
      FIELD_DOC,
    ],
  });

  defineScenario({
    name: "field: ArrowRight enters multi-grapheme shell text",
    doc: GRAPHEME_FIELD,
    start: caret("0/0", 1),
    steps: [R, R, R],
    dom: [
      "0/0:t1",
      "0/1/0:t0",
      "0/1/0:t1",
      "0/1/0:t2",
      'doc=[["A",{"field":["xy"]},"B"]]',
    ],
    canvas: [
      "0/0:t1",
      "0/1/0:t0",
      "0/1/0:t1",
      "0/1/0:t2",
      'doc=[["A",{"field":["xy"]},"B"]]',
    ],
  });

  defineScenario({
    name: "whole owner: ArrowRight from before the owner through to after it",
    doc: WHOLE,
    start: caret("0/0", 1),
    steps: [R, R, R, R, R],
    dom: [
      "0/0:t1",
      "0/1/0:t0",
      "0/1/0:t1",
      "0/1/0:t2",
      "0:e2",
      "0/2:t1",
      WHOLE_DOC,
    ],
    canvas: [
      "0/0:t1",
      "0/1/0:t0",
      "0/1/0:t1",
      "0/1/0:t2",
      "0:e2",
      "0/2:t1",
      WHOLE_DOC,
    ],
  });

  defineScenario({
    name: "whole owner: ArrowLeft from after the owner through to before it",
    doc: WHOLE,
    start: caret("0/2", 0),
    steps: [L, L, L, L, L],
    dom: [
      "0/2:t0",
      "0/1/0:t2",
      "0/1/0:t1",
      "0/1/0:t0",
      "0:e1",
      "0/0:t0",
      WHOLE_DOC,
    ],
    canvas: [
      "0/2:t0",
      "0/1/0:t2",
      "0/1/0:t1",
      "0/1/0:t0",
      "0:e1",
      "0/0:t0",
      WHOLE_DOC,
    ],
  });

  defineScenario({
    name: "chip: ArrowRight then ArrowLeft across an atomic owner",
    doc: CHIP,
    start: caret("0/0", 1),
    steps: [R, R, R, L, L, L],
    dom: [
      "0/0:t1",
      "node[0/1]",
      "0:e2",
      "0/2:t1",
      "0/2:t0",
      "node[0/1]",
      "0:e1",
      CHIP_DOC,
    ],
    canvas: [
      "0/0:t1",
      "node[0/1]",
      "0:e2",
      "0/2:t1",
      "0/2:t0",
      "node[0/1]",
      "0:e1",
      CHIP_DOC,
    ],
  });
});

describe("inline owner: whole-owner selection", () => {
  for (const [label, doc, docText] of [
    ["whole owner", WHOLE, WHOLE_DOC],
    ["chip", CHIP, CHIP_DOC],
  ] as const) {
    defineScenario({
      name: `${label}: ArrowRight collapses after the selected owner`,
      doc,
      start: nodeSelection("0/1"),
      steps: [R],
      dom: ["node[0/1]", "0:e2", docText],
      canvas: ["node[0/1]", "0:e2", docText],
    });
    defineScenario({
      name: `${label}: ArrowLeft collapses before the selected owner`,
      doc,
      start: nodeSelection("0/1"),
      steps: [L],
      dom: ["node[0/1]", "0:e1", docText],
      canvas: ["node[0/1]", "0:e1", docText],
    });
  }

  defineScenario({
    name: "whole owner: Backspace deletes the selected owner",
    doc: WHOLE,
    start: nodeSelection("0/1"),
    steps: ["{Backspace}"],
    dom: ["node[0/1]", "0/0:t1", 'doc=[["AB"]]'],
    canvas: ["node[0/1]", "0/0:t1", 'doc=[["AB"]]'],
  });

  defineScenario({
    name: "chip: Delete removes the selected owner",
    doc: CHIP,
    start: nodeSelection("0/1"),
    steps: ["{Delete}"],
    dom: ["node[0/1]", "0/0:t1", 'doc=[["AB"]]'],
    canvas: ["node[0/1]", "0/0:t1", 'doc=[["AB"]]'],
  });

  defineScenario({
    name: "chip: Backspace removes the selected owner",
    doc: CHIP,
    start: nodeSelection("0/1"),
    steps: ["{Backspace}"],
    dom: ["node[0/1]", "0/0:t1", 'doc=[["AB"]]'],
    canvas: ["node[0/1]", "0/0:t1", 'doc=[["AB"]]'],
  });
});

describe("inline owner: boundary deletion", () => {
  defineScenario({
    name: "field: Backspace at owner-after",
    doc: FIELD,
    start: caret("0/2", 0),
    steps: ["{Backspace}", "{Backspace}"],
    dom: ["0/2:t0", "0/1/0:t2", "0/1/0:t1", 'doc=[["A",{"field":["x"]},"B"]]'],
    canvas: [
      "0/2:t0",
      "0/1/0:t2",
      "0/1/0:t1",
      'doc=[["A",{"field":["x"]},"B"]]',
    ],
  });

  defineScenario({
    name: "field: Delete at owner-before",
    doc: FIELD,
    start: caret("0/0", 1),
    steps: ["{Delete}", "{Delete}"],
    dom: ["0/0:t1", "0/1/0:t0", "0/1/0:t0", 'doc=[["A",{"field":["y"]},"B"]]'],
    canvas: [
      "0/0:t1",
      "0/1/0:t0",
      "0/1/0:t0",
      'doc=[["A",{"field":["y"]},"B"]]',
    ],
  });

  defineScenario({
    name: "field: Backspace at content-first",
    doc: FIELD,
    start: caret("0/1/0", 0),
    steps: ["{Backspace}"],
    dom: ["0/1/0:t0", "0/1/0:t0", FIELD_DOC],
    canvas: ["0/1/0:t0", "0/1/0:t0", FIELD_DOC],
  });

  defineScenario({
    name: "field: Delete at content-last",
    doc: FIELD,
    start: caret("0/1/0", 2),
    steps: ["{Delete}"],
    // Content deletion never leaves the owner (R16), in every engine.
    dom: ["0/1/0:t2", "0/1/0:t2", FIELD_DOC],
    canvas: ["0/1/0:t2", "0/1/0:t2", FIELD_DOC],
  });

  defineScenario({
    name: "chip: Backspace after the owner",
    doc: CHIP,
    start: caret("0/2", 0),
    steps: ["{Backspace}"],
    dom: ["0/2:t0", "0/0:t1", 'doc=[["AB"]]'],
    canvas: ["0/2:t0", "0/0:t1", 'doc=[["AB"]]'],
  });

  defineScenario({
    name: "chip: Delete before the owner",
    doc: CHIP,
    start: caret("0/0", 1),
    steps: ["{Delete}"],
    dom: ["0/0:t1", "0/0:t1", 'doc=[["AB"]]'],
    canvas: ["0/0:t1", "0/0:t1", 'doc=[["AB"]]'],
  });
});

describe("inline owner: shell grapheme stops", () => {
  defineScenario({
    name: "click the trailing half of the last shell grapheme",
    doc: GRAPHEME_FIELD,
    start: caret("0/0", 0),
    steps: [
      {
        label: "click after the emoji",
        at: (harness: CaretParityHarness) =>
          center(harness.shellGlyphRect("0/1", "before", 2), 0.8),
      },
    ],
    dom: ["0/0:t0", "0/1/0:t0", 'doc=[["A",{"field":["xy"]},"B"]]'],
    canvas: ["0/0:t0", "0/1/0:t0", 'doc=[["A",{"field":["xy"]},"B"]]'],
  });

  /** Click the right part of shell grapheme `index`: resolves to its end edge. */
  const clickAfterShellGrapheme = (index: number): PointerStep => ({
    label: `click after shell grapheme ${index}`,
    at: (harness) =>
      center(harness.shellGlyphRect("0/1", "before", index), 0.8),
  });

  defineScenario({
    name: "click inside shell text, then walk graphemes with arrows",
    doc: GRAPHEME_FIELD,
    start: caret("0/0", 0),
    steps: [clickAfterShellGrapheme(0), R, R, R, L, L, L],
    // One shell boundary is one stop in every browser, even where WebKit's
    // combining-mark ink box overlaps the next grapheme.
    dom: [
      "0/0:t0",
      "0:e1{before:1}",
      "0:e1{before:3}",
      "0/1/0:t0",
      "0/1/0:t1",
      "0/1/0:t0",
      "0:e1",
      "0/0:t0",
      'doc=[["A",{"field":["xy"]},"B"]]',
    ],
    canvas: [
      "0/0:t0",
      "0:e1{before:1}",
      "0:e1{before:3}",
      "0/1/0:t0",
      "0/1/0:t1",
      "0/1/0:t0",
      "0:e1",
      "0/0:t0",
      'doc=[["A",{"field":["xy"]},"B"]]',
    ],
  });

  defineScenario({
    name: "Escape releases a shell presentation stop, then ArrowRight enters content",
    doc: FIELD,
    start: caret("0/0", 0),
    steps: [clickAfterShellGrapheme(0), "{Escape}", R],
    // Escape releases the presentation stop in both engines (kernel
    // `classifyInlineCaretKey`: release-and-pass), then passes on to
    // KEY_ESCAPE_COMMAND: Lexical RichText blurs the editor exactly as in plain
    // text ("Escape then ArrowRight in plain text"), so ArrowRight is not
    // delivered; this is not a stale shell caret.
    dom: ["0/0:t0", "0:e1{before:1}", "0:e1", "0:e1", FIELD_DOC],
    canvas: ["0/0:t0", "0:e1{before:1}", "0:e1", "0:e1", FIELD_DOC],
  });

  defineScenario({
    name: "Shift+ArrowRight from a shell presentation stop",
    doc: GRAPHEME_FIELD,
    start: caret("0/0", 0),
    steps: [clickAfterShellGrapheme(1), SHIFT_R],
    dom: [
      "0/0:t0",
      "0:e1{before:3}",
      "0:e1{before:3}",
      'doc=[["A",{"field":["xy"]},"B"]]',
    ],
    canvas: [
      "0/0:t0",
      "0:e1{before:3}",
      "0:e1{before:3}",
      'doc=[["A",{"field":["xy"]},"B"]]',
    ],
  });

  // Presentation-stop key table (kernel classifyInlineCaretKey): only plain
  // horizontal arrows walk; other navigation and editing keys are consumed;
  // Tab and non-clipboard shortcuts release the caret to its owner boundary.
  defineScenario({
    name: "presentation stop: modified, vertical and editing keys are consumed",
    doc: GRAPHEME_FIELD,
    start: caret("0/0", 0),
    steps: [
      clickAfterShellGrapheme(0),
      "{Alt>}{ArrowRight}{/Alt}",
      "{ArrowUp}",
      "{Enter}",
      "q",
      "{Backspace}",
      R,
      "{Tab}",
    ],
    dom: [
      "0/0:t0",
      "0:e1{before:1}",
      "0:e1{before:1}",
      "0:e1{before:1}",
      "0:e1{before:1}",
      "0:e1{before:1}",
      "0:e1{before:1}",
      "0:e1{before:3}",
      "0:e1",
      'doc=[["A",{"field":["xy"]},"B"]]',
    ],
    canvas: [
      "0/0:t0",
      "0:e1{before:1}",
      "0:e1{before:1}",
      "0:e1{before:1}",
      "0:e1{before:1}",
      "0:e1{before:1}",
      "0:e1{before:1}",
      "0:e1{before:3}",
      "0:e1",
      'doc=[["A",{"field":["xy"]},"B"]]',
    ],
  });

  defineScenario({
    name: "presentation stop: the undo shortcut releases the caret and undoes",
    doc: GRAPHEME_FIELD,
    start: caret("0/2", 1),
    steps: [
      "q",
      clickAfterShellGrapheme(0),
      APPLE ? "{Meta>}z{/Meta}" : "{Control>}z{/Control}",
    ],
    dom: [
      "0/2:t1",
      "0/2:t2",
      "0:e1{before:1}",
      "0/2:t1",
      'doc=[["A",{"field":["xy"]},"B"]]',
    ],
    canvas: [
      "0/2:t1",
      "0/2:t2",
      "0:e1{before:1}",
      "0/2:t1",
      'doc=[["A",{"field":["xy"]},"B"]]',
    ],
  });
});

// ---------------------------------------------------------------------------
// Pointer
// ---------------------------------------------------------------------------

describe("pointer", () => {
  /** `A` chip `B` field(`<<xy>>`) `C`, then an empty paragraph. */
  const MIXED: CaretParityDocument = [
    ["A", { chip: true }, "B", { field: "xy" }, "C"],
    [],
  ];
  const MIXED_DOC = 'doc=[["A",{"chip":true},"B",{"field":["xy"]},"C"],[]]';
  const click = (
    label: string,
    at: (harness: CaretParityHarness) => { x: number; y: number },
  ): PointerStep => ({ label, at });

  for (const [name, step, expected] of [
    [
      "click the left half of an atomic owner",
      click("chip 25%", (h) => center(h.ownerRect("0/1"), 0.25)),
      "node[0/1]",
    ],
    [
      "click the right half of an atomic owner",
      click("chip 75%", (h) => center(h.ownerRect("0/1"), 0.75)),
      "node[0/1]",
    ],
    [
      "click the leading edge of a field owner's shell",
      click("field first glyph 25%", (h) =>
        center(h.shellGlyphRect("0/3", "before", 0), 0.25),
      ),
      "0:e3",
    ],
    [
      "click the trailing edge of a field owner's shell",
      click("field last glyph 75%", (h) =>
        center(h.shellGlyphRect("0/3", "after", 1), 0.75),
      ),
      "0:e4",
    ],
    [
      "click inside field content",
      click("content x 75%", (h) => center(h.textRect("0/3/0", 0, 1), 0.75)),
      "0/3/0:t1",
    ],
    [
      "click blank space after the line end",
      click("line end + 100px", (h) => {
        const rect = h.textRect("0/4", 0, 1);
        return { x: rect.right + 100, y: rect.top + rect.height / 2 };
      }),
      "0/4:t1",
    ],
    [
      "click an empty paragraph",
      click("empty paragraph", (h) => {
        const rect = h.paragraphRect(1);
        return { x: rect.left + 50, y: rect.top + rect.height / 2 };
      }),
      "1:e0",
    ],
  ] as const) {
    defineScenario({
      name,
      doc: MIXED,
      start: caret("0/0", 0),
      steps: [step],
      dom: ["0/0:t0", expected, MIXED_DOC],
      canvas: ["0/0:t0", expected, MIXED_DOC],
    });
  }
});

// ---------------------------------------------------------------------------
// Inline owner content modes and multi-owner selections
// ---------------------------------------------------------------------------

describe("inline owner: read-only content", () => {
  /** Read-only content owner with `pointerSelection: "content-nearest"`. */
  const READONLY: CaretParityDocument = [
    ["A", { field: "xy", mode: "readonly" }, "B"],
  ];
  const READONLY_DOC = 'doc=[["A",{"field":["xy"]},"B"]]';

  defineScenario({
    name: "readonly owner: click the leading shell edge selects content-first",
    doc: READONLY,
    start: caret("0/0", 0),
    steps: [
      {
        label: "field first glyph 25%",
        at: (h: CaretParityHarness) =>
          center(h.shellGlyphRect("0/1", "before", 0), 0.25),
      },
    ],
    dom: ["0/0:t0", "0/1/0:t0", READONLY_DOC],
    canvas: ["0/0:t0", "0/1/0:t0", READONLY_DOC],
  });

  defineScenario({
    name: "readonly owner: click the trailing shell edge selects content-last",
    doc: READONLY,
    start: caret("0/0", 0),
    steps: [
      {
        label: "field last glyph 75%",
        at: (h: CaretParityHarness) =>
          center(h.shellGlyphRect("0/1", "after", 1), 0.75),
      },
    ],
    dom: ["0/0:t0", "0/1/0:t2", READONLY_DOC],
    canvas: ["0/0:t0", "0/1/0:t2", READONLY_DOC],
  });
});

describe("inline owner: multi-owner node selection", () => {
  // Both Surfaces keep a NodeSelection of several whole owners inert to
  // typing (the DOM Surface guards any all-whole-owner NodeSelection, not
  // only a single selected owner).
  for (const [label, doc, docText] of [
    [
      "two selected chips",
      [["A", { chip: true }, "B", { chip: true }, "C"]],
      'doc=[["A",{"chip":true},"B",{"chip":true},"C"]]',
    ],
    [
      "two selected whole owners",
      [
        [
          "A",
          { field: "xy", mode: "whole" },
          "B",
          { field: "zw", mode: "whole" },
        ],
      ],
      'doc=[["A",{"field":["xy"]},"B",{"field":["zw"]}]]',
    ],
  ] as const) {
    const inert = ["node[0/1,0/3]", "node[0/1,0/3]", docText];
    defineScenario({
      name: `${label}: typing a character`,
      doc,
      start: nodeSelection("0/1", "0/3"),
      steps: ["x"],
      dom: inert,
      canvas: inert,
    });
  }
});
