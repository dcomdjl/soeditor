import type {
  CanvasKit,
  Paragraph,
  PathEffect,
  Shader,
  Surface,
} from "canvaskit-wasm";

import { GraphicsDisposedError } from "@soeditor/render-kernel";
import type {
  GraphicsAffineTransform,
  GraphicsBoxShadowSpec,
  GraphicsColor,
  GraphicsPaintSpec,
  GraphicsPathCommand,
  GraphicsRect,
  GraphicsStrokeSpec,
  RasterCanvas,
  RasterSurface,
} from "@soeditor/render-kernel";
import {
  assertColor,
  assertFinite,
  assertNonNegativeFinite,
  assertPositiveInteger,
} from "./validate.js";

interface EventTargetLike {
  addEventListener?(type: string, listener: (event: Event) => void): void;
  removeEventListener?(type: string, listener: (event: Event) => void): void;
  getContext?(contextId: string): unknown;
}

export class CanvasKitRasterSurface implements RasterSurface {
  #backend: "webgl" | "software" = "software";
  readonly #canvasKit: CanvasKit;
  readonly #canvas: RasterCanvas;
  #surface: Surface | null = null;
  #width: number;
  #height: number;
  #saveDepth = 0;
  #contextLost = false;
  #contextLostListener: ((event: Event) => void) | null = null;
  #disposed = false;

  constructor(
    canvasKit: CanvasKit,
    canvas: RasterCanvas,
    width: number,
    height: number,
  ) {
    this.#canvasKit = canvasKit;
    this.#canvas = canvas;
    assertPositiveInteger(width, "Raster surface width");
    assertPositiveInteger(height, "Raster surface height");
    this.#width = width;
    this.#height = height;
    this.#recreateSurface();
  }

  get backend(): "webgl" | "software" {
    return this.#backend;
  }

  get canvas(): RasterCanvas {
    return this.#canvas;
  }

  get width(): number {
    return this.#width;
  }

  get height(): number {
    return this.#height;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  /** @internal Ensures Paragraph and Surface belong to the same WASM module. */
  get canvasKit(): CanvasKit {
    return this.#canvasKit;
  }

  clear(color: GraphicsColor): void {
    this.#assertActive();
    assertColor(color);
    this.#surface!.getCanvas().clear(
      this.#canvasKit.Color4f(color.red, color.green, color.blue, color.alpha),
    );
  }

  save(): void {
    this.#assertActive();
    this.#surface!.getCanvas().save();
    this.#saveDepth += 1;
  }

  restore(): void {
    this.#assertActive();
    if (this.#saveDepth === 0) {
      throw new Error("Raster surface restore requires a matching save");
    }
    this.#surface!.getCanvas().restore();
    this.#saveDepth -= 1;
  }

