import { parseGcode } from './gcodeParser.mjs';
import { GCODE_RENDERER_DEFINITION } from './definitions.mjs';

const MAX_BYTES = 48 * 1024 * 1024;

const TOOL_COLORS = Object.freeze([
  '#ffb347',
  '#4ea1ff',
  '#7ee787',
  '#ff7b72',
  '#d2a8ff',
  '#79c0ff',
  '#ffa657',
  '#56d364',
]);

const RAPID_COLOR = 'rgba(148, 163, 184, 0.42)';
const ISO_ANGLE = Math.PI / 6;
const ISO_COS = Math.cos(ISO_ANGLE);
const ISO_SIN = Math.sin(ISO_ANGLE);

const GCODE_EXTENSIONS = Object.freeze(['gcode', 'nc', 'ngc', 'tap', 'cnc', 'gco', 'ncl']);

function styleSheet() {
  return `
.ncgc {
  --ncgc-bg: #0f141a;
  --ncgc-panel: #171e27;
  --ncgc-line: #2a3441;
  --ncgc-text: #e6edf5;
  --ncgc-muted: #93a1b3;
  --ncgc-accent: #4ea1ff;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  color: var(--ncgc-text);
  background: var(--ncgc-bg);
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.ncgc * { box-sizing: border-box; }
.ncgc-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--ncgc-line);
  background: var(--ncgc-panel);
  flex: none;
}
.ncgc-title {
  font-weight: 600;
  max-width: 40%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ncgc-meta { color: var(--ncgc-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ncgc-actions { margin-left: auto; display: flex; gap: 6px; flex: none; }
.ncgc button {
  appearance: none;
  border: 1px solid var(--ncgc-line);
  background: #1d2631;
  color: var(--ncgc-text);
  border-radius: 6px;
  padding: 5px 10px;
  font: inherit;
  cursor: pointer;
}
.ncgc button:hover { border-color: #3d4c60; }
.ncgc button[aria-pressed="true"] { border-color: var(--ncgc-accent); background: #1b3350; }
.ncgc-layers[hidden] { display: none; }
.ncgc-layers {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--ncgc-line);
  background: var(--ncgc-panel);
  color: var(--ncgc-muted);
  flex: none;
}
.ncgc-layers label { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.ncgc-layers input[type="checkbox"] { accent-color: var(--ncgc-accent); }
.ncgc-layers input[type="range"] { flex: 1; min-width: 80px; max-width: 360px; accent-color: var(--ncgc-accent); }
.ncgc-layers input[type="range"]:disabled { opacity: .35; }
.ncgc-layer-label { min-width: 110px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ncgc-main { position: relative; flex: 1; min-height: 0; }
.ncgc-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; cursor: grab; touch-action: none; }
.ncgc-canvas.is-dragging { cursor: grabbing; }
.ncgc-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 6px;
  background: rgba(15, 20, 26, .82);
  color: var(--ncgc-muted);
  text-align: center;
  padding: 24px;
  z-index: 2;
}
.ncgc-overlay.is-error { color: #ffb4b4; }
.ncgc-readout {
  position: absolute;
  left: 12px;
  bottom: 10px;
  padding: 4px 8px;
  border-radius: 6px;
  background: rgba(23, 30, 39, .78);
  border: 1px solid var(--ncgc-line);
  color: var(--ncgc-muted);
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.ncgc-legend {
  position: absolute;
  right: 12px;
  top: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  max-width: 55%;
  padding: 5px 8px;
  border-radius: 6px;
  background: rgba(23, 30, 39, .78);
  border: 1px solid var(--ncgc-line);
  color: var(--ncgc-muted);
  pointer-events: none;
}
.ncgc-swatch { display: inline-flex; align-items: center; gap: 5px; }
.ncgc-swatch i { width: 9px; height: 3px; border-radius: 2px; display: inline-block; }
`;
}

function toolColor(tool, tools) {
  if (tools.length <= 1) return TOOL_COLORS[0];
  const index = Math.max(0, tools.indexOf(tool));
  return TOOL_COLORS[index % TOOL_COLORS.length];
}

