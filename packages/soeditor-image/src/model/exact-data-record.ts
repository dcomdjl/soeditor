/**
 * Snapshot an exact plain-data record without invoking user-defined accessors.
 *
 * This is the single trust-boundary primitive for Image definitions, config
 * and command envelopes. Nested product values are validated by their owning
 * normalizer after this shallow snapshot.
 */
export function snapshotExactDataRecord(
  value: unknown,
  label: string,
  ...allowedPropertySets: readonly ReadonlySet<string>[]
): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${label} must be a plain object`);
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object`);
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const snapshot = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(descriptors)) {
    if (
      typeof key !== "string" ||
      !allowedPropertySets.some((allowed) => allowed.has(key))
    ) {
      throw new TypeError(`${label} contains an unknown property`);
    }
    const descriptor = descriptors[key]!;
    if (!descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(
        `${label}.${key} must be an enumerable data property`,
      );
    }
    snapshot[key] = descriptor.value;
  }
  return Object.freeze(snapshot);
}

export function requiredDataValue(
  snapshot: Readonly<Record<string, unknown>>,
  property: string,
  label: string,
): unknown {
  if (!Object.hasOwn(snapshot, property)) {
    throw new TypeError(`${label} is missing ${property}`);
  }
  return snapshot[property];
}
