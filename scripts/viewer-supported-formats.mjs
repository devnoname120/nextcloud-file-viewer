import { DEFAULT_RENDERER_DEFINITIONS, DEFAULT_SUPPORTED_EXTENSIONS } from '@file-viewer/core';

import { SPECIALIST_FORMAT_DEFINITIONS } from '../src/specialistRenderers/definitions.mjs';

// Flyfish advertises BPMN in its global inventory, but its experimental
// plugin is a separate opt-in entry and is not included in our Full bundle.
const unshippedRendererIds = new Set(['bpmn']);

export const VIEWER_RENDERER_DEFINITIONS = Object.freeze([
  ...DEFAULT_RENDERER_DEFINITIONS.filter(definition => !unshippedRendererIds.has(definition.id)),
  ...SPECIALIST_FORMAT_DEFINITIONS,
]);
const enabledExtensions = new Set(VIEWER_RENDERER_DEFINITIONS.flatMap(definition => definition.extensions));
const coreExtensions = new Set(DEFAULT_SUPPORTED_EXTENSIONS);
export const VIEWER_SUPPORTED_EXTENSIONS = Object.freeze([
  ...DEFAULT_SUPPORTED_EXTENSIONS.filter(extension => enabledExtensions.has(extension)),
  ...SPECIALIST_FORMAT_DEFINITIONS
    .flatMap(definition => definition.extensions)
    .filter(extension => !coreExtensions.has(extension)),
]);