function projectPoint(viewport, x, y, z) {
  if (viewport.view !== 'iso') {
    return { x, y };
  }
  return {
    x: (x - y) * ISO_COS,
    y: (x + y) * ISO_SIN + (Number.isFinite(z) ? z : 0),
  };
}

function viewBounds(viewport) {
  const { result } = viewport;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const segment of visibleSegments(viewport)) {
    // Travel moves often go to the machine origin or a purge position; do
    // not let them shrink the actual part in the initial fit.
    if (segment.rapid) continue;
    const first = projectPoint(viewport, segment.x1, segment.y1, segment.z);
    const second = projectPoint(viewport, segment.x2, segment.y2, segment.z);
    minX = Math.min(minX, first.x, second.x);
    minY = Math.min(minY, first.y, second.y);
    maxX = Math.max(maxX, first.x, second.x);
    maxY = Math.max(maxY, first.y, second.y);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return result.bounds;
  }
  return { minX, minY, maxX, maxY };
}

function visibleSegments(viewport) {
  const filter = viewport.layerFilter;
  if (!viewport.visibleCache || viewport.visibleCache.filter !== filter) {
    viewport.visibleCache = {
      filter,
      segments: filter === null
        ? viewport.result.segments
        : viewport.result.segments.filter(segment => segment.layer === filter),
    };
  }
  return viewport.visibleCache.segments;
}

function cutZRange(viewport) {
  const filter = viewport.layerFilter;
  if (!viewport.zCache || viewport.zCache.filter !== filter) {
    let min = Infinity;
    let max = -Infinity;
    for (const segment of visibleSegments(viewport)) {
      if (segment.rapid) continue;
      if (segment.z < min) min = segment.z;
      if (segment.z > max) max = segment.z;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      min = viewport.result.bounds.minZ;
      max = viewport.result.bounds.maxZ;
    }
    viewport.zCache = { filter, min, max };
  }
  return viewport.zCache;
}

function isoBuckets(viewport) {
  const filter = viewport.layerFilter;
  if (!viewport.isoCache || viewport.isoCache.filter !== filter) {
    const { min, max } = cutZRange(viewport);
    const span = Math.max(max - min, 1e-6);
    const buckets = new Map();
    for (const segment of visibleSegments(viewport)) {
      if (segment.rapid) continue;
      const bucket = Math.min(23, Math.max(0, Math.floor(((segment.z - min) / span) * 24)));
      let list = buckets.get(bucket);
      if (!list) {
        list = [];
        buckets.set(bucket, list);
      }
      list.push(segment);
    }
    viewport.isoCache = { filter, buckets, min, max, span };
  }
  return viewport.isoCache;
}

function zColor(z, minZ, maxZ, alpha = 0.55) {
  const span = Math.max(maxZ - minZ, 1e-6);
  const t = Math.min(1, Math.max(0, (z - minZ) / span));
  const hue = 210 - 190 * t;
  return `hsla(${hue.toFixed(0)}, 85%, 62%, ${alpha})`;
}

