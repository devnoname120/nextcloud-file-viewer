import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  createZipBuffer,
  loadFileIntoSandbox,
  mountSandboxedFrame,
  startStaticServer,
  waitForDeepText,
} from './helpers.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server;

test.beforeAll(async () => {
  server = await startStaticServer(rootDir);
});

test.afterAll(async () => {
  await server?.close();
});

const GERBER_TOP = `%FSLAX46Y46*%
%MOMM*%
%ADD10C,0.35*%
%ADD11R,1.200X0.800*%
G01*
D10*
X0Y0D02*
X40000000Y0D01*
X40000000Y30000000D01*
X0Y30000000D01*
X0Y0D01*
D11*
X10000000Y15000000D03*
X20000000Y15000000D03*
X30000000Y15000000D03*
M02*
`;

const DRILL = `M48
FMAT,2
METRIC,TZ
T1C0.800
%
G90
G05
T1
X005000Y005000
X035000Y025000
M30
`;

const GCODE = `; manufacturing preview fixture
G21
G90
G0 Z2
G0 X0 Y0
G1 Z-0.5 F300
G1 X20 Y0
G2 X30 Y10 I10 J0
G3 X40 Y0 I10 J0
G1 X40 Y20
G1 X0 Y20
G0 Z2
M30
`;

async function waitForDeepSelector(frame, selector, timeout = 30000) {
  await frame.waitForFunction((target) => {
    const found = [];
    const walk = (root) => {
      if (root.querySelectorAll) found.push(...root.querySelectorAll(target));
      for (const element of root.querySelectorAll ? root.querySelectorAll('*') : []) {
        if (element.shadowRoot) walk(element.shadowRoot);
      }
    };
    walk(document);
    return found.length > 0;
  }, selector, { timeout });
}

test('renders a single Gerber layer with the specialist renderer', async ({ page }) => {
  const channel = `manufacturing-gerber-${Date.now()}`;
  const frame = await mountSandboxedFrame(page, server, channel);

  await loadFileIntoSandbox(page, channel, {
    filename: 'board-F_Cu.gbr',
    mime: 'application/vnd.gerber',
    text: GERBER_TOP,
  });

  await waitForDeepSelector(frame, '.ncgv-transform svg');

  const info = await frame.evaluate(() => {
    const walk = (root) => {
      const direct = root.querySelector ? root.querySelector('.ncgv-transform svg') : null;
      if (direct) return direct;
      for (const element of root.querySelectorAll ? root.querySelectorAll('*') : []) {
        if (element.shadowRoot) {
          const nested = walk(element.shadowRoot);
          if (nested) return nested;
        }
      }
      return null;
    };
    const svg = walk(document);
    return {
      viewBox: svg?.getAttribute('viewBox') || '',
      shapes: svg ? svg.querySelectorAll('path,use,rect,circle').length : 0,
      errors: document.body.innerText.includes('preview failed'),
    };
  });

  expect(info.shapes).toBeGreaterThan(0);
  expect(info.viewBox.split(/\s+/).length).toBe(4);
  expect(info.viewBox).not.toBe('0 0 0 0');
  expect(info.errors).toBeFalsy();
});

test('renders an Excellon drill file', async ({ page }) => {
  const channel = `manufacturing-drill-${Date.now()}`;
  const frame = await mountSandboxedFrame(page, server, channel);

  await loadFileIntoSandbox(page, channel, {
    filename: 'board.drl',
    mime: 'application/vnd.gerber',
    text: DRILL,
  });

  await waitForDeepSelector(frame, '.ncgv-transform svg');

  const shapes = await frame.evaluate(() => {
    const walk = (root) => {
      const direct = root.querySelector ? root.querySelector('.ncgv-transform svg') : null;
      if (direct) return direct;
      for (const element of root.querySelectorAll ? root.querySelectorAll('*') : []) {
        if (element.shadowRoot) {
          const nested = walk(element.shadowRoot);
          if (nested) return nested;
        }
      }
      return null;
    };
    const svg = walk(document);
    return svg ? svg.querySelectorAll('use,circle,path').length : 0;
  });

  expect(shapes).toBeGreaterThan(0);
});

test('renders a G-code toolpath on a canvas', async ({ page }) => {
  const channel = `manufacturing-gcode-${Date.now()}`;
  const frame = await mountSandboxedFrame(page, server, channel);

  await loadFileIntoSandbox(page, channel, {
    filename: 'bracket.gcode',
    mime: 'text/x-gcode',
    text: GCODE,
  });

  await waitForDeepSelector(frame, '.ncgc-canvas');

  const painted = await frame.evaluate(() => {
    const walk = (root) => {
      const direct = root.querySelector ? root.querySelector('.ncgc-canvas') : null;
      if (direct) return direct;
      for (const element of root.querySelectorAll ? root.querySelectorAll('*') : []) {
        if (element.shadowRoot) {
          const nested = walk(element.shadowRoot);
          if (nested) return nested;
        }
      }
      return null;
    };
    const canvas = walk(document);
    if (!canvas || canvas.width < 16) return -1;
    const context = canvas.getContext('2d');
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let colored = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index] + data[index + 1] + data[index + 2] > 60) colored += 1;
    }
    return colored;
  });

  expect(painted).toBeGreaterThan(500);
});

