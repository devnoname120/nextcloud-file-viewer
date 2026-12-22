import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createMinimalBinaryDocBuffer, createMinimalEpubBuffer, createMinimalPptxBuffer,
  createMinimalXlsxBuffer, createZipBuffer,
  mountViewerComponent, mountSandboxedFrame, loadFileIntoSandbox,
  startStaticServer, waitForDeepText, waitForNextWorkerInfo,
} from './helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sampleBinaryPptPath = path.join(root, 'tests/e2e/fixtures/SampleShow.ppt');
let server;
test.beforeAll(async () => { server = await startStaticServer(root); });
test.afterAll(async () => { await server?.close(); });

test('production parent accepts cached direct-frame startup and blocks later navigation', async ({ page }) => {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const text = `startup regression ${attempt}`;
    const frame = await mountViewerComponent(page, server, {
      filename: 'startup.txt', mime: 'text/plain', text,
    });
    await waitForDeepText(frame, text);
    expect(await page.evaluate(() => ({
      blocked: window.__viewerComponent.frameBlocked,
      armed: window.__viewerComponent.frameNavigationArmed,
      loads: window.__viewerComponent.frameLoadCount,
    }))).toEqual({ blocked: false, armed: true, loads: 1 });
  }
  await page.evaluate(url => { document.getElementById('viewer-frame').src = url; },
    `${server.origin}/__playwright-parent.html?navigation=1`);
  await page.waitForFunction(() => window.__viewerComponent.frameBlocked);
  expect(await page.evaluate(() => window.__viewerComponent.framePort)).toBeNull();
});