function draw(viewport) {
  const { canvas, ctx, scale, tx, ty, result, showRapids, hover } = viewport;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width <= 0 || height <= 0) return;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const dpr = viewport.dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.save();
  ctx.translate(tx, ty);
  // G-code Y grows upwards; canvas Y grows downwards.
  ctx.scale(scale, -scale);

  const lineScale = 1 / scale;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Origin crosshair helps orient CNC programs whose work offset is (0, 0).
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1 * lineScale;
  ctx.beginPath();
  ctx.moveTo(-8 * lineScale, 0);
  ctx.lineTo(8 * lineScale, 0);
  ctx.moveTo(0, -8 * lineScale);
  ctx.lineTo(0, 8 * lineScale);
  ctx.stroke();

  const segments = visibleSegments(viewport);

  if (showRapids) {
    ctx.strokeStyle = RAPID_COLOR;
    ctx.lineWidth = 0.7 * lineScale;
    ctx.beginPath();
    let has = false;
    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i];
      if (!segment.rapid) continue;
      const first = projectPoint(viewport, segment.x1, segment.y1, segment.z);
      const second = projectPoint(viewport, segment.x2, segment.y2, segment.z);
      ctx.moveTo(first.x, first.y);
      ctx.lineTo(second.x, second.y);
      has = true;
    }
    if (has) ctx.stroke();
  }

  if (viewport.view === 'iso') {
    if (viewport.layerFilter !== null) {
      ctx.strokeStyle = '#ffb347';
      ctx.lineWidth = 1 * lineScale;
      ctx.beginPath();
      for (const segment of segments) {
        if (segment.rapid) continue;
        const first = projectPoint(viewport, segment.x1, segment.y1, segment.z);
        const second = projectPoint(viewport, segment.x2, segment.y2, segment.z);
        ctx.moveTo(first.x, first.y);
        ctx.lineTo(second.x, second.y);
      }
      ctx.stroke();
    } else {
      // Depth-shaded wireframe: draw cached Z buckets from bottom to top with
      // a blue -> orange gradient and partial alpha, so overlapping layers read
      // as volume instead of one flat silhouette.
      const cache = isoBuckets(viewport);
      const { buckets, min, max, span } = cache;
      for (let bucket = 0; bucket < 24; bucket += 1) {
        const list = buckets.get(bucket);
        if (!list) continue;
        const t = (bucket + 0.5) / 24;
        ctx.strokeStyle = zColor(min + span * t, min, max, 0.5);
        ctx.lineWidth = 0.9 * lineScale;
        ctx.beginPath();
        for (const segment of list) {
          const first = projectPoint(viewport, segment.x1, segment.y1, segment.z);
          const second = projectPoint(viewport, segment.x2, segment.y2, segment.z);
          ctx.moveTo(first.x, first.y);
          ctx.lineTo(second.x, second.y);
        }
        ctx.stroke();
      }
    }
  } else {
    const tools = result.tools;
    for (let t = 0; t < tools.length; t += 1) {
      const tool = tools[t];
      ctx.strokeStyle = toolColor(tool, tools);
      ctx.lineWidth = 1.15 * lineScale;
      ctx.beginPath();
      let has = false;
      for (let i = 0; i < segments.length; i += 1) {
        const segment = segments[i];
        if (segment.rapid || segment.tool !== tool) continue;
        const first = projectPoint(viewport, segment.x1, segment.y1, segment.z);
        const second = projectPoint(viewport, segment.x2, segment.y2, segment.z);
        ctx.moveTo(first.x, first.y);
        ctx.lineTo(second.x, second.y);
        has = true;
      }
      if (has) ctx.stroke();
    }
  }

  if (hover && hover.inside && viewport.view !== 'iso') {
    ctx.strokeStyle = 'rgba(230, 237, 245, 0.5)';
    ctx.lineWidth = 1 * lineScale;
    ctx.beginPath();
    ctx.moveTo(hover.x, hover.y - 6 * lineScale);
    ctx.lineTo(hover.x, hover.y + 6 * lineScale);
    ctx.moveTo(hover.x - 6 * lineScale, hover.y);
    ctx.lineTo(hover.x + 6 * lineScale, hover.y);
    ctx.stroke();
  }

  ctx.restore();
}

function fitView(viewport) {
  const { result, canvas } = viewport;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const { minX, maxX, minY, maxY } = viewBounds(viewport);
  if (!Number.isFinite(minX) || !Number.isFinite(minY)
    || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return;
  }
  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);
  const scale = Math.min((width * 0.9) / spanX, (height * 0.9) / spanY);
  viewport.scale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  viewport.tx = width / 2 - ((minX + maxX) / 2) * viewport.scale;
  viewport.ty = height / 2 + ((minY + maxY) / 2) * viewport.scale;
  draw(viewport);
}

