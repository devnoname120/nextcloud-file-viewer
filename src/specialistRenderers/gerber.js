import {
  describeLayer,
  isGerberOrDrillFilename,
  isZipBytes,
  pickRenderableFiles,
} from './gerberLayers.mjs';

export { isGerberOrDrillFilename };
import { GERBER_RENDERER_DEFINITION, GERBER_RUNTIME_DEFINITION } from './definitions.mjs';

const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_SINGLE_BYTES = 48 * 1024 * 1024;

const STACKUP_SCRIPT = '../vendor/gerber/pcb-stackup.min.js';
const SINGLE_SCRIPT = '../vendor/gerber/gerber-to-svg.min.js';

const LAYER_COLORS = Object.freeze({
  copper: '#d08a2f',
  mask: '#2f8f57',
  silk: '#f2f2f2',
  paste: '#b9b9b9',
  outline: '#e8e8e8',
  drill: '#8fd3ff',
  assembly: '#8ab4f8',
  document: '#c9d6e5',
  'drill-drawing': '#8fd3ff',
  mechanical: '#b9b9b9',
  gerber: '#d08a2f',
});

let stackupPromise = null;
let singlePromise = null;

function loadClassicScript(relativePath, globalName) {
  return new Promise((resolve, reject) => {
    if (window[globalName]) {
      resolve(window[globalName]);
      return;
    }
    const script = document.createElement('script');
    script.src = new URL(relativePath, import.meta.url).href;
    script.async = true;
    script.onload = () => {
      if (window[globalName]) {
        resolve(window[globalName]);
      } else {
        reject(new Error(`Renderer dependency did not expose ${globalName}.`));
      }
    };
    script.onerror = () => reject(new Error(`Unable to load ${relativePath}.`));
    document.head.appendChild(script);
  });
}

function loadPcbStackup() {
  stackupPromise ??= loadClassicScript(STACKUP_SCRIPT, 'pcbStackup').catch((error) => {
    stackupPromise = null;
    throw error;
  });
  return stackupPromise;
}

function loadGerberToSvg() {
  singlePromise ??= loadClassicScript(SINGLE_SCRIPT, 'gerberToSvg').catch((error) => {
    singlePromise = null;
    throw error;
  });
  return singlePromise;
}

function decodeText(buffer) {
  return new TextDecoder('utf-8', { fatal: false }).decode(buffer);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function hasArea(viewBox) {
  if (!viewBox) return false;
  const values = Array.isArray(viewBox)
    ? viewBox
    : String(viewBox).trim().split(/[\s,]+/).map(Number);
  return values.length === 4 && Number.isFinite(values[2]) && Number.isFinite(values[3])
    && values[2] > 0 && values[3] > 0;
}

async function readContainer(buffer, filename) {
  const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 8));
  if (!isZipBytes(head)) {
    if (buffer.byteLength > MAX_SINGLE_BYTES) {
      throw new Error(`This Gerber file is larger than ${formatBytes(MAX_SINGLE_BYTES)}.`);
    }
    return [{ filename, text: decodeText(buffer), ...describeLayer(filename) }];
  }

  if (buffer.byteLength > MAX_ARCHIVE_BYTES) {
    throw new Error(`This board archive is larger than ${formatBytes(MAX_ARCHIVE_BYTES)}.`);
  }

  let zip;
  try {
    // Loaded on demand so ordinary zips only pay for the small Gerber module
    // (needed for nested previews), not for the unzip dependency.
    const { default: JSZip } = await import('jszip');
    zip = await JSZip.loadAsync(buffer);
  } catch (error) {
    throw new Error(`Unable to read this zip: ${error instanceof Error ? error.message : String(error)}`);
  }

  const entries = [];
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name].dir || !isGerberOrDrillFilename(name)) continue;
    try {
      entries.push({ filename: name, text: await zip.files[name].async('string') });
    } catch {
      // Ignore an unreadable member instead of failing the whole board.
    }
  }
  return pickRenderableFiles(entries);
}

