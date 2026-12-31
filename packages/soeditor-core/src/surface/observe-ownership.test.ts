import { describe, expect, it, vi } from "vitest";

import { observeSurfaceOwnershipChain } from "./observe-ownership.js";

describe("observeSurfaceOwnershipChain", () => {
  it("observes the host ancestry across ShadowRoot boundaries and re-arms cleanly", () => {
    const outer = document.createElement("div");
    document.body.appendChild(outer);
    const shadow = outer.attachShadow({ mode: "open" });
    const wrapper = document.createElement("div");
    const host = document.createElement("div");
    wrapper.appendChild(host);
    shadow.appendChild(wrapper);

    const disconnect = vi.fn();
    const observed: Node[] = [];
    const observer = {
      disconnect,
      observe: vi.fn((node: Node) => {
        observed.push(node);
      }),
      takeRecords: () => [],
    } as unknown as MutationObserver;

    try {
      observeSurfaceOwnershipChain(observer, host);
      expect(disconnect).toHaveBeenCalledOnce();
      expect(observed).toContain(host);
      expect(observed).toContain(wrapper);
      expect(observed).toContain(shadow);
      expect(observed).toContain(outer);
      expect(observed).toContain(document.body);
      expect(observed).toContain(document);
    } finally {
      outer.remove();
    }
  });

  it("filters portal churn and rebinds once for a connected ancestor move", () => {
    const host = document.createElement("div");
    const wrapper = document.createElement("main");
    const next = document.createElement("aside");
    wrapper.append(host);
    document.body.append(wrapper, next);
    const observer = new MutationObserver(() => {});
    const disconnect = vi.spyOn(observer, "disconnect");
    try {
      const changed = observeSurfaceOwnershipChain(observer, host);
      const portal = document.createElement("span");
      document.body.append(portal);
      portal.remove();
      expect(changed(observer.takeRecords())).toBe(false);
      expect(disconnect).toHaveBeenCalledOnce();
      next.append(wrapper);
      expect(changed(observer.takeRecords())).toBe(true);
      expect(disconnect).toHaveBeenCalledTimes(2);
      next.remove();
      expect(changed(observer.takeRecords())).toBe(true);
    } finally {
      observer.disconnect();
      wrapper.remove();
      next.remove();
    }
  });
  it("does not throw when the host document has lost its defaultView (e.g. detached iframe)", () => {
    const detachedDoc = document.implementation.createHTMLDocument("detached");
    expect(detachedDoc.defaultView).toBeNull();
    const host = detachedDoc.createElement("div");
    detachedDoc.body.appendChild(host);

    const observed: Node[] = [];
    const observer = {
      disconnect: vi.fn(),
      observe: vi.fn((node: Node) => {
        observed.push(node);
      }),
      takeRecords: () => [],
    } as unknown as MutationObserver;

    expect(() => observeSurfaceOwnershipChain(observer, host)).not.toThrow();
    expect(observed).toContain(host);
    expect(observed).toContain(detachedDoc.body);
    expect(observed).toContain(detachedDoc);
  });
});