function attachInteraction(viewport, stage, readout) {
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let originX = 0;
  let originY = 0;

  const toWorld = (clientX, clientY) => {
    const rect = stage.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    return {
      x: (px - viewport.tx) / viewport.scale,
      y: (viewport.ty - py) / viewport.scale,
    };
  };

  const updateReadout = (event) => {
    if (viewport.view === 'iso') {
      readout.textContent = '3D isometric';
      return;
    }
    const point = toWorld(event.clientX, event.clientY);
    readout.textContent = `X ${point.x.toFixed(2)}  Y ${point.y.toFixed(2)} mm`;
  };

  const onWheel = (event) => {
    event.preventDefault();
    const rect = stage.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const factor = Math.exp(-event.deltaY * 0.0015);
    const next = Math.min(500, Math.max(0.002, viewport.scale * factor));
    const ratio = next / viewport.scale;
    viewport.tx = px - (px - viewport.tx) * ratio;
    viewport.ty = py - (py - viewport.ty) * ratio;
    viewport.scale = next;
    draw(viewport);
    updateReadout(event);
  };

  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    dragging = true;
    startX = event.clientX;
    startY = event.clientY;
    originX = viewport.tx;
    originY = viewport.ty;
    stage.classList.add('is-dragging');
    stage.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event) => {
    if (dragging) {
      viewport.tx = originX + event.clientX - startX;
      viewport.ty = originY + event.clientY - startY;
      draw(viewport);
    }
    updateReadout(event);
  };

  const onPointerUp = () => {
    dragging = false;
    stage.classList.remove('is-dragging');
  };

  const onDoubleClick = () => {
    fitView(viewport);
  };

  const onLeave = () => {
    readout.textContent = '';
  };

  stage.addEventListener('wheel', onWheel, { passive: false });
  stage.addEventListener('pointerdown', onPointerDown);
  stage.addEventListener('pointermove', onPointerMove);
  stage.addEventListener('pointerup', onPointerUp);
  stage.addEventListener('pointercancel', onPointerUp);
  stage.addEventListener('dblclick', onDoubleClick);
  stage.addEventListener('pointerleave', onLeave);

  return () => {
    stage.removeEventListener('wheel', onWheel);
    stage.removeEventListener('pointerdown', onPointerDown);
    stage.removeEventListener('pointermove', onPointerMove);
    stage.removeEventListener('pointerup', onPointerUp);
    stage.removeEventListener('pointercancel', onPointerUp);
    stage.removeEventListener('dblclick', onDoubleClick);
    stage.removeEventListener('pointerleave', onLeave);
  };
}

