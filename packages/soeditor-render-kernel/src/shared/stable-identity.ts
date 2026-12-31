export type StableIdentityValue =
  | null
  | boolean
  | number
  | string
  | readonly StableIdentityValue[]
  | Readonly<{ readonly [key: string]: StableIdentityValue }>;

/** Recursion guard; identities are Kernel-built and shallow in practice. */
const MAX_IDENTITY_DEPTH = 64;

/**
 * Encode structured identity without delimiter ambiguity.
 *
 * Every value carries a type tag and strings carry their UTF-16 length. Object
 * keys are sorted, so semantically identical plain records remain stable
 * regardless of insertion order. The full encoding is retained rather than
 * hashed: equality therefore cannot be affected by a hash collision.
 */
export function encodeStableIdentity(value: StableIdentityValue): string {
  return `soid/1:${encode(value, new Set<object>(), 0)}`;
}

function encode(
  value: StableIdentityValue,
  active: Set<object>,
  depth: number,
): string {
  if (depth > MAX_IDENTITY_DEPTH) {
    throw new RangeError("Stable identity exceeds its depth limit");
  }
  if (value === null) {
    return "n";
  }
  if (typeof value === "boolean") {
    return value ? "b1" : "b0";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RangeError("Stable identity numbers must be finite");
    }
    const normalized = Object.is(value, -0) ? "0" : value.toString();
    return `d${normalized.length}:${normalized}`;
  }
  if (typeof value === "string") {
    return `s${value.length}:${value}`;
  }
  if (active.has(value)) {
    throw new TypeError("Stable identity values must not contain cycles");
  }
  active.add(value);
  try {
    if (Array.isArray(value)) {
      const items = value as readonly StableIdentityValue[];
      return `a${items.length}:${items
        .map((item) => encode(item, active, depth + 1))
        .join("")}`;
    }
    const record = value as Readonly<Record<string, StableIdentityValue>>;
    const keys = Object.keys(record).sort();
    return `o${keys.length}:${keys
      .map(
        (key) =>
          `${encode(key, active, depth + 1)}${encode(
            record[key]!,
            active,
            depth + 1,
          )}`,
      )
      .join("")}`;
  } finally {
    active.delete(value);
  }
}
