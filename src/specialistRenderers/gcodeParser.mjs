// G-code parser for the Nextcloud Universal File Viewer specialist renderer.
//
// This intentionally does not use three.js' GCodeLoader: that loader ignores
// G2/G3 arcs (its arc branch is empty and does not advance the machine
// position), so CNC programs that use arcs render as broken polylines.
//
// The parser is deliberately small and dependency-free. It supports the common
// CNC and 3D-printer dialect subset:
//   G0/G1/G2/G3, G17/G18/G19 (arc plane is reported, XY is plotted),
//   G20/G21, G90/G91, G90.1/G91.1, G92, G28, M3/M4/M5, M6, T, F, S.
// Unknown commands are ignored instead of failing the whole preview.

export const MM_PER_INCH = 25.4;

const DEFAULT_MAX_SEGMENTS = 800000;
const ARC_STEP_RADIANS = Math.PI / 36;

const COORD_LETTERS = new Set(['X', 'Y', 'Z', 'I', 'J', 'K', 'R']);

function isClose(a, b, epsilon = 1e-9) {
  return Math.abs(a - b) <= epsilon;
}

function normalizeSweep(sweep, clockwise) {
  const twoPi = Math.PI * 2;
  let value = sweep;
  if (clockwise) {
    while (value > 0) value -= twoPi;
    while (value <= -twoPi) value += twoPi;
    return value === 0 ? -twoPi : value;
  }
  while (value < 0) value += twoPi;
  while (value >= twoPi) value -= twoPi;
  return value === 0 ? twoPi : value;
}

function arcCenterFromRadius(sx, sy, tx, ty, radius, clockwise) {
  const dx = tx - sx;
  const dy = ty - sy;
  const distance = Math.hypot(dx, dy);
  if (distance === 0) return null;

  const r = Math.max(Math.abs(radius), distance / 2);
  const hSquared = r * r - (distance * distance) / 4;
  const h = Math.sqrt(Math.max(0, hSquared));
  const mx = (sx + tx) / 2;
  const my = (sy + ty) / 2;
  const ux = -dy / distance;
  const uy = dx / distance;

  const candidates = [
    { cx: mx + ux * h, cy: my + uy * h },
    { cx: mx - ux * h, cy: my - uy * h },
  ];

  const major = radius < 0;
  let best = null;
  for (const candidate of candidates) {
    const startAngle = Math.atan2(sy - candidate.cy, sx - candidate.cx);
    const endAngle = Math.atan2(ty - candidate.cy, tx - candidate.cx);
    const sweep = normalizeSweep(endAngle - startAngle, clockwise);
    const isMajor = Math.abs(sweep) > Math.PI + 1e-6;
    if (isMajor !== major && Math.abs(Math.abs(sweep) - Math.PI) > 1e-6) continue;
    if (!best || Math.abs(Math.abs(sweep) - (major ? Math.PI * 1.5 : Math.PI / 2))
      < Math.abs(Math.abs(best.sweep) - (major ? Math.PI * 1.5 : Math.PI / 2))) {
      best = { ...candidate, sweep };
    }
  }

  if (best) return best;

  const candidate = candidates[0];
  const startAngle = Math.atan2(sy - candidate.cy, sx - candidate.cx);
  const endAngle = Math.atan2(ty - candidate.cy, tx - candidate.cx);
  return { ...candidate, sweep: normalizeSweep(endAngle - startAngle, clockwise) };
}

/**
 * @param {string} text
 * @param {{maxSegments?: number}} [options]
 */
