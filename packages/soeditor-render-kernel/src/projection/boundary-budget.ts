/** Default recursion guard for extension-owned plain-data graphs. */
const DEFAULT_MAX_DATA_DEPTH = 128;

export interface CanvasPlainDataGraphOptions {
  readonly label: string;
  readonly maxDepth?: number;
  /** Schema-specific validators may publish a more precise numeric failure. */
  readonly allowNonFiniteNumbers?: boolean;
  /** A schema-known opaque identity may be deliberately owned outside Core. */
  readonly isOpaqueProperty?: (
    owner: object,
    key: string,
    value: unknown,
    path: string,
  ) => boolean;
}

/**
 * Validate a DTO graph from descriptors before normal property reads occur:
 * plain objects/dense arrays of finite data, no cycles, bounded recursion
 * depth. Reusing one value in several branches is valid.
 */
export function assertCanvasPlainDataGraph(
  value: unknown,
  options: CanvasPlainDataGraphOptions,
): void {
  visitCanvasPlainDataGraph(value, options, false);
}

/**
 * Validate like {@link assertCanvasPlainDataGraph} and, in the same pass,
 * return a copy whose containers are frozen.
 */
export function cloneCanvasPlainDataGraph(
  value: unknown,
  options: CanvasPlainDataGraphOptions,
): unknown {
  return visitCanvasPlainDataGraph(value, options, true);
}

const INVALID_ARRAY =
  "must be a dense plain data-only array without accessors or custom properties";
const INVALID_OBJECT =
  "must be a plain enumerable data-only object without accessors";

function visitCanvasPlainDataGraph(
  value: unknown,
  options: CanvasPlainDataGraphOptions,
  copy: boolean,
): unknown {
  const ancestors = new Set<object>();
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DATA_DEPTH;

  const visit = (candidate: unknown, path: string, depth: number): unknown => {
    if (depth > maxDepth) {
      throw new RangeError(
        `Canvas data-depth budget exceeded at ${path}; limit is ${maxDepth}`,
      );
    }
    if (
      candidate === null ||
      candidate === undefined ||
      typeof candidate === "boolean" ||
      typeof candidate === "string"
    ) {
      return candidate;
    }
    if (typeof candidate === "number") {
      if (!options.allowNonFiniteNumbers && !Number.isFinite(candidate)) {
        throw new TypeError(`${path} must contain only finite numbers`);
      }
      return candidate;
    }
    if (typeof candidate !== "object") {
      throw new TypeError(`${path} must contain only data values`);
    }
    if (ancestors.has(candidate)) {
      throw new TypeError(`${path} must not contain cycles`);
    }
    ancestors.add(candidate);
    try {
      if (Array.isArray(candidate)) {
        if (Object.getPrototypeOf(candidate) !== Array.prototype) {
          throw new TypeError(`${path} ${INVALID_ARRAY}`);
        }
        for (const key of Reflect.ownKeys(candidate)) {
          if (
            key !== "length" &&
            (typeof key !== "string" || !/^(0|[1-9]\d*)$/u.test(key))
          ) {
            throw new TypeError(`${path} ${INVALID_ARRAY}`);
          }
        }
        const items: unknown[] = [];
        for (let index = 0; index < candidate.length; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(
            candidate,
            String(index),
          );
          if (
            descriptor === undefined ||
            !("value" in descriptor) ||
            !descriptor.enumerable
          ) {
            throw new TypeError(`${path} ${INVALID_ARRAY}`);
          }
          const item = visit(descriptor.value, `${path}[${index}]`, depth + 1);
          if (copy) {
            items.push(item);
          }
        }
        return copy ? Object.freeze(items) : candidate;
      }

      const prototype = Object.getPrototypeOf(candidate);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError(`${path} ${INVALID_OBJECT}`);
      }
      const keys = Reflect.ownKeys(candidate);
      const entries: Record<string, unknown> = {};
      for (const key of keys) {
        if (typeof key !== "string") {
          throw new TypeError(`${path} must not contain symbol keys`);
        }
        const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
        if (
          descriptor === undefined ||
          !("value" in descriptor) ||
          !descriptor.enumerable
        ) {
          throw new TypeError(`${path} ${INVALID_OBJECT}`);
        }
        const childPath = `${path}.${key}`;
        const entry =
          options.isOpaqueProperty?.(
            candidate,
            key,
            descriptor.value,
            childPath,
          ) === true
            ? descriptor.value
            : visit(descriptor.value, childPath, depth + 1);
        if (copy) {
          // defineProperty keeps an own "__proto__" key from touching the prototype.
          Object.defineProperty(entries, key, {
            value: entry,
            enumerable: true,
          });
        }
      }
      return copy ? Object.freeze(entries) : candidate;
    } finally {
      ancestors.delete(candidate);
    }
  };

  return visit(value, options.label, 0);
}
