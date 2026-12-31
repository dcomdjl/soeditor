/**
 * Pages-owned runtime readonly collection snapshots.
 *
 * `Object.freeze(new Map())` and `Object.freeze(new Set())` retain their
 * mutators. These facades copy their inputs and expose only the ECMAScript
 * readonly iteration/query surface.
 */
export function snapshotPagesReadonlyMap<K, V>(
  values: Iterable<readonly [K, V]>,
): ReadonlyMap<K, V> {
  return new PagesReadonlyMap(values);
}

export function snapshotPagesReadonlySet<T>(
  values: Iterable<T>,
): ReadonlySet<T> {
  return new PagesReadonlySet(values);
}

class PagesReadonlyMap<K, V> implements ReadonlyMap<K, V> {
  readonly #values: Map<K, V>;

  constructor(values: Iterable<readonly [K, V]>) {
    this.#values = new Map(values);
    Object.freeze(this);
  }

  get size(): number {
    return this.#values.size;
  }

  entries(): MapIterator<[K, V]> {
    return this.#values.entries();
  }

  forEach(
    callbackfn: (value: V, key: K, map: ReadonlyMap<K, V>) => void,
    thisArg?: unknown,
  ): void {
    this.#values.forEach((value, key) => {
      callbackfn.call(thisArg, value, key, this);
    });
  }

  get(key: K): V | undefined {
    return this.#values.get(key);
  }

  has(key: K): boolean {
    return this.#values.has(key);
  }

  keys(): MapIterator<K> {
    return this.#values.keys();
  }

  values(): MapIterator<V> {
    return this.#values.values();
  }

  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }
}

class PagesReadonlySet<T> implements ReadonlySet<T> {
  readonly #values: Set<T>;

  constructor(values: Iterable<T>) {
    this.#values = new Set(values);
    Object.freeze(this);
  }

  get size(): number {
    return this.#values.size;
  }

  entries(): SetIterator<[T, T]> {
    return this.#values.entries();
  }

  forEach(
    callbackfn: (value: T, value2: T, set: ReadonlySet<T>) => void,
    thisArg?: unknown,
  ): void {
    this.#values.forEach((value) => {
      callbackfn.call(thisArg, value, value, this);
    });
  }

  has(value: T): boolean {
    return this.#values.has(value);
  }

  keys(): SetIterator<T> {
    return this.#values.keys();
  }

  values(): SetIterator<T> {
    return this.#values.values();
  }

  [Symbol.iterator](): SetIterator<T> {
    return this.values();
  }
}
