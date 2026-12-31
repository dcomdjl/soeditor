import {
  configExtension,
  declarePeerDependency,
  defineExtension,
  safeCast,
} from "lexical";

import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";

import { registerRulerCanvasBlockBoxStyles } from "./canvas/block-box-style.js";
import { registerRulerCommands } from "./editing/commands.js";
import {
  DEFAULT_RULER_GEOMETRY_CONFIG,
  type RulerGeometryConfig,
} from "./model/geometry.js";
import { RulerDOMRenderExtension } from "./presentation/dom.js";

export type RulerConfig = RulerGeometryConfig;

export const DEFAULT_RULER_CONFIG: Readonly<RulerConfig> =
  DEFAULT_RULER_GEOMETRY_CONFIG;

export const RulerExtension = defineExtension({
  name: "@soeditor/ruler",
  config: safeCast<RulerConfig>(DEFAULT_RULER_CONFIG),
  dependencies: [RulerDOMRenderExtension],
  peerDependencies: [
    declarePeerDependency<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    ),
  ],
  init(_editorConfig, config) {
    validateRulerConfig(config);
  },
  register(editor, config, state) {
    const canvas = state.getPeer<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    );
    return mergeRulerCleanups(
      registerRulerCommands(editor, config),
      canvas === undefined
        ? () => {}
        : registerRulerCanvasBlockBoxStyles(editor, canvas.output),
    );
  },
});

export function createRulerExtension(config: Partial<RulerConfig> = {}) {
  return configExtension(RulerExtension, {
    ...DEFAULT_RULER_CONFIG,
    ...config,
  });
}

function mergeRulerCleanups(...cleanups: readonly (() => void)[]): () => void {
  let active = true;
  return () => {
    if (!active) {
      return;
    }
    active = false;
    const errors: unknown[] = [];
    for (let index = cleanups.length - 1; index >= 0; index -= 1) {
      try {
        cleanups[index]!();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, "Ruler extension cleanup failed");
    }
  };
}

function validateRulerConfig(config: RulerConfig): void {
  if (
    !Number.isFinite(config.minimumTextWidth) ||
    config.minimumTextWidth <= 0
  ) {
    throw new RangeError("Ruler minimumTextWidth must be positive and finite");
  }
  if (
    !Number.isFinite(config.minimumTextHeight) ||
    config.minimumTextHeight <= 0
  ) {
    throw new RangeError("Ruler minimumTextHeight must be positive and finite");
  }
}