async function renderStackup(files) {
  const pcbStackup = await loadPcbStackup();
  const id = `ncg${Math.random().toString(36).slice(2, 10)}`;
  const layers = files.map(file => ({ filename: file.filename, gerber: file.text }));

  for (const options of [{ id }, { id, maskWithOutline: false }]) {
    try {
      const result = await pcbStackup(layers, options);
      if (result?.top?.svg && hasArea(result.top.viewBox)) {
        return result;
      }
    } catch {
      // A missing board outline is common; retry without mask clipping.
    }
  }
  return null;
}

async function renderSingleSvg(file) {
  const gerberToSvg = await loadGerberToSvg();
  return new Promise((resolve, reject) => {
    let converter;
    try {
      converter = gerberToSvg(file.text, {
        id: `ncg${Math.random().toString(36).slice(2, 10)}`,
        filetype: file.drill ? 'drill' : 'gerber',
        attributes: { width: '100%', height: '100%' },
      });
    } catch (error) {
      reject(error);
      return;
    }

    const chunks = [];
    converter.on('data', (chunk) => {
      chunks.push(typeof chunk === 'string' ? chunk : new TextDecoder('utf-8').decode(chunk));
    });
    converter.on('error', reject);
    converter.on('end', () => resolve(chunks.join('')));
  });
}

function sanitizeSvgElement(root) {
  const forbidden = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed']);
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  const remove = [];

  while (walker.nextNode()) {
    const element = walker.currentNode;
    if (forbidden.has(element.nodeName.toLowerCase())) {
      remove.push(element);
      continue;
    }
    for (const attribute of [...element.attributes]) {
      if (/^on/i.test(attribute.name)) {
        element.removeAttribute(attribute.name);
        continue;
      }
      if ((attribute.name === 'href' || attribute.name === 'xlink:href')
        && /^\s*(javascript:|data:text\/html)/i.test(attribute.value)) {
        element.removeAttribute(attribute.name);
      }
    }
  }

  for (const element of remove) {
    element.remove();
  }
  return root;
}

function parseSvgMarkup(markup) {
  const documentNode = new DOMParser().parseFromString(String(markup), 'image/svg+xml');
  const root = documentNode.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg' || documentNode.querySelector('parsererror')) {
    throw new Error('The Gerber parser produced invalid SVG output.');
  }
  sanitizeSvgElement(root);
  return document.importNode(root, true);
}

function styleSheet() {
  return `
.ncgv {
  --ncgv-bg: #11161d;
  --ncgv-panel: #171e27;
  --ncgv-line: #2a3441;
  --ncgv-text: #e6edf5;
  --ncgv-muted: #93a1b3;
  --ncgv-accent: #4ea1ff;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  color: var(--ncgv-text);
  background: var(--ncgv-bg);
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.ncgv * { box-sizing: border-box; }
.ncgv-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--ncgv-line);
  background: var(--ncgv-panel);
  flex: none;
}
.ncgv-title {
  font-weight: 600;
  max-width: 42%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ncgv-meta { color: var(--ncgv-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ncgv-actions { margin-left: auto; display: flex; gap: 6px; flex: none; }
.ncgv button {
  appearance: none;
  border: 1px solid var(--ncgv-line);
  background: #1d2631;
  color: var(--ncgv-text);
  border-radius: 6px;
  padding: 5px 10px;
  font: inherit;
  cursor: pointer;
}
.ncgv button:hover { border-color: #3d4c60; }
.ncgv button[aria-pressed="true"] { border-color: var(--ncgv-accent); background: #1b3350; }
.ncgv-main { display: flex; flex: 1; min-height: 0; }
.ncgv-side {
  width: 196px;
  flex: none;
  border-right: 1px solid var(--ncgv-line);
  background: var(--ncgv-panel);
  overflow: auto;
  padding: 8px;
}
.ncgv-side h2 {
  margin: 4px 6px 8px;
  font-size: 11px;
  letter-spacing: .08em;
  text-transform: uppercase;
  color: var(--ncgv-muted);
}
.ncgv-layer {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 5px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ncgv-text);
  text-align: left;
  font: inherit;
  cursor: pointer;
}
.ncgv-layer:hover { background: #202a36; }
.ncgv-layer.is-active { background: #1b3350; }
.ncgv-layer input { accent-color: var(--ncgv-accent); }
.ncgv-layer-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ncgv-dot { font-size: 10px; }
.ncgv-stage {
  position: relative;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  background: radial-gradient(circle at 50% 42%, #1a2330 0%, #0d1218 70%);
  touch-action: none;
  cursor: grab;
}
.ncgv-stage.is-dragging { cursor: grabbing; }
.ncgv-transform {
  position: absolute;
  inset: 0;
  transform-origin: 0 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #d08a2f;
}
.ncgv-transform > svg { width: 100%; height: 100%; display: block; }
.ncgv-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  text-align: center;
  color: var(--ncgv-muted);
  background: rgba(17, 22, 29, .82);
}
.ncgv-overlay.is-error { color: #ffb4b4; }
.ncgv-note {
  position: absolute;
  left: 12px;
  bottom: 10px;
  color: var(--ncgv-muted);
  font-size: 11px;
  pointer-events: none;
}
`;
}

