/** Acquire listeners transactionally; release every resource once in reverse order. */
export function registerTableResources(
  ...register: readonly (() => () => void)[]
): () => void {
  const cleanups: Array<() => void> = [];
  const dispose = (): void => {
    const errors: unknown[] = [];
    while (cleanups.length > 0) {
      try {
        cleanups.pop()!();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, "Table resource cleanup failed");
    }
  };
  try {
    for (const acquire of register) cleanups.push(acquire());
  } catch (error) {
    try {
      dispose();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Table mount failed");
    }
    throw error;
  }
  return dispose;
}

/** Release sibling resources even when one host cleanup throws. */
export function releaseTableResources(
  ...cleanups: readonly (() => void)[]
): void {
  const errors: unknown[] = [];
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0)
    throw new AggregateError(errors, "Table view cleanup failed");
}
