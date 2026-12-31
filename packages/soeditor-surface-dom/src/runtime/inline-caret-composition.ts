/**
 * Event-identity guard for structural-boundary composition handoff.
 *
 * The DOM policy runtime may need to dispatch Lexical's own
 * COMPOSITION_START_COMMAND early, while its structural ElementPoint is still
 * authoritative. The same native CompositionEvent later reaches Lexical's
 * ordinary root listener, which would dispatch the command a second time.
 * This primitive records only that one event identity and whether the runtime
 * is currently performing the intentional first dispatch.
 *
 * It owns no DOM listener, Lexical selection, preedit text, composition key or
 * document state. The caller still owns command registration and lifecycle.
 */
interface DomInlineCaretCompositionDispatchGuard {
  prime(event: CompositionEvent, dispatch: () => boolean): boolean;
  consumeDuplicate(event: CompositionEvent): boolean;
}

export function createDomInlineCaretCompositionDispatchGuard(): DomInlineCaretCompositionDispatchGuard {
  const primedEvents = new WeakSet<CompositionEvent>();
  let priming = false;

  return Object.freeze({
    prime(event: CompositionEvent, dispatch: () => boolean): boolean {
      primedEvents.add(event);
      priming = true;
      try {
        const handled = dispatch();
        if (!handled) primedEvents.delete(event);
        return handled;
      } finally {
        priming = false;
      }
    },
    consumeDuplicate(event: CompositionEvent): boolean {
      if (priming || !primedEvents.has(event)) return false;
      primedEvents.delete(event);
      return true;
    },
  });
}
