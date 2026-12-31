/** Validate small public configuration DTOs before reading any property value. */
export function assertSearchPlainRecord(
  value: unknown,
  label: string,
  allowedKeys: readonly string[],
): asserts value is Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`@soeditor/search ${label} must be an object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`@soeditor/search ${label} must be a plain object`);
  }
  const allowed = new Set(allowedKeys);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") {
      throw new TypeError(
        `@soeditor/search ${label} must not contain symbol properties`,
      );
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !descriptor.enumerable ||
      !("value" in descriptor)
    ) {
      throw new TypeError(
        `@soeditor/search ${label}.${key} must be an enumerable data property`,
      );
    }
    if (!allowed.has(key)) {
      throw new TypeError(
        `@soeditor/search ${label} has unsupported property ${key}`,
      );
    }
  }
}
