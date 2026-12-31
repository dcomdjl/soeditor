/** A connected, sized container for attaching a Canvas Surface under jsdom. */
export function connectedContainer(width = 320, height = 240): HTMLDivElement {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: width });
  Object.defineProperty(container, "clientHeight", { value: height });
  document.body.appendChild(container);
  return container;
}

/**
 * Replace `getContext("2d")` with a minimal no-op 2D context; other context
 * ids return null. `overrides` add or replace context members. Returns the
 * restore callback.
 */
export function stubCanvas2d(
  overrides: object = {},
  canvasPrototype: HTMLCanvasElement = HTMLCanvasElement.prototype,
): () => void {
  const original = canvasPrototype.getContext;
  canvasPrototype.getContext = function getContext(id: string) {
    if (id !== "2d") return null;
    return Object.assign(
      {
        font: "",
        fillStyle: "",
        textBaseline: "top",
        setTransform() {},
        clearRect() {},
        fillRect() {},
        drawImage() {},
      },
      overrides,
    ) as unknown as CanvasRenderingContext2D;
  } as typeof HTMLCanvasElement.prototype.getContext;
  return () => {
    canvasPrototype.getContext = original;
  };
}
