// @vitest-environment happy-dom

import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { attachDomSurface } from "@soeditor/surface-dom";
import { createTestEditor } from "@soeditor/testing";

import { getSearchOutput, SearchExtension } from "../extension.js";

describe("@soeditor/search DOM presentation", () => {
  const roots: HTMLElement[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      root.remove();
    }
  });

  it("publishes all/current matches through Custom Highlight and cleans them with the Surface", async () => {
    const registry = new Map<string, object>();
    const previousCss = window.CSS;
    const previousHighlight = (
      window as unknown as Window & { Highlight?: typeof FixtureHighlight }
    ).Highlight;
    Object.defineProperty(window, "CSS", {
      configurable: true,
      value: Object.freeze({ highlights: registry }),
    });
    Object.defineProperty(window, "Highlight", {
      configurable: true,
      value: FixtureHighlight,
    });

    const editor = createTestEditor(SearchExtension);
    const root = document.createElement("div");
    roots.push(root);
    document.body.append(root);
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("find and find")),
          );
      },
      { discrete: true },
    );
    const surface = attachDomSurface(editor, { mode: "dom", root });
    try {
      await surface.ready;
      getSearchOutput(editor).setQuery("find");
      await animationFrame();
      const snapshot = getSearchOutput(editor).getSnapshot();
      expect(snapshot.matches).toHaveLength(2);
      expect(root.textContent).toBe("find and find");
      const textElement = editor.getElementByKey(
        snapshot.matches[0]!.anchor.key,
      );
      expect(textElement).not.toBeNull();
      expect({
        elementNodeType: textElement?.nodeType,
        childNodes: textElement?.childNodes.length,
        highlight: typeof (window as unknown as { Highlight?: unknown })
          .Highlight,
        registry:
          (
            window.CSS as typeof CSS & {
              highlights?: Map<string, object>;
            }
          ).highlights === registry,
      }).toEqual({
        elementNodeType: 1,
        childNodes: 1,
        highlight: "function",
        registry: true,
      });
      expect(
        document.querySelector("[data-soeditor-search-overlay]"),
      ).toBeNull();
      expect(
        document.querySelector("[data-soeditor-search-highlight-style]"),
      ).not.toBeNull();
      expect(registry.size).toBe(2);
      expect([...registry.keys()].some((key) => key.endsWith("-matches"))).toBe(
        true,
      );
      expect([...registry.keys()].some((key) => key.endsWith("-active"))).toBe(
        true,
      );

      const ranges = vi.spyOn(document, "createRange");
      const registrations = vi.spyOn(registry, "set");
      try {
        getSearchOutput(editor).next({ select: false });
        await animationFrame();
        expect(ranges).not.toHaveBeenCalled();
        registrations.mockClear();
        window.dispatchEvent(new Event("resize"));
        document.dispatchEvent(new Event("scroll"));
        await animationFrame();
        expect(registrations).not.toHaveBeenCalled();
      } finally {
        ranges.mockRestore();
        registrations.mockRestore();
      }

      surface.dispose();
      expect(registry.size).toBe(0);
    } finally {
      surface.dispose();
      editor.dispose();
      Object.defineProperty(window, "CSS", {
        configurable: true,
        value: previousCss,
      });
      Object.defineProperty(window, "Highlight", {
        configurable: true,
        value: previousHighlight,
      });
    }
  });

  it("clips the fallback rectangle layer to root and composed overflow ancestors", async () => {
    const previousObserver = window.ResizeObserver;
    const observers: FixtureResizeObserver[] = [];
    const observed: Element[] = [];
    class FixtureResizeObserver implements ResizeObserver {
      readonly targets = new Set<Element>();
      constructor(readonly callback: ResizeObserverCallback) {
        observers.push(this);
      }
      observe(target: Element) {
        observed.push(target);
        this.targets.add(target);
      }
      unobserve() {}
      disconnect = vi.fn();
    }
    Object.defineProperty(window, "ResizeObserver", {
      configurable: true,
      value: FixtureResizeObserver,
    });
    const previousCss = window.CSS;
    const previousHighlight = (
      window as unknown as Window & { Highlight?: typeof FixtureHighlight }
    ).Highlight;
    Object.defineProperty(window, "CSS", {
      configurable: true,
      value: Object.freeze({}),
    });
    Object.defineProperty(window, "Highlight", {
      configurable: true,
      value: undefined,
    });

    const editor = createTestEditor(SearchExtension);
    const clipper = document.createElement("div");
    clipper.style.overflowX = "hidden";
    clipper.style.overflowY = "hidden";
    const root = document.createElement("div");
    clipper.append(root);
    roots.push(clipper);
    document.body.append(clipper);
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 200, 100),
    );
    vi.spyOn(clipper, "getBoundingClientRect").mockReturnValue(
      new DOMRect(20, 10, 80, 40),
    );
    const rangeRects = vi
      .spyOn(Range.prototype, "getClientRects")
      .mockReturnValue([new DOMRect(0, 0, 150, 60)] as unknown as DOMRectList);
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("find")));
      },
      { discrete: true },
    );
    const surface = attachDomSurface(editor, { mode: "dom", root });
    try {
      await surface.ready;
      getSearchOutput(editor).setQuery("find");
      await animationFrame();

      const layer = document.querySelector<HTMLElement>(
        "[data-soeditor-search-overlay]",
      );
      const marker = layer?.querySelector<HTMLElement>(
        "[data-soeditor-search-match]",
      );
      expect(layer).not.toBeNull();
      expect(
        document.querySelector("[data-soeditor-search-highlight-style]"),
      ).toBeNull();
      expect(marker?.style.left).toBe("20px");
      expect(marker?.style.top).toBe("10px");
      expect(marker?.style.width).toBe("80px");
      expect(marker?.style.height).toBe("40px");

      expect(observed).toContain(clipper);
      vi.mocked(clipper.getBoundingClientRect).mockReturnValue(
        new DOMRect(20, 10, 50, 30),
      );
      const searchObserver = observers.find((observer) =>
        observer.targets.has(clipper),
      )!;
      searchObserver.callback([], searchObserver);
      await animationFrame();
      const resized = layer?.querySelector<HTMLElement>(
        "[data-soeditor-search-match]",
      );
      expect(resized?.style.width).toBe("50px");
      expect(resized?.style.height).toBe("30px");

      surface.dispose();
      expect(layer?.isConnected).toBe(false);
      expect(searchObserver.disconnect).toHaveBeenCalledTimes(1);
    } finally {
      rangeRects.mockRestore();
      surface.dispose();
      editor.dispose();
      Object.defineProperty(window, "ResizeObserver", {
        configurable: true,
        value: previousObserver,
      });
      Object.defineProperty(window, "CSS", {
        configurable: true,
        value: previousCss,
      });
      Object.defineProperty(window, "Highlight", {
        configurable: true,
        value: previousHighlight,
      });
    }
  });
});

class FixtureHighlight {
  readonly ranges: readonly Range[];

  constructor(...ranges: Range[]) {
    this.ranges = Object.freeze(ranges);
  }
}

async function animationFrame(): Promise<void> {
  await new Promise<void>((resolve) =>
    window.requestAnimationFrame(() => resolve()),
  );
}
