/**
 * The exact Canvas2D subset owned by Canvas Surface paint execution.
 *
 * Keeping this structural contract narrow lets tests provide honest recorders
 * while a browser CanvasRenderingContext2D remains directly assignable.
 */
export interface Canvas2DContext {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle?: string | CanvasGradient | CanvasPattern;
  lineWidth?: number;
  lineCap?: CanvasLineCap;
  lineJoin?: CanvasLineJoin;
  globalAlpha?: number;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  setTransform(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
  ): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  beginPath?(): void;
  moveTo?(x: number, y: number): void;
  lineTo?(x: number, y: number): void;
  quadraticCurveTo?(cpx: number, cpy: number, x: number, y: number): void;
  bezierCurveTo?(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ): void;
  closePath?(): void;
  ellipse?(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean,
  ): void;
  rect?(x: number, y: number, width: number, height: number): void;
  roundRect?(
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number | number[],
  ): void;
  fill?(): void;
  stroke?(): void;
  setLineDash?(segments: number[]): void;
  createLinearGradient?(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): CanvasGradient;
  save?(): void;
  restore?(): void;
  clip?(fillRule?: CanvasFillRule): void;
  drawImage?(
    image: CanvasImageSource,
    dx: number,
    dy: number,
    dWidth: number,
    dHeight: number,
  ): void;
  drawImage?(
    image: CanvasImageSource,
    sx: number,
    sy: number,
    sWidth: number,
    sHeight: number,
    dx: number,
    dy: number,
    dWidth: number,
    dHeight: number,
  ): void;
}
