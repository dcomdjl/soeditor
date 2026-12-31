import type { LexicalEditor } from "lexical";

const CSS_VARIABLE_NAME = /^--[A-Za-z_][A-Za-z0-9_-]*$/u;

export type EditorRootCssVariables = Readonly<Record<`--${string}`, string>>;

interface SavedProperty {
  readonly value: string;
  readonly priority: string;
}

interface Registration {
  readonly entries: ReadonlyMap<string, string>;
}

interface ActiveCoordinatorRoot {
  readonly root: HTMLElement;
  readonly baseline: Map<string, SavedProperty>;
}

interface EditorCssVariableCoordinator {
  readonly registrations: Registration[];
  active: ActiveCoordinatorRoot | null;
  unregisterRoot: (() => void) | null;
}

const coordinators = new WeakMap<LexicalEditor, EditorCssVariableCoordinator>();

/**
 * Apply CSS custom properties to whichever DOM root Lexical owns.
 *
 * Values are written only as inline custom properties. Multiple registrations
 * on the same editor compose in registration order (later overrides earlier)
 * and restore the exact host inline value/priority regardless of cleanup order
 * or root switches.
 */
export function registerEditorRootCssVariables(
  editor: LexicalEditor,
  variables: EditorRootCssVariables,
): () => void {
  const rawEntries = Object.entries(variables);
  for (const [name, value] of rawEntries) {
    if (!CSS_VARIABLE_NAME.test(name)) {
      throw new TypeError(
        `Editor root CSS variable name must match --<identifier>: ${name}`,
      );
    }
    if (typeof value !== "string") {
      throw new TypeError(`Editor root CSS variable ${name} must be a string`);
    }
  }
  if (rawEntries.length === 0) {
    return () => {};
  }

  const entryMap = new Map<string, string>(rawEntries);
  const registration: Registration = { entries: entryMap };
  let coordinator = coordinators.get(editor);
  const createdCoordinator = coordinator === undefined;
  if (coordinator === undefined) {
    coordinator = createCoordinator(editor);
    coordinators.set(editor, coordinator);
  }

  if (coordinator.active !== null) {
    try {
      applyRegistrationToActiveRoot(coordinator.active, entryMap);
    } catch (error) {
      if (createdCoordinator) {
        teardownEmptyCoordinator(editor, coordinator);
      }
      throw error;
    }
  }
  coordinator.registrations.push(registration);

  let disposed = false;
  return (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    const current = coordinators.get(editor);
    if (current !== coordinator) {
      return;
    }
    const index = current.registrations.indexOf(registration);
    if (index >= 0) {
      current.registrations.splice(index, 1);
    }
    if (current.registrations.length === 0) {
      teardownEmptyCoordinator(editor, current);
      return;
    }
    if (current.active !== null) {
      reconcileRemovedRegistration(
        current.active,
        current.registrations,
        entryMap,
      );
    }
  };
}

function createCoordinator(
  editor: LexicalEditor,
): EditorCssVariableCoordinator {
  const coordinator: EditorCssVariableCoordinator = {
    registrations: [],
    active: null,
    unregisterRoot: null,
  };
  coordinator.unregisterRoot = editor.registerRootListener((nextRoot) => {
    if (coordinator.active?.root === nextRoot) {
      return;
    }
    restoreCoordinatorActiveRoot(coordinator);
    if (nextRoot !== null) {
      coordinator.active = applyEffectiveVariables(
        nextRoot,
        coordinator.registrations,
      );
    }
  });
  return coordinator;
}

function teardownEmptyCoordinator(
  editor: LexicalEditor,
  coordinator: EditorCssVariableCoordinator,
): void {
  coordinators.delete(editor);
  const unregister = coordinator.unregisterRoot;
  coordinator.unregisterRoot = null;
  try {
    unregister?.();
  } finally {
    restoreCoordinatorActiveRoot(coordinator);
  }
}

function restoreCoordinatorActiveRoot(
  coordinator: EditorCssVariableCoordinator,
): void {
  const previous = coordinator.active;
  coordinator.active = null;
  if (previous === null) {
    return;
  }
  for (const [name, saved] of previous.baseline) {
    restoreProperty(previous.root, name, saved);
  }
}

function applyEffectiveVariables(
  root: HTMLElement,
  registrations: readonly Registration[],
): ActiveCoordinatorRoot {
  const effective = new Map<string, string>();
  for (const registration of registrations) {
    for (const [name, value] of registration.entries) {
      effective.set(name, value);
    }
  }
  const baseline = new Map<string, SavedProperty>();
  for (const name of effective.keys()) {
    baseline.set(name, readInlineProperty(root, name));
  }
  const active: ActiveCoordinatorRoot = { root, baseline };
  try {
    for (const [name, value] of effective) {
      root.style.setProperty(name, value);
    }
  } catch (error) {
    for (const [name, saved] of baseline) {
      restoreProperty(root, name, saved);
    }
    throw error;
  }
  return active;
}

function applyRegistrationToActiveRoot(
  active: ActiveCoordinatorRoot,
  entries: ReadonlyMap<string, string>,
): void {
  const snapshots: Array<{
    readonly name: string;
    readonly previous: SavedProperty;
    readonly hadBaseline: boolean;
  }> = [];
  for (const name of entries.keys()) {
    const previous = readInlineProperty(active.root, name);
    const hadBaseline = active.baseline.has(name);
    if (!hadBaseline) {
      active.baseline.set(name, previous);
    }
    snapshots.push({ name, previous, hadBaseline });
  }
  try {
    for (const [name, value] of entries) {
      active.root.style.setProperty(name, value);
    }
  } catch (error) {
    for (const { name, previous, hadBaseline } of snapshots) {
      if (!hadBaseline) {
        active.baseline.delete(name);
      }
      restoreProperty(active.root, name, previous);
    }
    throw error;
  }
}

function reconcileRemovedRegistration(
  active: ActiveCoordinatorRoot,
  remaining: readonly Registration[],
  removedEntries: ReadonlyMap<string, string>,
): void {
  for (const name of removedEntries.keys()) {
    let winner: string | undefined;
    for (let index = remaining.length - 1; index >= 0; index -= 1) {
      const candidate = remaining[index]!.entries.get(name);
      if (candidate !== undefined) {
        winner = candidate;
        break;
      }
    }
    if (winner !== undefined) {
      active.root.style.setProperty(name, winner);
      continue;
    }
    const saved = active.baseline.get(name);
    active.baseline.delete(name);
    if (saved !== undefined) {
      restoreProperty(active.root, name, saved);
    }
  }
}

function readInlineProperty(root: HTMLElement, name: string): SavedProperty {
  return {
    value: root.style.getPropertyValue(name),
    priority: root.style.getPropertyPriority(name),
  };
}

function restoreProperty(
  root: HTMLElement,
  name: string,
  saved: SavedProperty,
): void {
  if (saved.value === "") {
    root.style.removeProperty(name);
  } else {
    root.style.setProperty(name, saved.value, saved.priority);
  }
}
