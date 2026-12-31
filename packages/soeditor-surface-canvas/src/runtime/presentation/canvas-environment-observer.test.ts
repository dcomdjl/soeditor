import { describe, expect, it, vi } from "vitest";

import { observeCanvasEnvironment } from "./canvas-environment-observer.js";

interface ResolutionQuery extends EventTarget {
  readonly media: string;
}

describe("Canvas environment observer", () => {
  it("re-arms DPR media queries, ignores CSS fonts, and cleans up", () => {
    let dpr = 1;
    const queries: ResolutionQuery[] = [];
    const ownerWindow = new EventTarget() as unknown as Window;
    Object.defineProperties(ownerWindow, {
      devicePixelRatio: { get: () => dpr },
      matchMedia: {
        value: (media: string) => {
          const query = new EventTarget() as ResolutionQuery;
          Object.defineProperty(query, "media", { value: media });
          queries.push(query);
          return query as unknown as MediaQueryList;
        },
      },
    });
    const fonts = new EventTarget();
    const addFontListener = vi.spyOn(fonts, "addEventListener");
    const onDevicePixelRatioChange = vi.fn();
    const dispose = observeCanvasEnvironment({
      ownerWindow,
      onDevicePixelRatioChange,
    });

    expect(queries.map((query) => query.media)).toEqual([
      "(resolution: 1dppx)",
    ]);
    dpr = 2;
    queries[0]!.dispatchEvent(new Event("change"));
    expect(onDevicePixelRatioChange).toHaveBeenCalledTimes(1);
    expect(queries.map((query) => query.media)).toEqual([
      "(resolution: 1dppx)",
      "(resolution: 2dppx)",
    ]);
    dpr = 3;
    queries[0]!.dispatchEvent(new Event("change"));
    expect(onDevicePixelRatioChange).toHaveBeenCalledTimes(1);
    queries[1]!.dispatchEvent(new Event("change"));
    expect(onDevicePixelRatioChange).toHaveBeenCalledTimes(2);
    expect(queries.at(-1)?.media).toBe("(resolution: 3dppx)");

    fonts.dispatchEvent(new Event("loading"));
    fonts.dispatchEvent(new Event("loadingdone"));
    fonts.dispatchEvent(new Event("loadingerror"));
    expect(addFontListener).not.toHaveBeenCalled();

    dispose();
    dispose();
    dpr = 4;
    ownerWindow.dispatchEvent(new Event("resize"));
    queries.at(-1)!.dispatchEvent(new Event("change"));
    fonts.dispatchEvent(new Event("loadingdone"));
    expect(onDevicePixelRatioChange).toHaveBeenCalledTimes(2);
  });

  it("is a no-op when optional browser observation APIs are unavailable", () => {
    const ownerWindow = new EventTarget() as unknown as Window;
    Object.defineProperty(ownerWindow, "devicePixelRatio", { value: 1 });
    const onDevicePixelRatioChange = vi.fn();
    const dispose = observeCanvasEnvironment({
      ownerWindow,
      onDevicePixelRatioChange,
    });

    ownerWindow.dispatchEvent(new Event("resize"));
    dispose();
    dispose();
    expect(onDevicePixelRatioChange).not.toHaveBeenCalled();
  });

  it("rolls back listeners when environment observation cannot initialize", () => {
    const removeQueryListener = vi.fn();
    const ownerWindow = new EventTarget() as unknown as Window;
    const removeWindowListener = vi.spyOn(ownerWindow, "removeEventListener");
    Object.defineProperties(ownerWindow, {
      devicePixelRatio: { value: 1 },
      matchMedia: {
        value: () =>
          ({
            addEventListener() {
              throw new Error("broken media query");
            },
            removeEventListener: removeQueryListener,
          }) as unknown as MediaQueryList,
      },
    });

    expect(() =>
      observeCanvasEnvironment({
        ownerWindow,
        onDevicePixelRatioChange: vi.fn(),
      }),
    ).toThrow("broken media query");
    expect(removeWindowListener).toHaveBeenCalledWith(
      "resize",
      expect.any(Function),
    );
    expect(removeQueryListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
  });
});