test('shows a clear error for an invalid Gerber file', async ({ page }) => {
  const channel = `manufacturing-bad-${Date.now()}`;
  const frame = await mountSandboxedFrame(page, server, channel);

  await loadFileIntoSandbox(page, channel, {
    filename: 'broken.gbr',
    mime: 'application/vnd.gerber',
    text: 'this is not a gerber file\n',
  });

  await waitForDeepSelector(frame, '.ncgv-overlay.is-error');

  const text = await frame.evaluate(() => {
    const walk = (root) => {
      const direct = root.querySelector ? root.querySelector('.ncgv-overlay.is-error') : null;
      if (direct) return direct.textContent || '';
      for (const element of root.querySelectorAll ? root.querySelectorAll('*') : []) {
        if (element.shadowRoot) {
          const nested = walk(element.shadowRoot);
          if (nested) return nested;
        }
      }
      return '';
    };
    return walk(document);
  });

  expect(text.length).toBeGreaterThan(0);
});

const GERBER_OUTLINE = `%FSLAX46Y46*%
%MOMM*%
%ADD10C,0.150*%
G01*
D10*
X0Y0D02*
X50000000Y0D01*
X50000000Y35000000D01*
X0Y35000000D01*
X0Y0D01*
M02*
`;

test('renders a PCB-named zip as a top/bottom stackup', async ({ page }) => {
  const channel = `manufacturing-zip-stackup-${Date.now()}`;
  const frame = await mountSandboxedFrame(page, server, channel);
  const zip = createZipBuffer([
    ['board-F_Cu.gbr', GERBER_TOP],
    ['board-Edge_Cuts.gbr', GERBER_OUTLINE],
    ['board.drl', DRILL],
  ]);

  await loadFileIntoSandbox(page, channel, {
    filename: 'board-gerbers.zip',
    mime: 'application/zip',
    bytes: zip,
  });

  await waitForDeepSelector(frame, '.ncgv-transform svg');

  const info = await frame.evaluate(() => {
    const svg = document.querySelector('.ncgv-transform svg');
    const buttons = [...document.querySelectorAll('.ncgv-head button')].map(button => ({
      text: button.textContent,
      hidden: button.style.display === 'none',
    }));
    return {
      viewBox: svg?.getAttribute('viewBox'),
      shapes: svg ? svg.querySelectorAll('path,use,rect,circle').length : 0,
      top: buttons.find(button => button.text === 'Top')?.hidden === false,
      bottom: buttons.find(button => button.text === 'Bottom')?.hidden === false,
      meta: document.querySelector('.ncgv-meta')?.textContent,
    };
  });

  expect(info.shapes).toBeGreaterThan(0);
  expect(info.top).toBe(true);
  expect(info.bottom).toBe(true);
  expect(info.meta).toContain('3 layers');
});

test('keeps an ordinary zip on the archive renderer and previews its Gerber entries', async ({ page }) => {
  const channel = `manufacturing-zip-nested-${Date.now()}`;
  const frame = await mountSandboxedFrame(page, server, channel);
  const zip = createZipBuffer([
    ['board-F_Cu.gbr', GERBER_TOP],
    ['readme.txt', 'board archive\n'],
  ]);

  await loadFileIntoSandbox(page, channel, {
    filename: 'archive.zip',
    mime: 'application/zip',
    bytes: zip,
  });

  await waitForDeepText(frame, 'board-F_Cu.gbr');
  await frame.getByText('board-F_Cu.gbr', { exact: true }).first().click();
  await waitForDeepSelector(frame, '.ncgv-transform svg');

  const svg = await frame.evaluate(() => {
    const element = document.querySelector('.ncgv-transform svg');
    return {
      viewBox: element?.getAttribute('viewBox'),
      shapes: element ? element.querySelectorAll('path,use,rect,circle').length : 0,
    };
  });

  expect(svg.shapes).toBeGreaterThan(0);
  expect(svg.viewBox).not.toBe('0 0 0 0');
});

test('does not route a non-PCB zip to the Gerber renderer', async ({ page }) => {
  const channel = `manufacturing-zip-docs-${Date.now()}`;
  const frame = await mountSandboxedFrame(page, server, channel);
  const zip = createZipBuffer([
    ['readme.txt', 'not a pcb archive\n'],
    ['data.json', '{"hello":"world"}\n'],
  ]);

  await loadFileIntoSandbox(page, channel, {
    filename: 'docs.zip',
    mime: 'application/zip',
    bytes: zip,
  });

  await waitForDeepText(frame, 'readme.txt');

  const hasGerber = await frame.evaluate(() => Boolean(document.querySelector('.ncgv')));
  expect(hasGerber).toBe(false);
});

test('falls back to the archive renderer when a PCB-named zip has no Gerber entries', async ({ page }) => {
  const channel = `manufacturing-zip-false-positive-${Date.now()}`;
  const frame = await mountSandboxedFrame(page, server, channel);
  const zip = createZipBuffer([
    ['readme.txt', 'not a pcb archive\n'],
  ]);

  await loadFileIntoSandbox(page, channel, {
    filename: 'pcb-notes.zip',
    mime: 'application/zip',
    bytes: zip,
  });

  await waitForDeepText(frame, 'readme.txt');

  const hasGerber = await frame.evaluate(() => Boolean(document.querySelector('.ncgv')));
  expect(hasGerber).toBe(false);
});
