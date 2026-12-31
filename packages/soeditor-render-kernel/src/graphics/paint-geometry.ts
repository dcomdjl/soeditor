import type { GraphicsPathCommand, GraphicsRect } from "./types.js";

export function computeImageRects(
  naturalWidth: number,
  naturalHeight: number,
  rect: GraphicsRect,
  fit: "fill" | "contain" | "cover",
): { readonly src: GraphicsRect; readonly dst: GraphicsRect } {
  const fullSrc: GraphicsRect = {
    x: 0,
    y: 0,
    width: naturalWidth,
    height: naturalHeight,
  };
  if (fit === "fill") {
    return { src: fullSrc, dst: rect };
  }
  const sourceRatio = naturalWidth / naturalHeight;
  const targetRatio = rect.width / rect.height;
  if (fit === "contain") {
    const width =
      sourceRatio > targetRatio ? rect.width : rect.height * sourceRatio;
    const height =
      sourceRatio > targetRatio ? rect.width / sourceRatio : rect.height;
    return {
      src: fullSrc,
      dst: {
        x: rect.x + (rect.width - width) / 2,
        y: rect.y + (rect.height - height) / 2,
        width,
        height,
      },
    };
  }
  const sourceWidth =
    sourceRatio > targetRatio ? naturalHeight * targetRatio : naturalWidth;
  const sourceHeight =
    sourceRatio > targetRatio ? naturalHeight : naturalWidth / targetRatio;
  return {
    src: {
      x: (naturalWidth - sourceWidth) / 2,
      y: (naturalHeight - sourceHeight) / 2,
      width: sourceWidth,
      height: sourceHeight,
    },
    dst: rect,
  };
}

export function roundedRectPathCommands(
  rect: GraphicsRect,
  radii: readonly [number, number, number, number],
): readonly GraphicsPathCommand[] {
  const [tl, tr, br, bl] = radii;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  if (tl === 0 && tr === 0 && br === 0 && bl === 0) {
    return [
      { kind: "move-to", x: rect.x, y: rect.y },
      { kind: "line-to", x: right, y: rect.y },
      { kind: "line-to", x: right, y: bottom },
      { kind: "line-to", x: rect.x, y: bottom },
      { kind: "close" },
    ];
  }
  // Kappa circular-arc cubic approximation (error < 0.027% of radius).
  const k = 0.5522847498;
  const cmds: GraphicsPathCommand[] = [
    { kind: "move-to", x: rect.x + tl, y: rect.y },
    { kind: "line-to", x: right - tr, y: rect.y },
  ];
  if (tr > 0) {
    cmds.push({
      kind: "cubic-to",
      c1x: right - tr * (1 - k),
      c1y: rect.y,
      c2x: right,
      c2y: rect.y + tr * (1 - k),
      x: right,
      y: rect.y + tr,
    });
  }
  cmds.push({ kind: "line-to", x: right, y: bottom - br });
  if (br > 0) {
    cmds.push({
      kind: "cubic-to",
      c1x: right,
      c1y: bottom - br * (1 - k),
      c2x: right - br * (1 - k),
      c2y: bottom,
      x: right - br,
      y: bottom,
    });
  }
  cmds.push({ kind: "line-to", x: rect.x + bl, y: bottom });
  if (bl > 0) {
    cmds.push({
      kind: "cubic-to",
      c1x: rect.x + bl * (1 - k),
      c1y: bottom,
      c2x: rect.x,
      c2y: bottom - bl * (1 - k),
      x: rect.x,
      y: bottom - bl,
    });
  }
  cmds.push({ kind: "line-to", x: rect.x, y: rect.y + tl });
  if (tl > 0) {
    cmds.push({
      kind: "cubic-to",
      c1x: rect.x,
      c1y: rect.y + tl * (1 - k),
      c2x: rect.x + tl * (1 - k),
      c2y: rect.y,
      x: rect.x + tl,
      y: rect.y,
    });
  }
  cmds.push({ kind: "close" });
  return cmds;
}
