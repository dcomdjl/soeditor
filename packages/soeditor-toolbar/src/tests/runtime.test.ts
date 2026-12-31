// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  focusToolbarControl,
  mountToolbar,
  runToolbarAction,
} from "../ui/dom/runtime.js";

const position = vi.hoisted(() => vi.fn());
vi.mock("@floating-ui/dom", () => ({
  computePosition: position,
  arrow: vi.fn(),
  flip: vi.fn(),
  hide: vi.fn(),
  offset: vi.fn(),
  shift: vi.fn(),
}));
const frames = new Map<number, FrameRequestCallback>();
const cleanups: Array<() => void> = [];
let nextId = 0;
beforeEach(() => {
  position.mockReset().mockResolvedValue({
    x: 20,
    y: 30,
    placement: "top",
    middlewareData: { arrow: { x: 12 } },
  });
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    const id = ++nextId;
    frames.set(id, callback);
    return id;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    frames.delete(id);
  });
});
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  frames.clear();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
async function step() {
  const pending = [...frames.values()];
  frames.clear();
  for (const callback of pending) callback(0);
  await Promise.resolve();
}
function fixture() {
  const container = document.createElement("div");
  const element = document.createElement("div");
  const arrowElement = document.createElement("span");
  const first = document.createElement("button");
  const second = document.createElement("button");
  const outside = document.createElement("button");
  for (const button of [first, second])
    button.getClientRects = () =>
      [new DOMRect(0, 0, 32, 32)] as unknown as DOMRectList;
  element.append(arrowElement, first, second);
  document.body.append(container, element, outside);
  let available = true;
  const getAnchorRect = vi.fn(() =>
    available ? { x: 10, y: 60, width: 100, height: 20 } : null,
  );
  const onClose = vi.fn();
  const options = { element, container, arrowElement, getAnchorRect, onClose };
  const mount = () => mountToolbar(options);
  const release = mount();
  cleanups.push(release);
  return {
    element,
    container,
    first,
    second,
    outside,
    arrowElement,
    getAnchorRect,
    onClose,
    mount,
    release,
    hide() {
      available = false;
    },
    show() {
      available = true;
    },
  };
}

describe("shared toolbar DOM lease", () => {
  it("uses the caller's preferred side for collision-aware placement", () => {
    const f = fixture();
    f.release();
    const release = mountToolbar({
      element: f.element,
      container: f.container,
      arrowElement: f.arrowElement,
      getAnchorRect: f.getAnchorRect,
      onClose: f.onClose,
      preferredSide: "bottom",
    });
    cleanups.push(release);
    expect(position.mock.lastCall?.[2]).toMatchObject({
      placement: "bottom",
    });
  });

  it("aligns a stable toolbar to the end of its anchor", () => {
    const f = fixture();
    f.release();
    const release = mountToolbar({
      element: f.element,
      container: f.container,
      arrowElement: f.arrowElement,
      getAnchorRect: f.getAnchorRect,
      onClose: f.onClose,
      preferredSide: "top",
      preferredAlignment: "end",
    });
    cleanups.push(release);
    expect(position.mock.lastCall?.[2]).toMatchObject({
      placement: "top-end",
    });
  });

  it("can keep the requested side when the anchor approaches the viewport edge", () => {
    const f = fixture();
    f.release();
    const release = mountToolbar({
      element: f.element,
      container: f.container,
      arrowElement: f.arrowElement,
      getAnchorRect: f.getAnchorRect,
      onClose: f.onClose,
      preferredSide: "top",
      allowFlip: false,
    });
    cleanups.push(release);
    expect(position.mock.lastCall?.[2]).toMatchObject({ placement: "top" });
    expect(position.mock.lastCall?.[2].middleware).toHaveLength(4);
  });

  it("samples one accepted rectangle per pass and rejects outdated asynchronous positions", async () => {
    let resolve!: (value: unknown) => void;
    position.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const f = fixture();
    expect(f.getAnchorRect).toHaveBeenCalledTimes(1);
    f.hide();
    await step();
    resolve({ x: 99, y: 99, placement: "top", middlewareData: {} });
    await Promise.resolve();
    expect(f.element.style.visibility).toBe("hidden");
    expect(f.element.style.left).not.toBe("99px");
    f.show();
    await step();
    expect(f.element.style.visibility).toBe("visible");
    expect(f.arrowElement.dataset.side).toBe("top");
  });

  it("owns native focus, roving keys and Escape without altering domain selection", async () => {
    const f = fixture();
    await Promise.resolve();
    f.container.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "F10",
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(f.first);
    f.first.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(f.second);
    expect(f.second.tabIndex).toBe(0);
    f.second.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(f.onClose).toHaveBeenCalledTimes(1);
  });

  it("reverses horizontal roving arrows when toolbar direction is rtl", async () => {
    const f = fixture();
    await Promise.resolve();
    f.element.dir = "rtl";
    f.first.focus();
    f.first.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowLeft",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(f.second);
    f.second.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(f.first);
  });

  it("retains UI focus across missing geometry but does not steal a newer outside focus", async () => {
    const f = fixture();
    await Promise.resolve();
    expect(() => focusToolbarControl(f.element, f.outside)).toThrow(
      /must belong/,
    );
    focusToolbarControl(f.element, f.second);
    await step();
    expect(document.activeElement).toBe(f.second);
    f.hide();
    await step();
    expect(f.element.style.visibility).toBe("hidden");
    f.outside.focus();
    f.show();
    await step();
    expect(document.activeElement).toBe(f.outside);
    focusToolbarControl(f.element, f.first);
    f.outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await step();
    expect(document.activeElement).toBe(f.outside);
  });

  it("does not steal focus from a newer control inside the same toolbar", async () => {
    const f = fixture();
    await Promise.resolve();
    focusToolbarControl(f.element, f.first);
    f.second.focus();
    await step();
    expect(document.activeElement).toBe(f.second);
  });

  it("cleans one lease, rejects duplicates and keeps an older cleanup from clearing a remount", () => {
    const f = fixture();
    expect(() => f.mount()).toThrow(/already mounted/);
    f.release();
    f.release();
    expect(frames.size).toBe(0);
    const next = f.mount();
    cleanups.push(next);
    f.release();
    expect(() => focusToolbarControl(f.element, f.first)).not.toThrow();
    next();
    expect(() => focusToolbarControl(f.element, f.first)).toThrow(
      /not mounted/,
    );
  });

  it("rolls back a failing geometry source and accepts a new mount afterwards", () => {
    const f = fixture();
    f.release();
    f.getAnchorRect.mockImplementationOnce(() => {
      throw new Error("invalid source");
    });
    expect(() => f.mount()).toThrow("invalid source");
    expect(frames.size).toBe(0);
    const next = f.mount();
    cleanups.push(next);
  });

  it("lets an action hand focus to a host dialog when requested", () => {
    const f = fixture();
    f.first.focus();
    expect(
      runToolbarAction(
        f.element,
        () => {
          f.outside.focus();
          return "applied";
        },
        { restoreFocus: false },
      ),
    ).toBe("applied");
    expect(document.activeElement).toBe(f.outside);
  });
});
