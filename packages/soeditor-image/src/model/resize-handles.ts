export const IMAGE_RESIZE_HANDLES = Object.freeze([
  "se",
  "s",
  "sw",
  "w",
  "nw",
  "n",
  "ne",
  "e",
] as const);
export type ImageResizeHandle = (typeof IMAGE_RESIZE_HANDLES)[number];