  concat(transform: GraphicsAffineTransform): void {
    this.#assertActive();
    for (const [name, value] of Object.entries(transform)) {
      assertFinite(value, `Raster transform ${name}`);
    }
    this.#surface!.getCanvas().concat([
      transform.a,
      transform.c,
      transform.e,
      transform.b,
      transform.d,
      transform.f,
      0,
      0,
      1,
    ]);
  }

  clipRect(rect: GraphicsRect): void {
    this.#assertActive();
    assertFinite(rect.x, "Raster clip rect x");
    assertFinite(rect.y, "Raster clip rect y");
    assertNonNegativeFinite(rect.width, "Raster clip rect width");
    assertNonNegativeFinite(rect.height, "Raster clip rect height");
    this.#surface!.getCanvas().clipRect(
      this.#canvasKit.XYWHRect(rect.x, rect.y, rect.width, rect.height),
      this.#canvasKit.ClipOp.Intersect,
      false,
    );
  }

  clipRoundedRect(
    rect: GraphicsRect,
    radii: readonly [number, number, number, number],
  ): void {
    this.#assertActive();
    assertRect(rect, "clipRoundedRect");
    this.#surface!.getCanvas().clipRRect(
      toSkRRect(rect, radii),
      this.#canvasKit.ClipOp.Intersect,
      true,
    );
  }

  fillRect(rect: GraphicsRect, color: GraphicsColor): void {
    this.#assertActive();
    assertRect(rect, "fillRect");
    assertColor(color);
    const paint = this.#createPaint(color, false);
    try {
      this.#surface!.getCanvas().drawRect(
        this.#canvasKit.XYWHRect(rect.x, rect.y, rect.width, rect.height),
        paint,
      );
    } finally {
      paint.delete();
    }
  }

  strokeRect(
    rect: GraphicsRect,
    color: GraphicsColor,
    lineWidth: number,
  ): void {
    this.#assertActive();
    assertRect(rect, "strokeRect");
    assertColor(color);
    assertNonNegativeFinite(lineWidth, "strokeRect lineWidth");
    if (lineWidth === 0) return;
    const paint = this.#createPaint(color, true, lineWidth);
    try {
      this.#surface!.getCanvas().drawRect(
        this.#canvasKit.XYWHRect(rect.x, rect.y, rect.width, rect.height),
        paint,
      );
    } finally {
      paint.delete();
    }
  }

  drawLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: GraphicsColor,
    lineWidth: number,
  ): void {
    this.#assertActive();
    assertFinite(x1, "drawLine x1");
    assertFinite(y1, "drawLine y1");
    assertFinite(x2, "drawLine x2");
    assertFinite(y2, "drawLine y2");
    assertColor(color);
    assertNonNegativeFinite(lineWidth, "drawLine lineWidth");
    if (lineWidth === 0) return;
    const paint = this.#createPaint(color, true, lineWidth);
    try {
      this.#surface!.getCanvas().drawLine(x1, y1, x2, y2, paint);
    } finally {
      paint.delete();
    }
  }

  fillRoundedRect(
    rect: GraphicsRect,
    radii: readonly [number, number, number, number],
    color: GraphicsColor,
  ): void {
    this.#assertActive();
    assertRect(rect, "fillRoundedRect");
    assertColor(color);
    const paint = this.#createPaint(color, false);
    try {
      this.#surface!.getCanvas().drawRRect(toSkRRect(rect, radii), paint);
    } finally {
      paint.delete();
    }
  }

  strokeRoundedRect(
    rect: GraphicsRect,
    radii: readonly [number, number, number, number],
    color: GraphicsColor,
    lineWidth: number,
  ): void {
    this.#assertActive();
    assertRect(rect, "strokeRoundedRect");
    assertColor(color);
    assertNonNegativeFinite(lineWidth, "strokeRoundedRect lineWidth");
    if (lineWidth === 0) return;
    const paint = this.#createPaint(color, true, lineWidth);
    try {
      this.#surface!.getCanvas().drawRRect(toSkRRect(rect, radii), paint);
    } finally {
      paint.delete();
    }
  }

  drawPath(
    commands: readonly GraphicsPathCommand[],
    fill?: GraphicsPaintSpec,
    stroke?: GraphicsStrokeSpec,
  ): void {
    this.#assertActive();
    if (commands.length === 0 || (fill === undefined && stroke === undefined)) {
      return;
    }
    const builder = new this.#canvasKit.PathBuilder();
    let path: ReturnType<typeof builder.detachAndDelete> | null = null;
    try {
      for (const cmd of commands) {
        switch (cmd.kind) {
          case "move-to":
            assertFinite(cmd.x, "moveTo x");
            assertFinite(cmd.y, "moveTo y");
            builder.moveTo(cmd.x, cmd.y);
            break;
          case "line-to":
            assertFinite(cmd.x, "lineTo x");
            assertFinite(cmd.y, "lineTo y");
            builder.lineTo(cmd.x, cmd.y);
            break;
          case "quad-to":
            assertFinite(cmd.cx, "quadTo cx");
            assertFinite(cmd.cy, "quadTo cy");
            assertFinite(cmd.x, "quadTo x");
            assertFinite(cmd.y, "quadTo y");
            builder.quadTo(cmd.cx, cmd.cy, cmd.x, cmd.y);
            break;
          case "cubic-to":
            assertFinite(cmd.c1x, "cubicTo c1x");
            assertFinite(cmd.c1y, "cubicTo c1y");
            assertFinite(cmd.c2x, "cubicTo c2x");
            assertFinite(cmd.c2y, "cubicTo c2y");
            assertFinite(cmd.x, "cubicTo x");
            assertFinite(cmd.y, "cubicTo y");
            builder.cubicTo(cmd.c1x, cmd.c1y, cmd.c2x, cmd.c2y, cmd.x, cmd.y);
            break;
          case "oval":
            assertRect(cmd.rect, "oval");
            builder.addOval(
              this.#canvasKit.XYWHRect(
                cmd.rect.x,
                cmd.rect.y,
                cmd.rect.width,
                cmd.rect.height,
              ),
            );
            break;
          case "close":
            builder.close();
            break;
        }
      }
      path = builder.detachAndDelete();
      const canvas = this.#surface!.getCanvas();
      if (fill !== undefined) {
        const configured = this.#createRichPaint(fill);
        try {
          canvas.drawPath(path, configured.paint);
        } finally {
          configured.dispose();
        }
      }
      if (stroke !== undefined && stroke.width > 0) {
        const configured = this.#createRichPaint(stroke.paint, stroke);
        try {
          canvas.drawPath(path, configured.paint);
        } finally {
          configured.dispose();
        }
      }
    } finally {
      if (path !== null) {
        path.delete();
      } else {
        builder.delete();
      }
    }
  }

  drawBoxShadow(shadow: GraphicsBoxShadowSpec): void {
    this.#assertActive();
    const { clipOut, caster } = shadow;
    assertRect(clipOut.rect, "drawBoxShadow clip");
    assertRect(caster.rect, "drawBoxShadow caster");
    assertColor(shadow.color);
    assertFinite(shadow.offsetX, "shadow offsetX");
    assertFinite(shadow.offsetY, "shadow offsetY");
    assertNonNegativeFinite(shadow.blurRadius, "shadow blurRadius");
    if (
      caster.rect.width === 0 ||
      caster.rect.height === 0 ||
      shadow.color.alpha === 0
    ) {
      return;
    }
    const canvas = this.#surface!.getCanvas();
    const paint = this.#createPaint(shadow.color, false);
    const maskFilter =
      shadow.blurRadius > 0
        ? this.#canvasKit.MaskFilter.MakeBlur(
            this.#canvasKit.BlurStyle.Normal,
            shadow.blurRadius / 2,
            true,
          )
        : null;
    if (maskFilter !== null) {
      paint.setMaskFilter(maskFilter);
    }
    canvas.save();
    try {
      canvas.clipRRect(
        toSkRRect(clipOut.rect, clipOut.radii),
        this.#canvasKit.ClipOp.Difference,
        true,
      );
      canvas.drawRRect(
        toSkRRect(
          {
            x: caster.rect.x + shadow.offsetX,
            y: caster.rect.y + shadow.offsetY,
            width: caster.rect.width,
            height: caster.rect.height,
          },
          caster.radii,
        ),
        paint,
      );
    } finally {
      canvas.restore();
      maskFilter?.delete();
      paint.delete();
    }
  }

  drawImageSource(
    source: unknown,
    srcRect: GraphicsRect,
    dstRect: GraphicsRect,
  ): boolean {
    this.#assertActive();
    assertRect(srcRect, "drawImageSource src");
    assertRect(dstRect, "drawImageSource dst");
    if (
      srcRect.width === 0 ||
      srcRect.height === 0 ||
      dstRect.width === 0 ||
      dstRect.height === 0 ||
      source == null ||
      typeof this.#canvasKit.MakeImageFromCanvasImageSource !== "function"
    ) {
      return false;
    }
    let skImage: ReturnType<
      CanvasKit["MakeImageFromCanvasImageSource"]
    > | null = null;
    try {
      skImage = this.#canvasKit.MakeImageFromCanvasImageSource(
        source as CanvasImageSource,
      );
    } catch {
      return false;
    }
    if (skImage === null) {
      return false;
    }
    const paint = new this.#canvasKit.Paint();
    paint.setAntiAlias(true);
    try {
      this.#surface!.getCanvas().drawImageRectOptions(
        skImage,
        this.#canvasKit.XYWHRect(
          srcRect.x,
          srcRect.y,
          srcRect.width,
          srcRect.height,
        ),
        this.#canvasKit.XYWHRect(
          dstRect.x,
          dstRect.y,
          dstRect.width,
          dstRect.height,
        ),
        this.#canvasKit.FilterMode.Linear,
        this.#canvasKit.MipmapMode.None,
        paint,
      );
      return true;
    } catch {
      return false;
    } finally {
      paint.delete();
      skImage.delete();
    }
  }

  #createRichPaint(
    paintSpec: GraphicsPaintSpec,
    strokeSpec?: GraphicsStrokeSpec,
  ): {
    readonly paint: InstanceType<CanvasKit["Paint"]>;
    dispose(): void;
  } {
    const paint = new this.#canvasKit.Paint();
    paint.setAntiAlias(true);
    let shader: Shader | null = null;
    let pathEffect: PathEffect | null = null;
    try {
      if (paintSpec.kind === "solid") {
        assertColor(paintSpec.color);
        paint.setColor(
          this.#canvasKit.Color4f(
            paintSpec.color.red,
            paintSpec.color.green,
            paintSpec.color.blue,
            paintSpec.color.alpha,
          ),
        );
      } else {
        const g = paintSpec.gradient;
        for (const stop of g.stops) {
          assertColor(stop.color);
        }
        if (g.stops.length === 1 || (g.x1 === g.x2 && g.y1 === g.y2)) {
          const fallback = g.stops[0]?.color ?? {
            red: 0,
            green: 0,
            blue: 0,
            alpha: 0,
          };
          paint.setColor(
            this.#canvasKit.Color4f(
              fallback.red,
              fallback.green,
              fallback.blue,
              fallback.alpha,
            ),
          );
        } else if (g.stops.length >= 2) {
          shader = this.#canvasKit.Shader.MakeLinearGradient(
            [g.x1, g.y1],
            [g.x2, g.y2],
            g.stops.map((s) =>
              this.#canvasKit.Color4f(
                s.color.red,
                s.color.green,
                s.color.blue,
                s.color.alpha,
              ),
            ),
            g.stops.map((s) => s.offset),
            this.#canvasKit.TileMode.Clamp,
          );
          paint.setShader(shader);
        }
      }
      if (strokeSpec !== undefined) {
        assertNonNegativeFinite(strokeSpec.width, "stroke width");
        paint.setStyle(this.#canvasKit.PaintStyle.Stroke);
        paint.setStrokeWidth(strokeSpec.width);
        if (strokeSpec.lineCap === "round") {
          paint.setStrokeCap(this.#canvasKit.StrokeCap.Round);
        } else if (strokeSpec.lineCap === "square") {
          paint.setStrokeCap(this.#canvasKit.StrokeCap.Square);
        } else if (strokeSpec.lineCap === "butt") {
          paint.setStrokeCap(this.#canvasKit.StrokeCap.Butt);
        }
        if (strokeSpec.lineJoin === "round") {
          paint.setStrokeJoin(this.#canvasKit.StrokeJoin.Round);
        } else if (strokeSpec.lineJoin === "bevel") {
          paint.setStrokeJoin(this.#canvasKit.StrokeJoin.Bevel);
        } else if (strokeSpec.lineJoin === "miter") {
          paint.setStrokeJoin(this.#canvasKit.StrokeJoin.Miter);
        }
        if (
          strokeSpec.dash !== undefined &&
          strokeSpec.dash.length >= 2 &&
          strokeSpec.dash.length % 2 === 0 &&
          strokeSpec.dash.reduce((sum, v) => sum + v, 0) > 0
        ) {
          pathEffect = this.#canvasKit.PathEffect.MakeDash(
            [...strokeSpec.dash],
            0,
          );
          paint.setPathEffect(pathEffect);
        }
      } else {
        paint.setStyle(this.#canvasKit.PaintStyle.Fill);
      }
      return {
        paint,
        dispose() {
          pathEffect?.delete();
          shader?.delete();
          paint.delete();
        },
      };
    } catch (error) {
      pathEffect?.delete();
      shader?.delete();
      paint.delete();
      throw error;
    }
  }

  #createPaint(color: GraphicsColor, stroke: boolean, lineWidth = 1) {
    const paint = new this.#canvasKit.Paint();
    paint.setAntiAlias(true);
    paint.setColor(
      this.#canvasKit.Color4f(color.red, color.green, color.blue, color.alpha),
    );
    paint.setStyle(
      stroke
        ? this.#canvasKit.PaintStyle.Stroke
        : this.#canvasKit.PaintStyle.Fill,
    );
    if (stroke) {
      paint.setStrokeWidth(lineWidth);
    }
    return paint;
  }

  resize(width: number, height: number): void {
    this.#assertActive();
    assertPositiveInteger(width, "Raster surface width");
    assertPositiveInteger(height, "Raster surface height");
    if (
      width === this.#width &&
      height === this.#height &&
      !this.#contextLost
    ) {
      return;
    }
    const previousSurface = this.#surface;
    this.#surface = null;
    this.#saveDepth = 0;
    try {
      previousSurface?.dispose();
      this.#width = width;
      this.#height = height;
      this.#recreateSurface();
    } catch (error) {
      // Retiring the previous surface has no safe rollback target, so the
      // wrapper becomes terminal instead of retaining a deleted native handle.
      this.#detachContextLostListener();
      this.#disposed = true;
      throw error;
    }
  }

  /** @internal ParagraphArtifact is the only intended caller. */
  drawParagraph(paragraph: Paragraph, x: number, y: number): void {
    this.#assertActive();
    this.#surface!.getCanvas().drawParagraph(paragraph, x, y);
  }

  flush(): void {
    this.#assertActive();
    this.#surface!.flush();
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#saveDepth = 0;
    this.#detachContextLostListener();
    const surface = this.#surface;
    this.#surface = null;
    // CanvasKit CPU surfaces own an extra malloc'd pixel buffer; dispose()
    // frees it before deleting the Embind surface and is safe for WebGL too.
    surface?.dispose();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  #recreateSurface(): void {
    this.#canvas.width = this.#width;
    this.#canvas.height = this.#height;
    this.#detachContextLostListener();
    this.#contextLost = false;

    const webglSurface = this.#tryCreateWebGLSurface();
    if (webglSurface !== null) {
      this.#backend = "webgl";
      this.#surface = webglSurface;
      this.#attachContextLostListener();
      return;
    }

    const surface = this.#canvasKit.MakeSWCanvasSurface(
      this.#canvas as HTMLCanvasElement | OffscreenCanvas,
    );
    if (surface === null) {
      throw new Error(
        `CanvasKit failed to create a ${this.#width}x${this.#height} software surface`,
      );
    }
    this.#backend = "software";
    this.#surface = surface;
  }

  #tryCreateWebGLSurface(): Surface | null {
    const candidate = this.#canvas as unknown as EventTargetLike;
    const globals = globalThis as {
      readonly WebGLRenderingContext?: unknown;
      readonly WebGL2RenderingContext?: unknown;
    };
    const hasWebGLRuntime =
      typeof globals.WebGLRenderingContext === "function" ||
      typeof globals.WebGL2RenderingContext === "function";
    if (
      !hasWebGLRuntime ||
      typeof this.#canvasKit.MakeWebGLCanvasSurface !== "function" ||
      typeof candidate.getContext !== "function"
    ) {
      return null;
    }
    try {
      return this.#canvasKit.MakeWebGLCanvasSurface(
        this.#canvas as HTMLCanvasElement,
      );
    } catch {
      return null;
    }
  }

  #attachContextLostListener(): void {
    const target = this.#canvas as unknown as EventTargetLike;
    if (typeof target.addEventListener !== "function") {
      return;
    }
    const listener = (event: Event): void => {
      if (typeof event.preventDefault === "function") {
        event.preventDefault();
      }
      this.#contextLost = true;
    };
    target.addEventListener("webglcontextlost", listener);
    this.#contextLostListener = listener;
  }

  #detachContextLostListener(): void {
    if (this.#contextLostListener === null) {
      return;
    }
    const target = this.#canvas as unknown as EventTargetLike;
    if (typeof target.removeEventListener === "function") {
      target.removeEventListener("webglcontextlost", this.#contextLostListener);
    }
    this.#contextLostListener = null;
  }

  #assertActive(): void {
    if (this.#disposed) {
      throw new GraphicsDisposedError("CanvasKitRasterSurface");
    }
    if (this.#contextLost) {
      const previousSurface = this.#surface;
      this.#surface = null;
      this.#saveDepth = 0;
      previousSurface?.dispose();
      this.#recreateSurface();
    }
    if (this.#surface === null) {
      throw new GraphicsDisposedError("CanvasKitRasterSurface");
    }
  }
}

function assertRect(rect: GraphicsRect, label: string): void {
  assertFinite(rect.x, `${label} x`);
  assertFinite(rect.y, `${label} y`);
  assertNonNegativeFinite(rect.width, `${label} width`);
  assertNonNegativeFinite(rect.height, `${label} height`);
}

function toSkRRect(
  rect: GraphicsRect,
  radii: readonly [number, number, number, number],
): Float32Array {
  const [tl, tr, br, bl] = radii;
  assertNonNegativeFinite(tl, "RRect topLeft");
  assertNonNegativeFinite(tr, "RRect topRight");
  assertNonNegativeFinite(br, "RRect bottomRight");
  assertNonNegativeFinite(bl, "RRect bottomLeft");
  return new Float32Array([
    rect.x,
    rect.y,
    rect.x + rect.width,
    rect.y + rect.height,
    tl,
    tl,
    tr,
    tr,
    br,
    br,
    bl,
    bl,
  ]);
}
