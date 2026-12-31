/** Product-owned finite number guards shared by config and DOM geometry. */
export function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function isOptionalPositiveFinite(
  value: number | undefined,
): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}