function groupLabel(id) {
  const match = /_(top|bottom)_(.+)$/i.exec(id);
  const key = match ? match[2].toLowerCase() : '';
  if (key.startsWith('copper')) return 'Copper';
  if (key.startsWith('silkscreen')) return 'Silkscreen';
  if (key.startsWith('soldermask')) return 'Solder mask';
  if (key.startsWith('paste')) return 'Paste';
  if (key.startsWith('drill')) return 'Drill';
  if (key.startsWith('outline')) return 'Board outline';
  if (key.startsWith('fr4')) return 'Substrate';
  return id;
}

function attachPanZoom(stage, transform) {
  let scale = 1;
  let x = 0;
  let y = 0;

  const apply = () => {
    transform.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  };

  const fit = () => {
    scale = 1;
    x = 0;
    y = 0;
    apply();
  };

  const zoomBy = (factor, originX, originY) => {
    const next = Math.min(400, Math.max(0.02, scale * factor));
    const ratio = next / scale;
    x = originX - (originX - x) * ratio;
    y = originY - (originY - y) * ratio;
    scale = next;
    apply();
  };

  const onWheel = (event) => {
    event.preventDefault();
    const rect = stage.getBoundingClientRect();
    zoomBy(Math.exp(-event.deltaY * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
  };

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let originX = 0;
  let originY = 0;

  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    dragging = true;
    startX = event.clientX;
    startY = event.clientY;
    originX = x;
    originY = y;
    stage.classList.add('is-dragging');
    stage.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event) => {
    if (!dragging) return;
    x = originX + event.clientX - startX;
    y = originY + event.clientY - startY;
    apply();
  };

  const onPointerUp = () => {
    dragging = false;
    stage.classList.remove('is-dragging');
  };

  const onDoubleClick = () => fit();

  stage.addEventListener('wheel', onWheel, { passive: false });
  stage.addEventListener('pointerdown', onPointerDown);
  stage.addEventListener('pointermove', onPointerMove);
  stage.addEventListener('pointerup', onPointerUp);
  stage.addEventListener('pointercancel', onPointerUp);
  stage.addEventListener('dblclick', onDoubleClick);

  return {
    fit,
    zoomIn: () => zoomBy(1.35, stage.clientWidth / 2, stage.clientHeight / 2),
    zoomOut: () => zoomBy(1 / 1.35, stage.clientWidth / 2, stage.clientHeight / 2),
    destroy() {
      stage.removeEventListener('wheel', onWheel);
      stage.removeEventListener('pointerdown', onPointerDown);
      stage.removeEventListener('pointermove', onPointerMove);
      stage.removeEventListener('pointerup', onPointerUp);
      stage.removeEventListener('pointercancel', onPointerUp);
      stage.removeEventListener('dblclick', onDoubleClick);
    },
  };
}

export async function renderGerber(buffer, target, type, context = {}) {
  const filename = context.filename || `board.${type || 'gbr'}`;

  const root = document.createElement('div');
  root.className = 'ncgv';
  const style = document.createElement('style');
  style.textContent = styleSheet();
  root.appendChild(style);

  const head = document.createElement('div');
  head.className = 'ncgv-head';
  const title = document.createElement('span');
  title.className = 'ncgv-title';
  title.textContent = filename;
  title.title = filename;
  const meta = document.createElement('span');
  meta.className = 'ncgv-meta';
  meta.textContent = 'Reading…';
  const actions = document.createElement('div');
  actions.className = 'ncgv-actions';

  const button = (text, titleText) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    if (titleText) element.title = titleText;
    return element;
  };

  const zoomOutButton = button('−', 'Zoom out');
  const zoomInButton = button('+', 'Zoom in');
  const fitButton = button('Fit');
  const topButton = button('Top');
  const bottomButton = button('Bottom');
  topButton.style.display = 'none';
  bottomButton.style.display = 'none';
  topButton.setAttribute('aria-pressed', 'true');
  bottomButton.setAttribute('aria-pressed', 'false');
  actions.append(zoomOutButton, zoomInButton, fitButton, topButton, bottomButton);
  head.append(title, meta, actions);

  const main = document.createElement('div');
  main.className = 'ncgv-main';
  const side = document.createElement('aside');
  side.className = 'ncgv-side';
  side.style.display = 'none';
  const stage = document.createElement('div');
  stage.className = 'ncgv-stage';
  const transform = document.createElement('div');
  transform.className = 'ncgv-transform';
  stage.appendChild(transform);
  const overlay = document.createElement('div');
  overlay.className = 'ncgv-overlay';
  overlay.textContent = 'Reading Gerber…';
  stage.appendChild(overlay);
  main.append(side, stage);
  root.append(head, main);
  target.replaceChildren(root);

  const panZoom = attachPanZoom(stage, transform);
  fitButton.addEventListener('click', () => panZoom.fit());
  zoomInButton.addEventListener('click', () => panZoom.zoomIn());
  zoomOutButton.addEventListener('click', () => panZoom.zoomOut());

  let destroyed = false;
  let currentSide = 'top';
  let stackup = null;
  let layerSvgs = [];

  const destroy = () => {
    destroyed = true;
    panZoom.destroy();
    root.remove();
  };

  const mount = (svgSource, color) => {
    transform.replaceChildren();
    if (color) transform.style.color = color;
    if (!svgSource) return;
    const svg = typeof svgSource === 'string' ? parseSvgMarkup(svgSource) : svgSource;
    transform.appendChild(svg);
    overlay.remove();
    panZoom.fit();
  };

  const emptyMessage = (message) => {
    overlay.className = 'ncgv-overlay';
    overlay.textContent = message;
    overlay.style.display = 'flex';
  };

  const renderStackupPanel = () => {
    side.replaceChildren();
    const heading = document.createElement('h2');
    heading.textContent = `${currentSide === 'bottom' ? 'Bottom' : 'Top'} layers`;
    side.appendChild(heading);

    const svg = transform.querySelector('svg');
    if (!svg) {
      side.append(document.createTextNode('No layers'));
      return;
    }

    const groups = [...svg.querySelectorAll('g[id]')].filter((group) => {
      const id = group.getAttribute('id') || '';
      return /_(top|bottom)_/i.test(id) && !/_(top|bottom)_(fr4|outline)$/i.test(id);
    });
    if (groups.length === 0) {
      side.append(document.createTextNode('Combined layer'));
      return;
    }

    for (const group of groups) {
      const id = group.getAttribute('id') || '';
      const row = document.createElement('label');
      row.className = 'ncgv-layer';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = true;
      input.addEventListener('change', () => {
        group.style.display = input.checked ? '' : 'none';
      });
      const label = document.createElement('span');
      label.className = 'ncgv-layer-label';
      label.textContent = groupLabel(id);
      row.append(input, label);
      side.appendChild(row);
    }
  };

  const showStackupSide = (sideName) => {
    currentSide = sideName;
    topButton.setAttribute('aria-pressed', String(sideName === 'top'));
    bottomButton.setAttribute('aria-pressed', String(sideName === 'bottom'));
    const svg = stackup?.[sideName]?.svg;
    if (!svg) {
      mount(null);
      emptyMessage('This side has no rendered layers.');
      return;
    }
    mount(svg, '');
    renderStackupPanel();
  };

  const renderLayerList = (files) => {
    side.replaceChildren();
    side.style.display = '';
    const heading = document.createElement('h2');
    heading.textContent = 'Layers';
    side.appendChild(heading);

    let active = 0;
    const rows = [];
    const show = async (index) => {
      active = index;
      rows.forEach((row, rowIndex) => row.classList.toggle('is-active', rowIndex === index));
      const file = files[index];
      try {
        if (!layerSvgs[index]) {
          layerSvgs[index] = parseSvgMarkup(await renderSingleSvg(file));
        }
        mount(layerSvgs[index], LAYER_COLORS[file.kind] || LAYER_COLORS.gerber);
      } catch (error) {
        mount(null);
        emptyMessage(error instanceof Error ? error.message : String(error));
      }
    };

    files.forEach((file, index) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'ncgv-layer';
      const dot = document.createElement('span');
      dot.className = 'ncgv-dot';
      dot.textContent = '●';
      dot.style.color = LAYER_COLORS[file.kind] || LAYER_COLORS.gerber;
      const label = document.createElement('span');
      label.className = 'ncgv-layer-label';
      label.textContent = file.label || file.filename;
      label.title = file.filename;
      row.append(dot, label);
      row.addEventListener('click', () => show(index));
      rows.push(row);
      side.appendChild(row);
    });

    show(0);
  };

  try {
    const files = await readContainer(buffer, filename);
    if (destroyed) return { $el: root, destroy };

    if (files.length === 0) {
      throw new Error('No Gerber or Excellon drill files were found in this file.');
    }

    if (files.length === 1) {
      const file = files[0];
      const markup = await renderSingleSvg(file);
      if (destroyed) return { $el: root, destroy };
      const svg = parseSvgMarkup(markup);
      const viewBox = svg.getAttribute('viewBox') || '';
      const drawable = svg.querySelectorAll('path,use,rect,circle,line,polygon,polyline').length;
      meta.textContent = `${file.label} · ${formatBytes(buffer.byteLength)}`;
      if (drawable === 0 || !viewBox || /^0 0 0 0$/.test(viewBox.trim())) {
        if (/%FS|%MO|^G04/im.test(file.text)) {
          mount(null);
          emptyMessage('This layer is empty (no drawable objects).');
          meta.textContent = `${file.label} · empty layer`;
          return { $el: root, destroy };
        }
        throw new Error('The Gerber parser did not find any drawable objects in this file.');
      }
      mount(svg, LAYER_COLORS[file.kind] || LAYER_COLORS.gerber);
      return { $el: root, destroy };
    }

    meta.textContent = `${files.length} layers · composing…`;
    stackup = await renderStackup(files);
    if (destroyed) return { $el: root, destroy };

    if (stackup) {
      topButton.style.display = '';
      bottomButton.style.display = '';
      side.style.display = '';
      const viewBox = stackup.top.viewBox || [];
      const width = (viewBox[2] / 1000).toFixed(1);
      const height = (viewBox[3] / 1000).toFixed(1);
      meta.textContent = `${files.length} layers · ${width} × ${height} mm`;
      topButton.addEventListener('click', () => showStackupSide('top'));
      bottomButton.addEventListener('click', () => showStackupSide('bottom'));
      showStackupSide('top');
    } else {
      meta.textContent = `${files.length} layers · stackup failed, showing layers`;
      renderLayerList(files);
    }

    const note = document.createElement('div');
    note.className = 'ncgv-note';
    note.textContent = stackup
      ? 'Drag to pan · wheel to zoom · toggle layers at left'
      : 'Drag to pan · wheel to zoom · pick a layer at left';
    stage.appendChild(note);

    return { $el: root, destroy };
  } catch (error) {
    overlay.className = 'ncgv-overlay is-error';
    overlay.textContent = error instanceof Error ? error.message : String(error);
    meta.textContent = 'Preview failed';
    return { $el: root, destroy };
  }
}

export const gerberRendererDefinition = GERBER_RUNTIME_DEFINITION;

const gerberRenderer = {
  id: 'nextcloud-file-viewer-gerber',
  label: 'Nextcloud Gerber / PCB renderer',
  definitions: [GERBER_RUNTIME_DEFINITION],
  handlers: [{
    rendererId: GERBER_RUNTIME_DEFINITION.id,
    handler: renderGerber,
  }],
};

export default gerberRenderer;
