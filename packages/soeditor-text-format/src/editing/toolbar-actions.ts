import {
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  type LexicalEditor,
} from "lexical";

export type TextFormatToolbarActionRegistry = ReturnType<
  typeof createTextFormatToolbarActionRegistry
>;

export interface TextFormatToolbarAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  /** Synchronous host action, outside a Lexical read/update context. */
  readonly execute: (editor: LexicalEditor) => boolean;
  /** Pure current-selection predicate, called inside a Lexical read. */
  readonly isEnabled?: () => boolean;
  readonly allowReadonly?: boolean;
  readonly focus?: "preserve" | "handoff";
}

export interface TextFormatToolbarActionPresentation {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly enabled: boolean;
  readonly focus: "preserve" | "handoff";
}

export const REGISTER_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND = createCommand<{
  readonly action: TextFormatToolbarAction;
}>("REGISTER_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND");

export const REMOVE_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND = createCommand<{
  readonly id: string;
  readonly owner: TextFormatToolbarAction;
}>("REMOVE_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND");

/** Duplicate IDs are rejected; stale cleanup cannot remove a new registration. */
export function registerTextFormatToolbarAction(
  editor: LexicalEditor,
  action: TextFormatToolbarAction,
): () => void {
  const id = action.id;
  if (
    !editor.dispatchCommand(REGISTER_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND, {
      action,
    })
  ) {
    throw new Error(
      "Text format toolbar action registration rejected: invalid/duplicate action or missing TextFormatExtension",
    );
  }
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    editor.dispatchCommand(REMOVE_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND, {
      id,
      owner: action,
    });
  };
}

interface ActionRegistration {
  readonly owner: TextFormatToolbarAction;
  readonly action: TextFormatToolbarAction;
}

export function createTextFormatToolbarActionRegistry() {
  let active = true;
  let revision = 0;
  const actions = new Map<string, ActionRegistration>();
  const listeners = new Set<() => void>();
  const publish = (): void => {
    revision++;
    for (const listener of [...listeners]) {
      if (!listeners.has(listener)) continue;
      try {
        listener();
      } catch {
        /* Observers cannot break a transient registration. */
      }
    }
  };
  return {
    getRevision: () => revision,
    getActions: (): readonly TextFormatToolbarAction[] =>
      [...actions.values()].map(({ action }) => action),
    getAction: (id: string): TextFormatToolbarAction | undefined =>
      actions.get(id)?.action,
    subscribe(listener: () => void): () => void {
      if (!active) throw new Error("Text format action registry is disposed");
      const subscription = () => listener();
      listeners.add(subscription);
      return () => {
        listeners.delete(subscription);
      };
    },
    register(editor: LexicalEditor): () => void {
      const cleanups: (() => void)[] = [];
      try {
        cleanups.push(
          editor.registerCommand(
            REGISTER_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND,
            (payload) => {
              const action = payload?.action;
              if (!active || !validAction(action) || actions.has(action.id))
                return false;
              actions.set(action.id, {
                owner: action,
                action: Object.freeze({ ...action }),
              });
              publish();
              return true;
            },
            COMMAND_PRIORITY_EDITOR,
          ),
        );
        cleanups.push(
          editor.registerCommand(
            REMOVE_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND,
            (payload) => {
              const registration = actions.get(payload?.id);
              if (
                !active ||
                registration === undefined ||
                registration.owner !== payload?.owner
              )
                return false;
              actions.delete(payload.id);
              publish();
              return true;
            },
            COMMAND_PRIORITY_EDITOR,
          ),
        );
      } catch (error) {
        const errors = releaseAll();
        if (errors.length > 0)
          throw new AggregateError(
            [error, ...errors],
            "Text format action registry registration failed",
          );
        throw error;
      }
      return () => {
        if (!active) return;
        const errors = releaseAll();
        if (errors.length > 0)
          throw new AggregateError(
            errors,
            "Text format action registry cleanup failed",
          );
      };
      function releaseAll(): unknown[] {
        active = false;
        actions.clear();
        listeners.clear();
        const errors: unknown[] = [];
        while (cleanups.length > 0) {
          try {
            cleanups.pop()!();
          } catch (error) {
            errors.push(error);
          }
        }
        return errors;
      }
    },
  };
}

function validAction(
  action: TextFormatToolbarAction | null | undefined,
): action is TextFormatToolbarAction {
  return (
    action != null &&
    typeof action.id === "string" &&
    action.id.trim().length > 0 &&
    !/[\r\n]/.test(action.id) &&
    typeof action.label === "string" &&
    action.label.trim().length > 0 &&
    (action.icon === undefined || typeof action.icon === "string") &&
    typeof action.execute === "function" &&
    (action.isEnabled === undefined ||
      typeof action.isEnabled === "function") &&
    (action.allowReadonly === undefined ||
      typeof action.allowReadonly === "boolean") &&
    (action.focus === undefined ||
      action.focus === "preserve" ||
      action.focus === "handoff")
  );
}

const registries = new WeakMap<
  LexicalEditor,
  TextFormatToolbarActionRegistry
>();

/** Binds the editor-lifetime action registry; called by TextFormatExtension only. */
export function attachTextFormatToolbarActionRegistry(
  editor: LexicalEditor,
  registry: TextFormatToolbarActionRegistry,
): void {
  registries.set(editor, registry);
}

export function detachTextFormatToolbarActionRegistry(
  editor: LexicalEditor,
): void {
  registries.delete(editor);
}

export function getTextFormatToolbarActionRegistry(
  editor: LexicalEditor,
): TextFormatToolbarActionRegistry {
  const registry = registries.get(editor);
  if (registry === undefined)
    throw new Error(
      "TextFormatExtension must be installed before creating a toolbar controller",
    );
  return registry;
}