test('production parent handles both EPUB startup documents before arming navigation', async ({ page }) => {
  const frame = await mountViewerComponent(page, server, {
    filename: 'startup.epub', mime: 'application/epub+zip',
    bytes: createMinimalEpubBuffer('Startup book', 'EPUB production parent regression'),
  });
  await expect.poll(() => frame.childFrames().length).toBe(1);
  await expect(frame.childFrames()[0].getByText('EPUB production parent regression', { exact: true })).toBeVisible();
  expect(frame.url()).toMatch(/^blob:null\//);
  expect(await frame.evaluate(() => self.origin)).toBe('null');
  expect(await page.evaluate(() => ({
    blocked: window.__viewerComponent.frameBlocked,
    armed: window.__viewerComponent.frameNavigationArmed,
    loads: window.__viewerComponent.frameLoadCount,
    phase: window.__viewerComponent.frameHandshakePhase,
  }))).toEqual({ blocked: false, armed: true, loads: 2, phase: 'connected' });
  await page.evaluate(url => { document.getElementById('viewer-frame').src = url; },
    `${server.origin}/__playwright-parent.html?epub-navigation=1`);
  await page.waitForFunction(() => window.__viewerComponent.frameBlocked);
});

for (const extension of ['doc', 'docx']) {
  for (const archived of [false, true]) {
    test(`renders binary Word content named .${extension}${archived ? ' inside a ZIP' : ''}`, async ({ page }) => {
      const channel = `binary-word-${extension}-${archived}-${Date.now()}`;
      const text = 'Legacy binary Word content regression for issue 5';
      const bytes = createMinimalBinaryDocBuffer(text);
      expect(bytes.subarray(0, 8).toString('hex')).toBe('d0cf11e0a1b11ae1');
      const frame = await mountSandboxedFrame(page, server, channel);
      const filename = `legacy.${extension}`;
      await loadFileIntoSandbox(page, channel, {
        filename: archived ? 'binary-word.zip' : filename,
        mime: archived ? 'application/zip' : extension === 'doc'
          ? 'application/msword'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        bytes: archived ? createZipBuffer([[filename, bytes]]) : bytes,
      });
      if (archived) {
        await frame.locator('button.archive-entry').filter({ hasText: filename }).click();
      }
      await waitForDeepText(frame, text, 10000);
      await expect(frame.locator('.msdoc-zoom-viewer')).toBeVisible();
      await expect(frame.locator('#error')).not.toHaveAttribute('data-visible', 'true');
    });
  }
}

test('PowerPoint opened inside an archive renders using an opaque sandbox-local worker', async ({ page }) => {
  const channel = `archive-member-${Date.now()}`;
  const frame = await mountSandboxedFrame(page, server, channel);
  await loadFileIntoSandbox(page, channel, {
    filename: 'nested.zip', mime: 'application/zip',
    bytes: createZipBuffer([
      ['readme.txt', 'Archive worker regression'],
      ['nested.pptx', createMinimalPptxBuffer('Nested PowerPoint worker regression')],
    ]),
  });
  const entry = frame.locator('button.archive-entry').filter({ hasText: 'nested.pptx' });
  await expect(entry).toBeVisible();
  const worker = waitForNextWorkerInfo(page);
  await entry.click();
  await waitForDeepText(frame, 'Nested PowerPoint worker regression');
  expect(await worker).toMatchObject({ origin: 'null' });
  await expect(frame.locator('#error')).not.toHaveAttribute('data-visible', 'true');

  for (const workerPath of [
    'wasm/model/occt-worker.js',
    'wasm/cad/0.8.5/dwg-worker.js',
    'vendor/iwork/iwork.worker.js',
    'vendor/hangul/hangul.worker.js',
    'vendor/wordperfect/wordperfect.worker.js',
  ]) {
    const info = waitForNextWorkerInfo(page);
    await frame.evaluate(url => {
      window.__archiveWorkerProbe = new Worker(url);
    }, `${server.origin}/apps/fileviewer/assets/${workerPath}`);
    const result = await info;
    expect(result.origin).toBe('null');
    expect(result.url).toMatch(/^blob:null\//);
    await frame.evaluate(() => window.__archiveWorkerProbe.terminate());
  }
  expect(await frame.evaluate(() => {
    try { new Worker('https://example.invalid/unprepared.js'); return 'accepted'; }
    catch (error) { return error.message; }
  })).toContain('Parser worker was not prepared inside the sandbox');
});

async function assertRenderedBinaryPpt(frame, expectedSlideCount = 2) {
  const shell = frame.locator('.ppt-binary-shell');
  await expect(shell).toBeVisible({ timeout: 15000 });
  await expect(shell).toHaveAttribute('data-ppt-runtime-mode', 'direct');
  await expect(frame.locator('.ppt-binary-error')).toBeHidden();
  await expect(frame.locator('#error')).not.toHaveAttribute('data-visible', 'true');
  const canvases = frame.locator('.ppt-binary-page canvas');
  await expect(canvases).toHaveCount(expectedSlideCount);
  await expect.poll(async () => frame.evaluate(() => {
    const canvas = document.querySelector('.ppt-binary-page canvas');
    if (!canvas || canvas.dataset.renderState !== 'rendered' || canvas.width <= 1 || canvas.height <= 1) {
      return { rendered: false, nonWhitePixels: 0 };
    }
    const ctx = canvas.getContext('2d');
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let nonWhitePixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 250 || pixels[i + 1] < 250 || pixels[i + 2] < 250 || pixels[i + 3] < 250) {
        nonWhitePixels += 1;
      }
    }
    return { rendered: true, nonWhitePixels };
  }), { timeout: 15000 }).toMatchObject({ rendered: true });
  const pixelStats = await frame.evaluate(() => {
    const canvas = document.querySelector('.ppt-binary-page canvas');
    const ctx = canvas.getContext('2d');
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let nonWhitePixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 250 || pixels[i + 1] < 250 || pixels[i + 2] < 250 || pixels[i + 3] < 250) {
        nonWhitePixels += 1;
      }
    }
    return { width: canvas.width, height: canvas.height, nonWhitePixels };
  });
  expect(pixelStats.width).toBeGreaterThan(1);
  expect(pixelStats.height).toBeGreaterThan(1);
  expect(pixelStats.nonWhitePixels).toBeGreaterThan(0);
}

