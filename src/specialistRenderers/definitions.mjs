import { DRILL_EXTENSIONS, GERBER_EXTENSIONS } from './gerberLayers.mjs';

// Renderer definitions for formats that Flyfish does not ship yet. Keeping
// them in a small dependency-free module lets the build-time format generator
// import them without pulling the browser renderer implementations (JSZip,
// canvas code) into the Node build.
export const GERBER_RENDERER_DEFINITION = Object.freeze({
  id: 'gerber',
  label: 'Gerber / PCB',
  category: 'eda',
  extensions: Object.freeze([...GERBER_EXTENSIONS, ...DRILL_EXTENSIONS]),
  async: true,
  supportLevel: 'structured',
  status: 'experimental',
  packageName: 'nextcloud-file-viewer-specialist-gerber',
  presets: ['engineering'],
  capabilities: Object.freeze({
    download: true,
    print: false,
    exportHtml: false,
    zoom: true,
    search: false,
  }),
});

// Runtime-only variant: the Gerber renderer can be selected for a board
// archive. It does not claim the `zip` extension (the archive renderer owns
// that); the wrapper pre-scans the archive and routes it with selectRenderer.
export const GERBER_RUNTIME_DEFINITION = Object.freeze({
  ...GERBER_RENDERER_DEFINITION,
  filenamePatterns: Object.freeze(['*.zip']),
});

export const GCODE_RENDERER_DEFINITION = Object.freeze({
  id: 'gcode',
  label: 'G-code / CNC',
  category: 'cad',
  extensions: Object.freeze(['gcode', 'nc', 'ngc', 'tap', 'cnc', 'gco', 'ncl']),
  async: true,
  supportLevel: 'structured',
  status: 'experimental',
  packageName: 'nextcloud-file-viewer-specialist-gcode',
  presets: ['engineering'],
  capabilities: Object.freeze({
    download: true,
    print: false,
    exportHtml: false,
    zoom: true,
    search: false,
  }),
});

export const SPECIALIST_FORMAT_DEFINITIONS = Object.freeze([
  GERBER_RENDERER_DEFINITION,
  GCODE_RENDERER_DEFINITION,
]);
