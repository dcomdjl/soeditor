/**
 * Runtime-readonly snapshots for Kernel-owned collection boundaries.
 *
 * TypeScript's ReadonlyMap/ReadonlySet are compile-time views only. Returning
 * a copied Map/Set still exposes mutating methods to JavaScript consumers.
 * These facades own a private copy and deliberately expose no mutator.
 */
class RuntimeReadonlyMap<Key, Value> implements ReadonlyMap<Key, Value> {
  readonly #snapshot: Map<Key, Value>;

  constructor(entries: Iterable<readonly [Key, Value]>) {
    this.#snapshot = new Map(entries);
    Object.freeze(this);
  }

  get size(): number {
    return this.#snapshot.size;
  }

  entries(): MapIterator<[Key, Value]> {
    return this.#snapshot.entries();
  }

  forEach(
    callbackfn: (value: Value, key: Key, map: ReadonlyMap<Key, Value>) => void,
    thisArg?: unknown,
  ): void {
    for (const [key, value] of this.#snapshot) {
      callbackfn.call(thisArg, value, key, this);
    }
  }

  get(key: Key): Value | undefined {
    return this.#snapshot.get(key);
  }

  has(key: Key): boolean {
    return this.#snapshot.has(key);
  }

  keys(): MapIterator<Key> {
    return this.#snapshot.keys();
  }

  values(): MapIterator<Value> {
    return this.#snapshot.values();
  }

  [Symbol.iterator](): MapIterator<[Key, Value]> {
    return this.entries();
  }

  get [Symbol.toStringTag](): string {
    return "ReadonlyMap";
  }
}

class RuntimeReadonlySet<Value> implements ReadonlySet<Value> {
  readonly #snapshot: Set<Value>;

  constructor(values: Iterable<Value>) {
    this.#snapshot = new Set(values);
    Object.freeze(this);
  }

  get size(): number {
    return this.#snapshot.size;
  }

  entries(): SetIterator<[Value, Value]> {
    return this.#snapshot.entries();
  }

  forEach(
    callbackfn: (value: Value, value2: Value, set: ReadonlySet<Value>) => void,
    thisArg?: unknown,
  ): void {
    for (const value of this.#snapshot) {
      callbackfn.call(thisArg, value, value, this);
    }
  }

  has(value: Value): boolean {
    return this.#snapshot.has(value);
  }

  keys(): SetIterator<Value> {
    return this.#snapshot.keys();
  }

  values(): SetIterator<Value> {
    return this.#snapshot.values();
  }

  [Symbol.iterator](): SetIterator<Value> {
    return this.values();
  }

  get [Symbol.toStringTag](): string {
    return "ReadonlySet";
  }
}

/** @internal Own an immutable-at-runtime snapshot of map entries. */
export function snapshotReadonlyMap<Key, Value>(
  entries: Iterable<readonly [Key, Value]>,
): ReadonlyMap<Key, Value> {
  return new RuntimeReadonlyMap(entries);
}

/** @internal Own an immutable-at-runtime snapshot of set values. */
export function snapshotReadonlySet<Value>(
  values: Iterable<Value>,
): ReadonlySet<Value> {
  return new RuntimeReadonlySet(values);
}