for (const extension of ['ppt', 'pot']) {
  for (const archived of [false, true]) {
    test(`legacy binary PowerPoint .${extension}${archived ? ' inside a ZIP' : ''} renders directly without parser worker errors`, async ({ page }) => {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', msg => {
        if (msg.type() === 'error') {
          errors.push(msg.text());
        }
      });

      const channel = `binary-ppt-${extension}-${archived}-${Date.now()}`;
      const pptBytes = await readFile(sampleBinaryPptPath);
      expect(pptBytes.subarray(0, 8).toString('hex')).toBe('d0cf11e0a1b11ae1');

      const frame = await mountSandboxedFrame(page, server, channel);
      const filename = `sample.${extension}`;
      await loadFileIntoSandbox(page, channel, {
        filename: archived ? 'legacy-ppt.zip' : filename,
        mime: archived ? 'application/zip' : 'application/vnd.ms-powerpoint',
        bytes: archived ? createZipBuffer([[filename, pptBytes]]) : pptBytes,
      });
      if (archived) {
        await frame.locator('button.archive-entry').filter({ hasText: filename }).click();
      }

      await assertRenderedBinaryPpt(frame, 2);
      expect(errors.filter(text => text.includes('Parser worker was not prepared'))).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

test('legacy Office .ppt, .doc, and .xls inside one ZIP all render', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const channel = `legacy-office-zip-${Date.now()}`;
  const pptBytes = await readFile(sampleBinaryPptPath);
  const docText = 'Legacy Word inside mixed ZIP regression';
  const xlsText = 'Legacy Excel Sheet Value';
  const docBytes = createMinimalBinaryDocBuffer(docText);
  const xlsBytes = createMinimalXlsxBuffer(xlsText);

  const frame = await mountSandboxedFrame(page, server, channel);
  await loadFileIntoSandbox(page, channel, {
    filename: 'mixed-office.zip',
    mime: 'application/zip',
    bytes: createZipBuffer([
      ['slides.ppt', pptBytes],
      ['document.doc', docBytes],
      ['workbook.xls', xlsBytes],
    ]),
  });

  await frame.locator('button.archive-entry').filter({ hasText: 'slides.ppt' }).click();
  await assertRenderedBinaryPpt(frame, 2);

  await frame.locator('button.archive-entry').filter({ hasText: 'document.doc' }).click();
  await waitForDeepText(frame, docText, 10000);
  await expect(frame.locator('.msdoc-zoom-viewer')).toBeVisible();

  await frame.locator('button.archive-entry').filter({ hasText: 'workbook.xls' }).click();
  await expect(frame.locator('.excel-wrapper canvas, .e-virt-table-canvas').first()).toBeVisible({ timeout: 15000 });
  await expect(frame.locator('#error')).not.toHaveAttribute('data-visible', 'true');
  expect(errors).toEqual([]);
});

test('non-PPT and specialist RTF loads followed by legacy .ppt in the same viewer still use direct mode without leaking options', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const channel = `multi-load-ppt-${Date.now()}`;
  const pptBytes = await readFile(sampleBinaryPptPath);
  const frame = await mountSandboxedFrame(page, server, channel);

  // First load a plain text document.
  await loadFileIntoSandbox(page, channel, {
    filename: 'notes.txt',
    mime: 'text/plain',
    bytes: Buffer.from('Plain text before legacy PPT', 'utf8'),
  });
  await waitForDeepText(frame, 'Plain text before legacy PPT', 10000);

  // Next load a specialist RTF document (sets rendererMode: 'replace' and renderers: [rtfRenderer]).
  const rtfBytes = Buffer.from('{\\rtf1\\ansi{\\fonttbl\\f0 Helvetica;}\\f0 Specialist RTF before PPT\\par}', 'utf8');
  await loadFileIntoSandbox(page, channel, {
    filename: 'note.rtf',
    mime: 'application/rtf',
    bytes: rtfBytes,
  });
  await waitForDeepText(frame, 'Specialist RTF before PPT', 15000);

  // Then load legacy .ppt in the exact same viewer instance.
  await loadFileIntoSandbox(page, channel, {
    filename: 'sample.ppt',
    mime: 'application/vnd.ms-powerpoint',
    bytes: pptBytes,
  });
  await assertRenderedBinaryPpt(frame, 2);

  // Ensure specialist renderer override and presentation worker options did not leak.
  const effectiveOptions = await frame.evaluate(() => {
    const viewer = document.getElementById('viewer');
    return {
      pptWorker: viewer.options?.presentation?.pptWorker,
      hasRenderers: Array.isArray(viewer.options?.renderers) && viewer.options.renderers.length > 0,
      hasGeo: viewer.options?.geo !== undefined,
    };
  });
  expect(effectiveOptions).toEqual({
    pptWorker: false,
    hasRenderers: false,
    hasGeo: false,
  });
  expect(errors).toEqual([]);
});
