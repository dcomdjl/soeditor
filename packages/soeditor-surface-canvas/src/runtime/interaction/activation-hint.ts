import type { LexicalEditor } from "lexical";

/** Transient native UI; its geometry never participates in document layout. */
export function createCanvasActivationHint(
  host: HTMLElement,
  editor: LexicalEditor,
) {
  const document = host.ownerDocument;
  const window = document.defaultView;
  let element: HTMLDivElement | null = null;
  let bound = false;
  let cleanups: Array<() => void> = [];
  const hide = (): void => {
    element?.remove();
    element = null;
  };
  return {
    show(text: string, x: number, y: number): void {
      if (!bound || !editor.isEditable()) {
        hide();
        return;
      }
      if (element === null) {
        element = document.createElement("div");
        element.setAttribute("role", "tooltip");
        element.dataset.soeditorCanvasActivationHint = "";
        element.style.cssText =
          "position:fixed;z-index:1000;pointer-events:none;user-select:none;max-width:calc(100vw - 16px);box-sizing:border-box;padding:6px 10px;border:1px solid #666;border-radius:3px;background:#333;color:#fff;box-shadow:0 2px 6px #0003;font:12px/1.5 system-ui,sans-serif;";
        document.body.append(element);
      }
      if (element.textContent !== text) element.textContent = text;
      const rect = element.getBoundingClientRect();
      const width = window?.innerWidth ?? document.documentElement.clientWidth;
      const height =
        window?.innerHeight ?? document.documentElement.clientHeight;
      element.style.left = `${Math.max(8, Math.min(x + 12, width - rect.width - 8))}px`;
      element.style.top = `${Math.max(8, y + 18 + rect.height <= height - 8 ? y + 18 : y - rect.height - 12)}px`;
    },
    hide,
    bind(): void {
      if (bound) return;
      bound = true;
      document.addEventListener("scroll", hide, true);
      window?.addEventListener("resize", hide);
      window?.addEventListener("blur", hide);
      cleanups = [
        editor.registerUpdateListener(hide),
        editor.registerEditableListener(hide),
      ];
    },
    unbind(): void {
      bound = false;
      hide();
      cleanups.splice(0).forEach((cleanup) => cleanup());
      document.removeEventListener("scroll", hide, true);
      window?.removeEventListener("resize", hide);
      window?.removeEventListener("blur", hide);
    },
  };
}