export function parseGcode(text, options = {}) {
  const maxSegments = options.maxSegments ?? DEFAULT_MAX_SEGMENTS;
  const segments = [];

  let scale = 1; // current units expressed in millimetres
  let absolute = true;
  let motion = 1;
  let arcAbsoluteCenter = false;
  let plane = 'XY';
  let x = 0;
  let y = 0;
  let z = 0;
  let tool = 0;
  let pendingTool = null;
  let spindle = false;
  let feed = 0;
  let layer = -1;
  let lastCutZ = null;

  let lineCount = 0;
  let moveCount = 0;
  let rapidCount = 0;
  let arcCount = 0;
  let truncated = false;

  const tools = new Set([0]);
  const layers = new Set();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  function emit(x1, y1, z1, x2, y2, z2, rapid) {
    if (segments.length >= maxSegments) {
      truncated = true;
      return;
    }
    if (!Number.isFinite(x1) || !Number.isFinite(y1)
      || !Number.isFinite(x2) || !Number.isFinite(y2)) {
      return;
    }
    // A move that changes neither XY nor Z (for example an extrusion-only
    // move, or a redundant G0 to the current point) has nothing to draw.
    if (Math.abs(x2 - x1) < 1e-9 && Math.abs(y2 - y1) < 1e-9 && Math.abs(z2 - z1) < 1e-9) {
      return;
    }

    const isCut = !rapid;
    if (isCut && (lastCutZ === null || !isClose(z2, lastCutZ, 1e-6))) {
      lastCutZ = z2;
      layer += 1;
      layers.add(layer);
    }

    segments.push({
      x1,
      y1,
      x2,
      y2,
      z: z2,
      rapid,
      tool,
      layer,
    });

    if (x1 < minX) minX = x1;
    if (x1 > maxX) maxX = x1;
    if (y1 < minY) minY = y1;
    if (y1 > maxY) maxY = y1;
    if (x2 < minX) minX = x2;
    if (x2 > maxX) maxX = x2;
    if (y2 < minY) minY = y2;
    if (y2 > maxY) maxY = y2;
    if (z1 < minZ) minZ = z1;
    if (z1 > maxZ) maxZ = z1;
    if (z2 < minZ) minZ = z2;
    if (z2 > maxZ) maxZ = z2;

    if (rapid) rapidCount += 1;
  }

  function emitArc(sx, sy, sz, tx, ty, tz, clockwise, centerX, centerY, fullCircle) {
    const radius = Math.hypot(sx - centerX, sy - centerY);
    if (!Number.isFinite(radius) || radius <= 0) return;

    const startAngle = Math.atan2(sy - centerY, sx - centerX);
    const endAngle = Math.atan2(ty - centerY, tx - centerX);
    const sweep = fullCircle
      ? (clockwise ? -Math.PI * 2 : Math.PI * 2)
      : normalizeSweep(endAngle - startAngle, clockwise);

    const steps = Math.max(8, Math.ceil(Math.abs(sweep) / ARC_STEP_RADIANS));
    let previousX = sx;
    let previousY = sy;
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      const angle = startAngle + sweep * t;
      const nextX = centerX + Math.cos(angle) * radius;
      const nextY = centerY + Math.sin(angle) * radius;
      const nextZ = sz + (tz - sz) * t;
      emit(previousX, previousY, sz, nextX, nextY, nextZ, false);
      previousX = nextX;
      previousY = nextY;
    }
    arcCount += 1;
  }

  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const lines = source.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    if (truncated) break;
    lineCount += 1;

    let line = lines[index];
    const semicolon = line.indexOf(';');
    if (semicolon >= 0) line = line.slice(0, semicolon);
    line = line.replace(/\([^)]*\)/g, ' ').replace(/\*\d+\s*$/, '').trim();
    if (!line) continue;

    const words = [];
    const wordPattern = /([A-Za-z])\s*([+-]?(?:\d+\.?\d*|\.\d+))/g;
    let match;
    while ((match = wordPattern.exec(line)) !== null) {
      words.push([match[1].toUpperCase(), Number.parseFloat(match[2])]);
    }
    if (words.length === 0) continue;

    let lineMotion = null;
    let lineHasM = false;
    let lineHasToolChange = false;
    let lineTool = null;
    let isHome = false;
    let isSetPosition = false;
    const values = new Map();

    for (const [letter, value] of words) {
      if (letter === 'G') {
        if (isClose(value, 0)) lineMotion = 0;
        else if (isClose(value, 1)) lineMotion = 1;
        else if (isClose(value, 2)) lineMotion = 2;
        else if (isClose(value, 3)) lineMotion = 3;
        else if (isClose(value, 20)) scale = MM_PER_INCH;
        else if (isClose(value, 21)) scale = 1;
        else if (isClose(value, 90)) absolute = true;
        else if (isClose(value, 91)) absolute = false;
        else if (isClose(value, 90.1)) arcAbsoluteCenter = true;
        else if (isClose(value, 91.1)) arcAbsoluteCenter = false;
        else if (isClose(value, 17)) plane = 'XY';
        else if (isClose(value, 18)) plane = 'ZX';
        else if (isClose(value, 19)) plane = 'YZ';
        else if (isClose(value, 28)) isHome = true;
        else if (isClose(value, 92)) isSetPosition = true;
      } else if (letter === 'M') {
        lineHasM = true;
        if (isClose(value, 3) || isClose(value, 4)) spindle = true;
        else if (isClose(value, 5)) spindle = false;
        else if (isClose(value, 6)) {
          lineHasToolChange = true;
        }
      } else if (letter === 'T') {
        lineTool = Math.round(value);
      } else if (letter === 'F') {
        feed = value * scale;
      } else if (COORD_LETTERS.has(letter)) {
        values.set(letter, value);
      }
    }

    if (lineMotion !== null) motion = lineMotion;

    // T on an M-code line is usually a parameter (M204 T1250 = acceleration,
    // M104 T0 = heater), not a tool change. Only standalone T words or M6
    // lines change the active tool.
    if (lineTool !== null && (!lineHasM || lineHasToolChange)) {
      pendingTool = lineTool;
      tool = lineTool;
      tools.add(tool);
    }
    if (lineHasToolChange) {
      if (pendingTool !== null) tool = pendingTool;
      tools.add(tool);
    }

    // M-codes often carry axis letters as parameters, not motion:
    // M201 X4000 Y4000 Z400 (max acceleration), M203 (max feed), M92 (steps).
    // A modal G1 must not turn those into a machine move.
    if (lineHasM && lineMotion === null && !isSetPosition && !isHome) {
      continue;
    }

    if (isSetPosition) {
      if (values.has('X')) x = values.get('X') * scale;
      if (values.has('Y')) y = values.get('Y') * scale;
      if (values.has('Z')) z = values.get('Z') * scale;
      continue;
    }

    const hasAxis = values.has('X') || values.has('Y') || values.has('Z');
    const hasArcWords = values.has('I') || values.has('J') || values.has('R');

    if (isHome && !hasAxis) {
      // G28 without axes homes all axes. Show it as one rapid move to the
      // machine origin so the travel is visible instead of silently teleporting.
      emit(x, y, z, 0, 0, 0, true);
      x = 0;
      y = 0;
      z = 0;
      moveCount += 1;
      continue;
    }

    if (!hasAxis && !(hasArcWords && (motion === 2 || motion === 3))) {
      continue;
    }

    const nextX = values.has('X') ? (absolute ? values.get('X') * scale : x + values.get('X') * scale) : x;
    const nextY = values.has('Y') ? (absolute ? values.get('Y') * scale : y + values.get('Y') * scale) : y;
    const nextZ = values.has('Z') ? (absolute ? values.get('Z') * scale : z + values.get('Z') * scale) : z;

    if (motion === 2 || motion === 3) {
      const clockwise = motion === 2;
      let centerX;
      let centerY;

      if (values.has('R') && !values.has('I') && !values.has('J')) {
        const center = arcCenterFromRadius(x, y, nextX, nextY, values.get('R') * scale, clockwise);
        if (center) {
          centerX = center.cx;
          centerY = center.cy;
        }
      } else {
        const i = values.has('I') ? values.get('I') * scale : 0;
        const j = values.has('J') ? values.get('J') * scale : 0;
        centerX = arcAbsoluteCenter ? i : x + i;
        centerY = arcAbsoluteCenter ? j : y + j;
      }

      if (Number.isFinite(centerX) && Number.isFinite(centerY)) {
        const fullCircle = isClose(nextX, x, 1e-6) && isClose(nextY, y, 1e-6)
          && (values.has('I') || values.has('J'));
        emitArc(x, y, z, nextX, nextY, nextZ, clockwise, centerX, centerY, fullCircle);
      }
    } else if (motion === 0 || motion === 1) {
      emit(x, y, z, nextX, nextY, nextZ, motion === 0);
      moveCount += 1;
    }

    x = nextX;
    y = nextY;
    z = nextZ;
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }
  if (!Number.isFinite(minZ)) {
    minZ = 0;
    maxZ = 0;
  }

  return {
    segments,
    bounds: { minX, minY, maxX, maxY, minZ, maxZ },
    tools: [...tools].sort((a, b) => a - b),
    layers: layers.size,
    stats: {
      lines: lineCount,
      moves: moveCount,
      arcs: arcCount,
      rapids: rapidCount,
      segments: segments.length,
      truncated,
      plane,
      absolute,
      units: scale === MM_PER_INCH ? 'inch' : 'mm',
      feed,
      spindle,
      layers: layers.size,
    },
  };
}
