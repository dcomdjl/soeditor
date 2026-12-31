import type { LinkAttributes, LinkNode } from "@lexical/link";

export interface LinkSnapshot {
  readonly url: string;
  readonly target: string | null;
  readonly rel: string | null;
  readonly title: string | null;
}

const SNAPSHOT_KEYS = [
  "url",
  "target",
  "rel",
  "title",
] as const satisfies readonly (keyof LinkSnapshot)[];

const ATTRIBUTE_KEYS = [
  "target",
  "rel",
  "title",
] as const satisfies readonly (keyof LinkAttributes)[];

/** Read a frozen attribute snapshot from a live LinkNode. */
export function $getLinkSnapshot(node: LinkNode): LinkSnapshot {
  return Object.freeze({
    url: node.getURL(),
    target: node.getTarget() ?? null,
    rel: node.getRel() ?? null,
    title: node.getTitle() ?? null,
  });
}

export function linkSnapshotsEqual(
  left: LinkSnapshot,
  right: LinkSnapshot,
): boolean {
  return (
    left.url === right.url &&
    left.target === right.target &&
    left.rel === right.rel &&
    left.title === right.title
  );
}

/** Strict trust-boundary parser for persisted/external LinkSnapshot objects. */
export function normalizeLinkSnapshot(input: unknown): LinkSnapshot {
  assertPlainObject(input, "@soeditor/link snapshot");
  const keys = Reflect.ownKeys(input);
  if (keys.length !== SNAPSHOT_KEYS.length) {
    throw new TypeError(
      `@soeditor/link snapshot must contain exactly ${SNAPSHOT_KEYS.join(", ")}`,
    );
  }
  const values = {} as Record<keyof LinkSnapshot, unknown>;
  for (const key of SNAPSHOT_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (descriptor?.enumerable !== true || !("value" in descriptor)) {
      throw new TypeError(
        `@soeditor/link snapshot.${key} must be an enumerable data property`,
      );
    }
    values[key] = descriptor.value;
  }
  if (typeof values.url !== "string") {
    throw new TypeError("@soeditor/link snapshot.url must be a string");
  }
  const target = normalizeNullableString(
    values.target,
    "@soeditor/link snapshot.target",
  );
  const rel = normalizeNullableString(
    values.rel,
    "@soeditor/link snapshot.rel",
  );
  const title = normalizeNullableString(
    values.title,
    "@soeditor/link snapshot.title",
  );
  return Object.freeze({
    url: values.url,
    target,
    rel,
    title,
  });
}

/** Validate and freeze optional default LinkAttributes for LinkConfig. */
export function normalizeLinkAttributes(
  input: unknown,
): Readonly<LinkAttributes> | undefined {
  if (input === undefined) {
    return undefined;
  }
  assertPlainObject(input, "@soeditor/link attributes");
  const allowed = new Set<PropertyKey>(ATTRIBUTE_KEYS);
  const result: {
    target?: string | null;
    rel?: string | null;
    title?: string | null;
  } = {};
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (
      !allowed.has(key) ||
      descriptor?.enumerable !== true ||
      !("value" in descriptor)
    ) {
      throw new TypeError(
        `@soeditor/link attributes contains an unsupported property`,
      );
    }
    const prop = key as keyof LinkAttributes;
    const raw = descriptor.value;
    if (raw !== undefined) {
      result[prop] = normalizeNullableString(
        raw,
        `@soeditor/link attributes.${prop}`,
      );
    }
  }
  return Object.freeze(result);
}

function assertPlainObject(
  value: unknown,
  label: string,
): asserts value is Record<PropertyKey, unknown> {
  const prototype =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (Object.getPrototypeOf(value) as unknown)
      : undefined;
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object`);
  }
}

function normalizeNullableString(value: unknown, label: string): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new TypeError(`${label} must be a string or null`);
  }
  return value;
}
