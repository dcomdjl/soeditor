/** Acquire listeners transactionally; release every resource once in reverse order. */
export function registerPagesResources(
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
      throw new AggregateError(errors, "Pages resource cleanup failed");
    }
  };
  try {
    for (const acquire of register) cleanups.push(acquire());
  } catch (error) {
    try {
      dispose();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Pages mount failed");
    }
    throw error;
  }
  return dispose;
}
