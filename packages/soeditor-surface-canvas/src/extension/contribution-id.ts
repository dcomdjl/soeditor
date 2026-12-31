const MAX_CANVAS_CONTRIBUTION_ID_LENGTH = 256;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;

/** Normalize the shared identity boundary for every Canvas contribution. */
export function validateCanvasContributionId(
  value: unknown,
  label: string,
): string {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    value.length > MAX_CANVAS_CONTRIBUTION_ID_LENGTH ||
    CONTROL_CHARACTERS.test(value)
  ) {
    throw new TypeError(
      `${label} must be a non-empty single-line string with no control characters and no longer than ${MAX_CANVAS_CONTRIBUTION_ID_LENGTH.toString()} UTF-16 units`,
    );
  }
  return value;
}
