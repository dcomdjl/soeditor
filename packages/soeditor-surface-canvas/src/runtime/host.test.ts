import { afterEach, describe, expect, it } from "vitest";

import { createCanvasHost } from "./host.js";

describe("Canvas host scroll ownership", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("keeps exact-fit geometry and floating-point residue out of the scrollbar feedback loop", () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(_id: string) {
      return {} as CanvasRenderingContext2D;
    } as typeof HTMLCanvasElement.prototype.getContext;
    cleanups.push(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const shell = createCanvasHost(container, document);
    cleanups.push(() => shell.dispose());

    expect(shell.host.style.overflowX).toBe("hidden");
    expect(shell.host.style.overflowY).toBe("hidden");
    expect(shell.host.style.getPropertyValue("scrollbar-gutter")).toBe(
      "stable",
    );

    shell.setScrollableExtent(320.001, 240.001, 320, 240);
    expect(shell.host.style.overflowX).toBe("hidden");
    expect(shell.host.style.overflowY).toBe("hidden");

    shell.setScrollableExtent(321, 240, 320, 240);
    expect(shell.host.style.overflowX).toBe("auto");
    expect(shell.host.style.overflowY).toBe("hidden");

    shell.setScrollableExtent(320, 241, 320, 240);
    expect(shell.host.style.overflowX).toBe("hidden");
    expect(shell.host.style.overflowY).toBe("auto");
  });
});
