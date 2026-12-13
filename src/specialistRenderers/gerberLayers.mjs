// Gerber/Excellon file classification shared by the Gerber specialist
// renderer and its unit tests. Rendering itself is delegated to the vendored
// tracespace browser bundles.

export const GERBER_EXTENSIONS = Object.freeze([
  'gbr', 'ger', 'gtl', 'gbl', 'gts', 'gbs', 'gto', 'gbo', 'gtp', 'gbp',
  'gm1', 'gm2', 'gml', 'gko', 'gk1', 'g1', 'g2', 'g3', 'g4', 'gl1', 'gl2',
  'pho', 'art', 'cmp', 'sol', 'stc', 'sts', 'plc', 'pls',
  'gta', 'gba', 'gdl', 'gdd',
]);

export const DRILL_EXTENSIONS = Object.freeze(['drl', 'xln', 'exc', 'ncd', 'drd']);

const GERBER_EXTENSION_SET = new Set(GERBER_EXTENSIONS);
const DRILL_EXTENSION_SET = new Set(DRILL_EXTENSIONS);

const EXTENSION_LABELS = Object.freeze({
  gbr: 'Gerber',
  ger: 'Gerber',
  gtl: 'Top copper',
  gbl: 'Bottom copper',
  gts: 'Top solder mask',
  gbs: 'Bottom solder mask',
  gto: 'Top silkscreen',
  gbo: 'Bottom silkscreen',
  gtp: 'Top paste',
  gbp: 'Bottom paste',
  gm1: 'Board outline',
  gm2: 'Board outline',
  gko: 'Board outline',
  gk1: 'Board outline',
  gml: 'Mechanical layer',
  gta: 'Top assembly',
  gba: 'Bottom assembly',
  gdl: 'Document layer',
  gdd: 'Drill drawing',
  pho: 'Gerber (photoplot)',
  art: 'Gerber (artwork)',
  cmp: 'Top copper (OrCAD)',
  sol: 'Bottom copper (OrCAD)',
  stc: 'Top silkscreen (OrCAD)',
  sts: 'Bottom silkscreen (OrCAD)',
  plc: 'Top solder mask (OrCAD)',
  pls: 'Bottom solder mask (OrCAD)',
  drl: 'Drill file',
  xln: 'Excellon drill',
  exc: 'Excellon drill',
  ncd: 'NC drill',
  drd: 'Drill data',
});

const KICAD_LAYER_PATTERNS = Object.freeze([
  [/\.f[._]cu\./i, 'top', 'copper', 'Top copper'],
  [/\.b[._]cu\./i, 'bottom', 'copper', 'Bottom copper'],
  [/\.in(\d+)[._]cu\./i, 'inner', 'copper', 'Inner copper'],
  [/\.f[._]mask\./i, 'top', 'mask', 'Top solder mask'],
  [/\.b[._]mask\./i, 'bottom', 'mask', 'Bottom solder mask'],
  [/\.f[._]silks?\./i, 'top', 'silk', 'Top silkscreen'],
  [/\.b[._]silks?\./i, 'bottom', 'silk', 'Bottom silkscreen'],
  [/\.f[._]paste\./i, 'top', 'paste', 'Top paste'],
  [/\.b[._]paste\./i, 'bottom', 'paste', 'Bottom paste'],
  [/\.edge[._]cuts\./i, null, 'outline', 'Board outline'],
]);

const EXTENSION_DESCRIPTIONS = {
  gtl: ['top', 'copper'],
  gbl: ['bottom', 'copper'],
  gts: ['top', 'mask'],
  gbs: ['bottom', 'mask'],
  gto: ['top', 'silk'],
  gbo: ['bottom', 'silk'],
  gtp: ['top', 'paste'],
  gbp: ['bottom', 'paste'],
  gm1: [null, 'outline'],
  gm2: [null, 'outline'],
  gko: [null, 'outline'],
  gk1: [null, 'outline'],
  gml: [null, 'mechanical'],
  gta: ['top', 'assembly'],
  gba: ['bottom', 'assembly'],
  gdl: [null, 'document'],
  gdd: [null, 'drill-drawing'],
  cmp: ['top', 'copper'],
  sol: ['bottom', 'copper'],
  stc: ['top', 'silk'],
  sts: ['bottom', 'silk'],
  plc: ['top', 'mask'],
  pls: ['bottom', 'mask'],
};
for (const extension of DRILL_EXTENSIONS) {
  EXTENSION_DESCRIPTIONS[extension] = [null, 'drill'];
}
Object.freeze(EXTENSION_DESCRIPTIONS);

export function extensionOf(filename) {
  const name = String(filename || '').replace(/\\/g, '/').split('/').pop();
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

export function isGerberFilename(filename) {
  return GERBER_EXTENSION_SET.has(extensionOf(filename));
}

export function isDrillFilename(filename) {
  return DRILL_EXTENSION_SET.has(extensionOf(filename));
}

export function isGerberOrDrillFilename(filename) {
  return isGerberFilename(filename) || isDrillFilename(filename);
}

export function describeLayer(filename) {
  const extension = extensionOf(filename);
  const base = {
    filename: String(filename || ''),
    extension,
    side: null,
    kind: 'gerber',
    label: EXTENSION_LABELS[extension] || (extension ? extension.toUpperCase() : 'Layer'),
    drill: isDrillFilename(filename),
  };

  if (base.drill) {
    return { ...base, kind: 'drill', label: EXTENSION_LABELS[extension] || 'Drill file' };
  }

  for (const [pattern, side, kind, label] of KICAD_LAYER_PATTERNS) {
    if (pattern.test(base.filename)) {
      return { ...base, side, kind, label };
    }
  }

  const described = EXTENSION_DESCRIPTIONS[extension];
  if (described) {
    const [side, kind] = described;
    return {
      ...base,
      side,
      kind,
      label: EXTENSION_LABELS[extension] || (side ? `${side} ${kind}` : 'Layer'),
    };
  }

  return base;
}

export function isZipBytes(bytes) {
  return bytes.length >= 4
    && bytes[0] === 0x50
    && bytes[1] === 0x4b
    && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07);
}

/**
 * Keep only files that the Gerber renderer can draw, in a deterministic order:
 * copper first, then mask/silk/paste, outline, and drills last.
 */
export function pickRenderableFiles(entries, options = {}) {
  const maxFiles = options.maxFiles ?? 60;
  const maxCharacters = options.maxCharacters ?? 48 * 1024 * 1024;

  const weight = (entry) => {
    const description = describeLayer(entry.filename);
    if (description.kind === 'drill') return 5;
    if (description.kind === 'outline') return 4;
    if (description.kind === 'copper') return 0;
    if (description.kind === 'mask') return 1;
    if (description.kind === 'silk') return 2;
    if (description.kind === 'paste') return 3;
    if (description.kind === 'assembly') return 4;
    if (description.kind === 'document') return 5;
    if (description.kind === 'drill-drawing') return 6;
    return 7;
  };

  const picked = [];
  let characters = 0;

  for (const entry of [...entries].sort((a, b) => weight(a) - weight(b) || a.filename.localeCompare(b.filename))) {
    if (picked.length >= maxFiles) break;
    if (!isGerberOrDrillFilename(entry.filename)) continue;
    if (/(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db)(\/|$)/i.test(entry.filename)) continue;
    const text = String(entry.text ?? '');
    if (!text.trim()) continue;
    if (characters + text.length > maxCharacters) continue;
    characters += text.length;
    picked.push({
      filename: entry.filename,
      text,
      ...describeLayer(entry.filename),
    });
  }

  return picked;
}