export async function renderGcode(buffer, target, type, context = {}) {
  const filename = context.filename || `program.${type || 'gcode'}`;
  const root = document.createElement('div');
  root.className = 'ncgc';

  const style = document.createElement('style');
  style.textContent = styleSheet();
  root.appendChild(style);

  const head = document.createElement('div');
  head.className = 'ncgc-head';
  const title = document.createElement('span');
  title.className = 'ncgc-title';
  title.textContent = filename;
  title.title = filename;
  const meta = document.createElement('span');
  meta.className = 'ncgc-meta';
  meta.textContent = 'Parsing…';
  const actions = document.createElement('div');
  actions.className = 'ncgc-actions';

  const rapidsButton = document.createElement('button');
  rapidsButton.type = 'button';
  rapidsButton.textContent = 'Rapids';
  rapidsButton.setAttribute('aria-pressed', 'true');
  const fitButton = document.createElement('button');
  fitButton.type = 'button';
  fitButton.textContent = 'Fit';
  const viewButton = document.createElement('button');
  viewButton.type = 'button';
  viewButton.textContent = '3D';
  viewButton.setAttribute('aria-pressed', 'false');

  actions.append(fitButton, viewButton, rapidsButton);
  head.append(title, meta, actions);

  const layerBar = document.createElement('div');
  layerBar.className = 'ncgc-layers';
  layerBar.hidden = true;
  const layerToggleLabel = document.createElement('label');
  const layerToggle = document.createElement('input');
  layerToggle.type = 'checkbox';
  layerToggle.checked = true;
  layerToggleLabel.append(layerToggle, document.createTextNode('All layers'));
  const layerRange = document.createElement('input');
  layerRange.type = 'range';
  layerRange.min = '0';
  layerRange.max = '0';
  layerRange.step = '1';
  layerRange.value = '0';
  layerRange.disabled = true;
  const layerLabel = document.createElement('span');
  layerLabel.className = 'ncgc-layer-label';
  layerLabel.textContent = 'All layers';
  layerBar.append(layerToggleLabel, layerRange, layerLabel);

  const main = document.createElement('div');
  main.className = 'ncgc-main';
  const canvas = document.createElement('canvas');
  canvas.className = 'ncgc-canvas';
  const readout = document.createElement('div');
  readout.className = 'ncgc-readout';
  const legend = document.createElement('div');
  legend.className = 'ncgc-legend';
  const overlay = document.createElement('div');
  overlay.className = 'ncgc-overlay';
  overlay.textContent = 'Parsing G-code…';
  main.append(canvas, readout, legend, overlay);

  root.append(head, layerBar, main);
  target.replaceChildren(root);

  let destroyed = false;
  const detach = { value: null };
  const ctx = canvas.getContext('2d', { alpha: false });

  const viewport = {
    canvas,
    ctx,
    result: null,
    scale: 1,
    tx: 0,
    ty: 0,
    dpr: 1,
    showRapids: true,
    view: 'top',
    layerFilter: null,
    visibleCache: null,
    zCache: null,
    isoCache: null,
    hover: null,
  };

  const buildLegend = () => {
    if (!viewport.result) {
      return;
    }
    const result = viewport.result;
    legend.replaceChildren();
    const rapidItem = document.createElement('span');
    rapidItem.className = 'ncgc-swatch';
    rapidItem.innerHTML = `<i style="background:${RAPID_COLOR}"></i>rapid`;
    legend.appendChild(rapidItem);

    if (viewport.view === 'iso') {
      const item = document.createElement('span');
      item.className = 'ncgc-swatch';
      if (viewport.layerFilter !== null) {
        item.innerHTML = '<i style="background:#ffb347"></i>layer';
      } else {
        const { min, max } = cutZRange(viewport);
        item.innerHTML = '<i style="width:64px;background:linear-gradient(90deg,'
          + 'hsl(210 85% 62%),hsl(162 85% 62%),hsl(115 85% 62%),hsl(67 85% 62%),hsl(20 85% 62%))"></i>'
          + `Z ${min.toFixed(1)}–${max.toFixed(1)} mm`;
      }
      legend.appendChild(item);
    } else {
      for (const tool of result.tools) {
        const item = document.createElement('span');
        item.className = 'ncgc-swatch';
        const swatch = document.createElement('i');
        swatch.style.background = toolColor(tool, result.tools);
        const label = document.createElement('span');
        label.textContent = result.tools.length <= 1 ? 'cut' : `T${tool}`;
        item.append(swatch, label);
        legend.appendChild(item);
      }
    }

    if (result.stats.truncated) {
      const note = document.createElement('span');
      note.textContent = 'preview truncated';
      note.style.color = '#ffb4b4';
      legend.appendChild(note);
    }
  };

  const setView = (view) => {
    viewport.view = view;
    viewButton.textContent = '3D';
    viewButton.setAttribute('aria-pressed', String(view === 'iso'));
    viewButton.title = view === 'iso' ? 'Switch to top view' : 'Switch to 3D view';
    readout.textContent = view === 'iso' ? '3D isometric' : '';
    buildLegend();
  };

  const resize = (paint = true) => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    viewport.dpr = dpr;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    if (viewport.result) {
      // Keep the current centre when the viewport changes size.
      viewport.tx += (width - (viewport.lastWidth || width)) / 2;
      viewport.ty += (height - (viewport.lastHeight || height)) / 2;
      viewport.lastWidth = width;
      viewport.lastHeight = height;
      if (paint) {
        draw(viewport);
      }
    }
  };

  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(resize)
    : null;
  resizeObserver?.observe(main);
  window.addEventListener('resize', resize);

  const destroy = () => {
    destroyed = true;
    resizeObserver?.disconnect();
    window.removeEventListener('resize', resize);
    detach.value?.();
    root.remove();
  };

  try {
    if (buffer.byteLength > MAX_BYTES) {
      throw new Error(`This G-code file is larger than ${(MAX_BYTES / (1024 * 1024)).toFixed(0)} MB.`);
    }

    const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
    overlay.textContent = 'Parsing G-code…';
    // Give the browser one frame to paint the overlay before the synchronous
    // parse of a potentially large program.
    await new Promise(resolve => requestAnimationFrame(() => resolve()));

    const started = performance.now();
    const result = parseGcode(text);
    const elapsed = performance.now() - started;

    if (destroyed) {
      return { $el: root, destroy };
    }

    if (result.segments.length === 0) {
      throw new Error('No G0/G1/G2/G3 toolpath moves were found in this file.');
    }

    viewport.result = result;
    const { minX, minY, maxX, maxY } = result.bounds;
    meta.textContent = `${result.segments.length.toLocaleString('en-US')} segments · ${result.stats.arcs} arcs · ${(maxX - minX).toFixed(1)} × ${(maxY - minY).toFixed(1)} mm · ${result.layers} layers · parsed in ${elapsed.toFixed(0)} ms`;
    meta.title = `Z ${result.bounds.minZ.toFixed(2)}–${result.bounds.maxZ.toFixed(2)} mm · ${result.stats.lines.toLocaleString('en-US')} lines`;

    const bestLayer = Math.max(0, Math.floor((result.layers - 1) * 0.25));
    if (result.layers > 1) {
      layerBar.hidden = false;
      layerRange.max = String(result.layers - 1);
      layerRange.value = String(bestLayer);
      layerLabel.textContent = `All ${result.layers} layers`;
    }

    const applyLayerFilter = (syncView = false) => {
      if (layerToggle.checked) {
        viewport.layerFilter = null;
        layerRange.disabled = true;
        layerLabel.textContent = `All ${result.layers} layers`;
      } else {
        viewport.layerFilter = Number(layerRange.value);
        layerRange.disabled = false;
        const z = result.segments.find(segment => segment.layer === viewport.layerFilter)?.z;
        layerLabel.textContent = `Layer ${viewport.layerFilter + 1} / ${result.layers}`
          + (Number.isFinite(z) ? ` · Z ${z.toFixed(2)} mm` : '');
      }
      if (syncView) {
        setView(layerToggle.checked ? 'iso' : 'top');
        fitView(viewport);
      } else {
        draw(viewport);
      }
    };
    layerToggle.addEventListener('change', () => applyLayerFilter(true));
    layerRange.addEventListener('input', () => {
      layerToggle.checked = false;
      applyLayerFilter(false);
    });

    // Multi-layer programs default to the 3D view; a single-layer file stays
    // flat. Unchecking "All layers" switches to the top/single-layer view at
    // a quarter-height layer, which is usually more informative than layer 0.
    setView(result.layers > 1 ? 'iso' : 'top');

    overlay.remove();
    resize(false);
    fitView(viewport);
    viewport.lastWidth = canvas.clientWidth;
    viewport.lastHeight = canvas.clientHeight;
    detach.value = attachInteraction(viewport, canvas, readout);

    fitButton.addEventListener('click', () => fitView(viewport));
    viewButton.addEventListener('click', () => {
      setView(viewport.view === 'iso' ? 'top' : 'iso');
      fitView(viewport);
    });
    rapidsButton.addEventListener('click', () => {
      viewport.showRapids = !viewport.showRapids;
      rapidsButton.setAttribute('aria-pressed', String(viewport.showRapids));
      draw(viewport);
    });

    return {
      $el: root,
      destroy,
    };
  } catch (error) {
    overlay.className = 'ncgc-overlay is-error';
    overlay.textContent = error instanceof Error ? error.message : String(error);
    meta.textContent = 'Preview failed';
    return {
      $el: root,
      destroy,
    };
  }
}

export const gcodeRendererDefinition = GCODE_RENDERER_DEFINITION;

const gcodeRenderer = {
  id: 'nextcloud-file-viewer-gcode',
  label: 'Nextcloud G-code / CNC renderer',
  definitions: [gcodeRendererDefinition],
  handlers: [{
    rendererId: gcodeRendererDefinition.id,
    handler: renderGcode,
  }],
};

export default gcodeRenderer;
