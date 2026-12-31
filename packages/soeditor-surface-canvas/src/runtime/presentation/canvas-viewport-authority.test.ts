import { describe, expect, it } from "vitest";

import { createCanvasViewportAuthority } from "./canvas-viewport-authority.js";

function createFixture() {
  const container = document.createElement("div");
  const host = document.createElement("div");
  container.appendChild(host);
  let hostOffsetWidth = 300;
  let hostOffsetHeight = 200;
  let hostClientWidth = 280;
  let hostClientHeight = 180;
  Object.defineProperties(host, {
    offsetWidth: { configurable: true, get: () => hostOffsetWidth },
    offsetHeight: { configurable: true, get: () => hostOffsetHeight },
    clientWidth: { configurable: true, get: () => hostClientWidth },
    clientHeight: { configurable: true, get: () => hostClientHeight },
  });
  Object.defineProperties(container, {
    clientWidth: { configurable: true, get: () => 320 },
    clientHeight: { configurable: true, get: () => 220 },
  });
  const authority = createCanvasViewportAuthority({
    host,
    container,
    ownerWindow: window,
    initialZoom: 1,
    padding: 10,
    lineHeight: 24,
  });
  return {
    authority,
    setHostOffset(width: number, height: number) {
      hostOffsetWidth = width;
      hostOffsetHeight = height;
    },
    setHostClient(width: number, height: number) {
      hostClientWidth = width;
      hostClientHeight = height;
    },
  };
}

describe("Canvas viewport authority", () => {
  it("ignores scrollport-only client size changes", () => {
    const fixture = createFixture();

    expect(fixture.authority.viewportWidth()).toBe(300);
    expect(fixture.authority.viewportHeight()).toBe(200);
    expect(fixture.authority.getRevision()).toBe(0);

    fixture.setHostClient(250, 150);
    expect(fixture.authority.refreshMeasuredViewport()).toBe(false);
    expect(fixture.authority.getRevision()).toBe(0);

    fixture.setHostOffset(310, 205);
    expect(fixture.authority.refreshMeasuredViewport()).toBe(true);
    expect(fixture.authority.getRevision()).toBe(1);
  });

  it("captures plan backing geometry without giving it viewport authority", () => {
    const fixture = createFixture();
    const geometry = fixture.authority.captureGeometry({
      width: 500,
      height: 400,
      targets: [],
    });

    expect(geometry).toMatchObject({
      viewportWidth: 300,
      viewportHeight: 200,
      canvasWidth: 500,
      canvasHeight: 400,
      contentWidth: 280,
      zoom: 1,
      padding: 10,
      lineHeight: 24,
    });

    fixture.setHostClient(100, 100);
    expect(
      fixture.authority.isGeometryCurrent(
        fixture.authority.getRevision(),
        geometry,
        { width: 500, height: 400, targets: [] },
      ),
    ).toBe(true);
  });

  it("advances revision for zoom and explicit geometry invalidation", () => {
    const fixture = createFixture();
    const initial = fixture.authority.captureGeometry();
    const initialRevision = fixture.authority.getRevision();

    expect(fixture.authority.setZoom(1)).toBe(false);
    expect(fixture.authority.getRevision()).toBe(initialRevision);
    expect(fixture.authority.setZoom(2)).toBe(true);
    expect(fixture.authority.getZoom()).toBe(2);
    expect(fixture.authority.getRevision()).toBe(initialRevision + 1);
    expect(fixture.authority.isGeometryCurrent(initialRevision, initial)).toBe(
      false,
    );

    fixture.authority.invalidate();
    expect(fixture.authority.getRevision()).toBe(initialRevision + 2);
  });
});
