import {
  LinkExtension as LexicalLinkExtension,
  type LinkAttributes,
} from "@lexical/link";
import { declarePeerDependency, defineExtension, safeCast } from "lexical";

import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import { registerEditorRootCssVariables } from "@soeditor/core/surface";

import { createLinkCanvasNodeAdapter } from "./canvas/link-canvas-node-adapter.js";
import { createLinkDomTheme } from "./document/dom-theme.js";
import { registerLinkCommands } from "./editing/commands.js";
import { normalizeLinkAttributes } from "./model/link-attributes.js";
import {
  DEFAULT_LINK_VISUAL_THEME,
  compileLinkDomCssVariables,
  normalizeLinkVisualTheme,
  type LinkVisualTheme,
  type LinkVisualThemeInput,
} from "./presentation/visual-theme.js";

export interface LinkConfig {
  readonly visualTheme?: LinkVisualThemeInput;
  /** Optional URL validator enforced by TOGGLE_LINK_COMMAND, PASTE_COMMAND, and UPDATE_LINK_COMMAND. */
  readonly validateUrl?: (url: string) => boolean;
  /** Optional default attributes applied by TOGGLE_LINK_COMMAND. */
  readonly attributes?: LinkAttributes;
}

interface NormalizedLinkConfig {
  readonly visualTheme: LinkVisualTheme;
  readonly validateUrl: ((url: string) => boolean) | undefined;
  readonly attributes: Readonly<LinkAttributes> | undefined;
}

function normalizeLinkConfig(config: LinkConfig): NormalizedLinkConfig {
  if (
    config.validateUrl !== undefined &&
    typeof config.validateUrl !== "function"
  ) {
    throw new TypeError("@soeditor/link validateUrl must be a function");
  }
  return Object.freeze({
    visualTheme: normalizeLinkVisualTheme(config.visualTheme),
    validateUrl: config.validateUrl,
    attributes: normalizeLinkAttributes(config.attributes),
  });
}

export const LinkExtension = defineExtension({
  name: "@soeditor/link",
  config: safeCast<LinkConfig>({
    visualTheme: DEFAULT_LINK_VISUAL_THEME,
  }),
  dependencies: [LexicalLinkExtension],
  theme: createLinkDomTheme(),
  peerDependencies: [
    declarePeerDependency<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    ),
  ],
  init(_editorConfig, config) {
    return normalizeLinkConfig(config);
  },
  register(editor, _config, state) {
    const canvas = state.getPeer<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    );
    const lexicalLink = state.getDependency(LexicalLinkExtension).output;
    const normalized = state.getInitResult();
    // Acquired in order, released in reverse. A failure while acquiring rolls
    // back what was already taken; a failing cleanup never skips the others.
    const cleanups: Array<() => void> = [];
    const releaseAll = (): unknown[] => {
      const errors: unknown[] = [];
      for (const cleanup of cleanups.splice(0).reverse()) {
        try {
          cleanup();
        } catch (error) {
          errors.push(error);
        }
      }
      return errors;
    };
    try {
      if (normalized.validateUrl !== undefined) {
        const previousValidateUrl = lexicalLink.validateUrl.peek();
        lexicalLink.validateUrl.value = normalized.validateUrl;
        cleanups.push(() => {
          lexicalLink.validateUrl.value = previousValidateUrl;
        });
      }
      if (normalized.attributes !== undefined) {
        const previousAttributes = lexicalLink.attributes.peek();
        lexicalLink.attributes.value = normalized.attributes;
        cleanups.push(() => {
          lexicalLink.attributes.value = previousAttributes;
        });
      }
      cleanups.push(registerLinkCommands(editor, normalized.validateUrl));
      cleanups.push(
        registerEditorRootCssVariables(
          editor,
          compileLinkDomCssVariables(normalized.visualTheme),
        ),
      );
      if (canvas !== undefined) {
        cleanups.push(
          canvas.output.registerNodeAdapter(
            createLinkCanvasNodeAdapter(normalized.visualTheme),
          ),
        );
      }
    } catch (error) {
      const errors = [error, ...releaseAll()];
      throw errors.length === 1
        ? error
        : new AggregateError(errors, "@soeditor/link registration failed");
    }
    return () => {
      const errors = releaseAll();
      if (errors.length > 0) {
        throw new AggregateError(
          errors,
          "@soeditor/link registration cleanup failed",
        );
      }
    };
  },
});
