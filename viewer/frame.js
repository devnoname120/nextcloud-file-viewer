(function () {
  'use strict';

  var runtimeScript = document.currentScript;
  var params = new URLSearchParams(window.location.search);
  var runtimeConfig = runtimeScript && runtimeScript.dataset ? runtimeScript.dataset : {};
  var channel = runtimeConfig.channel || params.get('channel') || '';
  var adoptedBootstrap = window.__fileViewerBootstrap;
  try {
    delete window.__fileViewerBootstrap;
  } catch {
    window.__fileViewerBootstrap = undefined;
  }
  var appOrigin = resolveTrustedAppOrigin(runtimeConfig.appOrigin || window.location.origin);
  var assetBase = resolveTrustedAssetBase(runtimeConfig.assetBase || params.get('assetBase'));
  var parentTargetOrigin = resolveParentTargetOrigin(
    runtimeConfig.parentTargetOrigin || window.location.origin
  );
  var isEmbedded = window.parent && window.parent !== window;
  var viewer = document.getElementById('viewer');
  var errorEl = document.getElementById('error');
  var fileViewer = window.FlyfishFileViewerWebFull;
  var NativeWorker = window.Worker;
  var NativeBlob = window.Blob;
  var NativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  var NativeCreateObjectURL = window.URL && typeof window.URL.createObjectURL === 'function'
    ? window.URL.createObjectURL.bind(window.URL)
    : null;
  var NativeRevokeObjectURL = window.URL && typeof window.URL.revokeObjectURL === 'function'
    ? window.URL.revokeObjectURL.bind(window.URL)
    : null;
  var libarchiveClassicWorkerUrls = new Set();
  var libarchiveClassicWorkerBlobs = new WeakSet();
  var libarchiveClassicWorkerSource = null;
  var sandboxWorkerObjectUrls = new Map();
  var sandboxWorkerPreparations = new Map();
  var activeSandboxWorkers = new Set();
  var parentPort = adoptedBootstrap
    && adoptedBootstrap.channel === channel
    && adoptedBootstrap.parentPort
    && typeof adoptedBootstrap.parentPort.postMessage === 'function'
    ? adoptedBootstrap.parentPort
    : null;
  var parentPortConnected = false;
  var loadSequence = 0;
  var disposed = false;
  var workerPreparationController = typeof AbortController === 'function'
    ? new AbortController()
    : null;

  var CONNECTED_MESSAGE = 'nextcloud-file-viewer:connected';
  var CLOSE_REQUEST_MESSAGE = 'nextcloud-file-viewer:close-request';
  var DOCX_EXTENSIONS = new Set(['docx', 'docm', 'dotx', 'dotm']);
  var ARCHIVE_EXTENSIONS = new Set([
    'zip', 'zipx', '7z', 'rar', 'tar', 'gz', 'gzip', 'tgz', 'bz2', 'bzip2',
    'tbz', 'tbz2', 'xz', 'txz', 'lzma', 'zst', 'tzst', 'cab', 'ar', 'cpio',
    'iso', 'xar', 'lha', 'lzh', 'jar', 'war', 'ear', 'apk', 'cbz', 'cbr',
  ]);
  var MODEL_WORKER_EXTENSIONS = new Set(['brep', 'iges', 'igs', 'step', 'stp']);
  var SANDBOX_WORKER_VERSION_QUERY_KEYS = new Set(['file-viewer-cad', 'file-viewer-docx']);
  var PRESENTATION_EXTENSIONS = new Set(['odp', 'otp', 'pot', 'potm', 'potx', 'pps', 'ppsm', 'ppsx', 'ppt', 'pptm', 'pptx']);
  var WORKER_PRESENTATION_EXTENSIONS = new Set(['potm', 'potx', 'ppsm', 'ppsx', 'pptm', 'pptx']);
  var SPREADSHEET_EXTENSIONS = new Set(['xlsx', 'xltx', 'xlsm', 'xlsb', 'xls', 'xlt', 'xla', 'xlam', 'xltm', 'csv', 'tsv', 'ods', 'fods']);
  var IWORK_EXTENSIONS = new Set(['pages', 'numbers', 'key']);
  var HANGUL_EXTENSIONS = new Set(['hwp', 'hwpx']);
  var WORDPERFECT_EXTENSIONS = new Set(['wpd', 'wp', 'wp5', 'wp6']);
  var SPREADSHEET_WORKER_THRESHOLD = 1024 * 1024;
  var SPECIALIST_RENDERERS = {
    chm: new Set(['chm']),
    binary: new Set(['bin', 'class', 'dll', 'elf', 'exe', 'hex', 'macho']),
    design: new Set(['abr', 'aco', 'ai', 'ait', 'ase', 'asl', 'csh', 'eps', 'fla', 'grd', 'icml', 'idml', 'idms', 'indd', 'indt', 'inx', 'pat', 'pdd', 'ps', 'psb', 'psd', 'psdt', 'xd', 'xfl']),
    dicom: new Set(['dcm', 'dicom']),
    rtf: new Set(['rtf']),
    signature: new Set(['asc', 'asice', 'asics', 'cms', 'cmsc', 'ers', 'gpg', 'jws', 'p7b', 'p7c', 'p7m', 'p7s', 'pgp', 'pkcs7', 'sce', 'scs', 'sig', 'tsd', 'tsq', 'tsr', 'tst']),
    gerber: new Set(['zip', 'gbr', 'ger', 'gtl', 'gbl', 'gts', 'gbs', 'gto', 'gbo', 'gtp', 'gbp', 'gm1', 'gm2', 'gml', 'gko', 'gk1', 'g1', 'g2', 'g3', 'g4', 'gl1', 'gl2', 'pho', 'art', 'cmp', 'sol', 'stc', 'sts', 'plc', 'pls', 'gta', 'gba', 'gdl', 'gdd', 'drl', 'xln', 'exc', 'ncd', 'drd']),
    gcode: new Set(['gcode', 'nc', 'ngc', 'tap', 'cnc', 'gco', 'ncl']),
  };
  var SPECIALIST_RENDERER_MODULES = {
    chm: 'specialists/chm.mjs',
    binary: 'specialists/binary.mjs',
    design: 'specialists/design.mjs',
    dicom: 'specialists/dicom.mjs',
    rtf: 'specialists/rtf.mjs',
    signature: 'specialists/signature.mjs',
    gerber: 'specialists/gerber.mjs',
    gcode: 'specialists/gcode.mjs',
  };
  var SPECIALIST_WORKER_PATHS = {
    chm: [
      'vendor/chm/chm.worker.js',
    ],
    binary: [
      'specialists/assets/binary.worker.js',
    ],
    design: [
      'vendor/design/photoshop.worker.js',
      'vendor/design/illustrator-pgf.worker.js',
      'vendor/design/adobe-container.worker.js',
      'vendor/design/adobe-resource.worker.js',
      'vendor/design/postscript.worker.js',
      'vendor/design/idml.worker.js',
    ],
    dicom: [
      'specialists/assets/decode-worker.js',
    ],
    rtf: [],
    signature: [
      'specialists/assets/signature.worker.js',
      'specialists/assets/container.worker.js',
    ],
  };
  var specialistRendererPromises = new Map();

  function createProtocolMessage(type, data) {
    return Object.assign({
      type: type,
      channel: channel,
    }, data || {});
  }

  function postToParentWindow(type, data, transfer) {
    if (!isEmbedded) {
      return;
    }

    window.parent.postMessage(createProtocolMessage(type, data), parentTargetOrigin, transfer || []);
  }

  function post(type, data) {
    if (parentPort) {
      parentPort.postMessage(createProtocolMessage(type, data));
      return;
    }

    postToParentWindow(type, data);
  }

  function showError(reason) {
    var error = serializeError(reason);
    errorEl.textContent = error.message;
    errorEl.dataset.visible = 'true';
    post('nextcloud-file-viewer:error', { error: error });
  }

  function serializeError(reason) {
    if (reason && typeof reason === 'object' && typeof reason.message === 'string') {
      return {
        name: reason.name || 'Error',
        message: reason.message,
      };
    }

    return {
      name: 'Error',
      message: String(reason),
    };
  }

  function resolveExtension(filename) {
    var name = String(filename || '').split('/').pop();
    var dot = name.lastIndexOf('.');
    if (dot === -1 || dot === name.length - 1) {
      return '';
    }
    return name.slice(dot + 1).toLowerCase();
  }

  function resolveFilename(filename) {
    var parts = String(filename || 'preview').replace(/\\/g, '/').split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : 'preview';
  }

  function resolveAssetUrl(relativePath) {
    return new URL(relativePath, assetBase).href;
  }

  function resolveTrustedAppOrigin(value) {
    try {
      var url = new URL(value);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        return url.origin;
      }
    } catch {
      // Fall through to the URL-backed origin used by direct frames.
    }

    return window.location.origin;
  }

  function resolveParentTargetOrigin(value) {
    try {
      var url = new URL(value);
      if (url.origin === appOrigin) {
        return url.origin;
      }
    } catch {
      // Invalid targets are rejected below.
    }

    return appOrigin;
  }

  function resolveTrustedAssetBase(value) {
    var fallback = window.location.protocol === 'blob:'
      ? ''
      : new URL('./file-viewer/', window.location.href).href;
    if (!value) {
      return fallback;
    }

    try {
      var url = new URL(value, window.location.href);
      if (
        url.origin === appOrigin
        && /\/apps\/fileviewer\/assets\/$/.test(url.pathname)
      ) {
        return url.href;
      }
    } catch {
      return fallback;
    }

    return fallback;
  }

  function syncFrameMode(extension) {
    document.documentElement.classList.toggle(
      'file-viewer-frame--presentation',
      PRESENTATION_EXTENSIONS.has(extension)
    );
  }

  function createViewerOptions(geo, specialistRenderer, specialistRendererMode, pcbArchive) {
    var options = {
      theme: 'system',
      // The iframe is already the isolation boundary. Spreadsheet rendering
      // depends on e-virt-table styles injected into this document, which do
      // not cross into a Flyfish shadow root.
      styleIsolation: 'none',
      toolbar: {
        position: 'bottom-right',
      },
      archive: {
        workerUrl: resolveAssetUrl('vendor/libarchive/worker-bundle.js'),
        wasmUrl: resolveAssetUrl('vendor/libarchive/libarchive.wasm'),
      },
      chm: {
        workerUrl: resolveAssetUrl('vendor/chm/chm.worker.js'),
        wasmModuleUrl: resolveAssetUrl('vendor/chm/chm_wasm.js'),
        wasmUrl: resolveAssetUrl('vendor/chm/chm_wasm_bg.wasm'),
      },
      docx: {
        workerUrl: resolveAssetUrl('vendor/docx/docx.worker.js'),
        workerJsZipUrl: resolveAssetUrl('vendor/docx/jszip.min.js'),
      },
      pdf: {
        workerUrl: resolveAssetUrl('vendor/pdf/pdf.worker.mjs'),
        cMapUrl: resolveAssetUrl('vendor/pdf/cmaps/'),
        wasmUrl: resolveAssetUrl('vendor/pdf/wasm/'),
        standardFontDataUrl: resolveAssetUrl('vendor/pdf/standard_fonts/'),
        cjkFontFallbackPath: resolveAssetUrl('vendor/pdf/fonts/'),
      },
      presentation: {
        pptModuleUrl: resolveAssetUrl('vendor/ppt/dist/pptjs.mjs'),
        pptWorkerUrl: resolveAssetUrl('vendor/ppt/dist/pptjs.worker.js'),
        workerUrl: resolveAssetUrl('vendor/pptx/pptx.worker.js'),
        workerType: 'module',
      },
      spreadsheet: {
        workerUrl: resolveAssetUrl('vendor/xlsx/sheet.worker.js'),
      },
      iwork: {
        workerUrl: resolveAssetUrl('vendor/iwork/iwork.worker.js'),
      },
      hangul: {
        workerUrl: resolveAssetUrl('vendor/hangul/hangul.worker.js'),
      },
      wordPerfect: {
        workerUrl: resolveAssetUrl('vendor/wordperfect/wordperfect.worker.js'),
        wasmUrl: resolveAssetUrl('vendor/wordperfect/libwpd.wasm'),
      },
      cad: {
        wasmPath: resolveAssetUrl('wasm/cad/0.8.4/'),
        workerUrl: resolveAssetUrl('wasm/cad/0.8.4/dwg-worker.js'),
        dwfWasmUrl: resolveAssetUrl('wasm/cad/0.8.4/dwfv-render.wasm'),
      },
      model: {
        workerUrl: resolveAssetUrl('wasm/model/occt-worker.js'),
        runtimeUrl: resolveAssetUrl('wasm/model/occt-import-js.js'),
        wasmUrl: resolveAssetUrl('wasm/model/occt-import-js.wasm'),
      },
      design: {
        workerUrl: resolveAssetUrl('vendor/design/photoshop.worker.js'),
        illustratorWorkerUrl: resolveAssetUrl('vendor/design/illustrator-pgf.worker.js'),
        containerWorkerUrl: resolveAssetUrl('vendor/design/adobe-container.worker.js'),
        adobeResourceWorkerUrl: resolveAssetUrl('vendor/design/adobe-resource.worker.js'),
        postscriptWorkerUrl: resolveAssetUrl('vendor/design/postscript.worker.js'),
        postscriptWasmUrl: resolveAssetUrl('vendor/design/stet_wasm_bg.wasm'),
        idmlWorkerUrl: resolveAssetUrl('vendor/design/idml.worker.js'),
        idmlWasmUrl: resolveAssetUrl('vendor/design/paged_introspect_wasm_bg.wasm'),
      },
    };

    if (geo && typeof geo === 'object') {
      options.geo = geo;
    }

    if (specialistRenderer) {
      options.rendererMode = specialistRendererMode === 'replace' ? 'replace' : 'extend';
      options.renderers = [specialistRenderer];
      // The Gerber plugin matches `*.zip` by filename so it can be selected
      // for a board archive. All other zips stay on the built-in archive
      // renderer; the plugin is still registered for nested previews.
      options.selectRenderer = function (selectionContext) {
        var source = selectionContext && selectionContext.source;
        if (!source) {
          return undefined;
        }
        if (String(source.extension || '').toLowerCase() !== 'zip') {
          return undefined;
        }
        return pcbArchive ? 'gerber' : 'archive';
      };
    }

    return options;
  }

  function resolveSpecialistRendererFamily(extension) {
    for (var family in SPECIALIST_RENDERERS) {
      if (SPECIALIST_RENDERERS[family].has(extension)) {
        return family;
      }
    }
    return '';
  }

  function loadSpecialistModule(family) {
    var existing = specialistRendererPromises.get(family);
    if (existing) {
      return existing;
    }
    var moduleUrl = resolveAssetUrl(SPECIALIST_RENDERER_MODULES[family]);
    var pending = import(moduleUrl).then(function (module) {
      if (!module || !module.default) {
        throw new Error('Specialist renderer module did not export a renderer: ' + family);
      }
      return module;
    }).catch(function (reason) {
      specialistRendererPromises.delete(family);
      throw reason;
    });
    specialistRendererPromises.set(family, pending);
    return pending;
  }

  async function loadSpecialistRenderer(extension) {
    var family = resolveSpecialistRendererFamily(extension);
    if (!family) {
      return null;
    }
    var module = await loadSpecialistModule(family);
    return module.default;
  }

  function resolveFetchUrl(input) {
    try {
      if (typeof input === 'string' || input instanceof URL) {
        return new URL(String(input), window.location.href).href;
      }
      if (input && typeof input.url === 'string') {
        return new URL(input.url, window.location.href).href;
      }
    } catch {
      return '';
    }
    return '';
  }

  function resolveFetchMethod(input, init) {
    return String(
      init && init.method
        ? init.method
        : input && typeof input.method === 'string'
        ? input.method
        : 'GET'
    ).toUpperCase();
  }

  function patchWorkerSource(source, sourceUrl) {
    var patchedSource = String(source).replace(/\bimport\.meta\.url\b/g, JSON.stringify(sourceUrl));
    if (sourceUrl === resolveAssetUrl('vendor/pdf/pdf.worker.mjs')) {
      patchedSource = patchedSource.replace(/\nexport \{ WorkerMessageHandler \};\s*\n/, '\n');
    }
    if (sourceUrl === resolveAssetUrl('vendor/wordperfect/wordperfect.worker.js')) {
      // libwpd paths use the worker location rather than import.meta.url;
      // resolve them against the hosted source, not the opaque blob URL.
      patchedSource = patchedSource.replace(
        /new URL\((['"])libwpd\.(mjs|wasm)\1,\s*[\w$.]+\.location\.href\)/g,
        function (match, quote, extension) {
          return 'new URL(' + JSON.stringify('libwpd.' + extension) + ', ' + JSON.stringify(sourceUrl) + ')';
        }
      );
    }
    return patchedSource;
  }

  function installLibarchiveWorkerCompatibility() {
    if (
      !NativeFetch
      || !NativeCreateObjectURL
      || !NativeRevokeObjectURL
      || typeof NativeBlob !== 'function'
      || typeof Response !== 'function'
      || typeof Headers !== 'function'
    ) {
      return;
    }

    var libarchiveWorkerUrl = resolveAssetUrl('vendor/libarchive/worker-bundle.js');
    window.fetch = async function (input, init) {
      var fetchUrl = resolveFetchUrl(input);
      if (
        fetchUrl !== libarchiveWorkerUrl
        || resolveFetchMethod(input, init) === 'HEAD'
      ) {
        return NativeFetch(input, init);
      }

      var response = await NativeFetch(input, Object.assign({}, init || {}, {
        credentials: 'omit',
      }));
      if (!response.ok) {
        return response;
      }

      var source = patchWorkerSource(await response.clone().text(), libarchiveWorkerUrl);
      libarchiveClassicWorkerSource = source;
      var headers = new Headers(response.headers);
      headers.set('content-type', 'text/javascript; charset=utf-8');
      headers.delete('content-security-policy');

      var patchedResponse = new Response(source, {
        status: response.status,
        statusText: response.statusText,
        headers: headers,
      });
      patchedResponse.text = async function () {
        return source;
      };
      return patchedResponse;
    };

    function SandboxBlob(parts, options) {
      var blob = new NativeBlob(parts, options);
      if (
        libarchiveClassicWorkerSource !== null
        && Array.isArray(parts)
        && parts.some(function (part) {
          return typeof part === 'string' && part === libarchiveClassicWorkerSource;
        })
      ) {
        libarchiveClassicWorkerBlobs.add(blob);
      }
      return blob;
    }

    SandboxBlob.prototype = NativeBlob.prototype;
    try {
      Object.setPrototypeOf(SandboxBlob, NativeBlob);
    } catch {
      // Older browsers can still construct tagged Blob instances.
    }
    window.Blob = SandboxBlob;

    window.URL.createObjectURL = function (object) {
      var objectUrl = NativeCreateObjectURL.apply(window.URL, arguments);
      if (
        libarchiveClassicWorkerBlobs.has(object)
        && /(?:java|ecma)script/i.test(object.type || '')
      ) {
        libarchiveClassicWorkerUrls.add(objectUrl);
      }
      return objectUrl;
    };

    window.URL.revokeObjectURL = function (objectUrl) {
      libarchiveClassicWorkerUrls.delete(String(objectUrl));
      return NativeRevokeObjectURL.apply(window.URL, arguments);
    };
  }

  function createNamedFile(blob, filename, mime) {
    if (typeof File === 'function') {
      return new File([blob], filename, {
        type: mime || blob.type || 'application/octet-stream',
      });
    }

    blob.name = filename;
    return blob;
  }

  function resolveWorkerPath(extension, size) {
    if (DOCX_EXTENSIONS.has(extension)) {
      return 'vendor/docx/docx.worker.js';
    }
    if (extension === 'pdf') {
      return 'vendor/pdf/pdf.worker.mjs';
    }
    if (WORKER_PRESENTATION_EXTENSIONS.has(extension)) {
      return 'vendor/pptx/pptx.worker.js';
    }
    if (SPREADSHEET_EXTENSIONS.has(extension) && size >= SPREADSHEET_WORKER_THRESHOLD) {
      return 'vendor/xlsx/sheet.worker.js';
    }
    if (IWORK_EXTENSIONS.has(extension)) {
      return 'vendor/iwork/iwork.worker.js';
    }
    if (HANGUL_EXTENSIONS.has(extension)) {
      return 'vendor/hangul/hangul.worker.js';
    }
    if (WORDPERFECT_EXTENSIONS.has(extension)) {
      return 'vendor/wordperfect/wordperfect.worker.js';
    }
    if (extension === 'dwg') {
      return 'wasm/cad/0.8.4/dwg-worker.js';
    }
    if (MODEL_WORKER_EXTENSIONS.has(extension)) {
      return 'wasm/model/occt-worker.js';
    }
    return '';
  }

  async function prepareSandboxWorkerPath(workerPath) {
    if (disposed) {
      throw new Error('The sandboxed viewer document is no longer active.');
    }

    if (!workerPath) {
      return;
    }

    if (
      !NativeFetch
      || !NativeCreateObjectURL
      || !NativeRevokeObjectURL
      || typeof NativeBlob !== 'function'
    ) {
      throw new Error('This browser cannot prepare an isolated parser worker.');
    }

    var sourceUrl = resolveAssetUrl(workerPath);
    if (sandboxWorkerObjectUrls.has(sourceUrl)) {
      return;
    }

    var preparation = sandboxWorkerPreparations.get(sourceUrl);
    if (!preparation) {
      preparation = (async function () {
        var response = await NativeFetch(sourceUrl, {
          credentials: 'omit',
          mode: 'cors',
          cache: 'force-cache',
          signal: workerPreparationController ? workerPreparationController.signal : undefined,
        });
        if (!response.ok) {
          throw new Error('Failed to fetch parser worker: ' + response.status + ' ' + response.statusText);
        }

        var source = patchWorkerSource(await response.text(), sourceUrl);
        if (disposed) {
          throw new Error('The sandboxed viewer document is no longer active.');
        }
        var objectUrl = NativeCreateObjectURL(new NativeBlob([source], {
          type: 'text/javascript;charset=utf-8',
        }));
        sandboxWorkerObjectUrls.set(sourceUrl, objectUrl);
      }());
      sandboxWorkerPreparations.set(sourceUrl, preparation);
    }

    try {
      await preparation;
    } catch (reason) {
      sandboxWorkerPreparations.delete(sourceUrl);
      throw reason;
    }
  }

  async function prepareSandboxWorker(extension, size) {
    if (ARCHIVE_EXTENSIONS.has(extension)) {
      // Archive members open inside Flyfish without another parent load
      // message. Prepare the fixed parser-worker inventory before an entry
      // can be selected; the synchronous Worker constructor cannot await it.
      await Promise.all(['docx', 'pdf', 'pptx', 'xlsx', 'pages', 'hwp', 'wpd', 'dwg', 'step'].map(function (nestedExtension) {
        return prepareSandboxWorkerPath(resolveWorkerPath(nestedExtension, SPREADSHEET_WORKER_THRESHOLD));
      }));
      return;
    }
    await prepareSandboxWorkerPath(resolveWorkerPath(extension, size));
  }

  async function prepareSpecialistWorkers(extension) {
    var family = resolveSpecialistRendererFamily(extension);
    var workerPaths = SPECIALIST_WORKER_PATHS[family] || [];
    await Promise.all(workerPaths.map(prepareSandboxWorkerPath));
  }

  function normalizePreparedWorkerUrl(scriptUrl) {
    var url = new URL(scriptUrl);
    var queryKeys = Array.from(url.searchParams.keys());
    if (
      url.origin === appOrigin
      && !url.hash
      && queryKeys.length === 1
      && SANDBOX_WORKER_VERSION_QUERY_KEYS.has(queryKeys[0])
    ) {
      url.search = '';
    }
    return url.href;
  }

  function installSandboxWorkerFactory() {
    if (typeof NativeWorker !== 'function') {
      return;
    }

    function SandboxWorker(scriptUrl, options) {
      var requestedUrl;
      try {
        requestedUrl = new URL(String(scriptUrl), window.location.href).href;
      } catch {
        throw new TypeError('Invalid parser worker URL.');
      }

      var objectUrl = requestedUrl;
      var preparedUrl = requestedUrl;
      var workerOptions = options;
      if (new URL(requestedUrl).protocol === 'blob:') {
        workerOptions = resolveNativeWorkerOptions(requestedUrl, options);
      } else {
        preparedUrl = normalizePreparedWorkerUrl(requestedUrl);
        objectUrl = sandboxWorkerObjectUrls.get(preparedUrl);
        if (!objectUrl) {
          throw new Error('Parser worker was not prepared inside the sandbox: ' + requestedUrl);
        }
        if (
          preparedUrl === resolveAssetUrl('vendor/pdf/pdf.worker.mjs')
          || preparedUrl === resolveAssetUrl('vendor/pptx/pptx.worker.js')
          || preparedUrl === resolveAssetUrl('vendor/xlsx/sheet.worker.js')
          || preparedUrl === resolveAssetUrl('wasm/cad/0.8.4/dwg-worker.js')
          || preparedUrl.startsWith(resolveAssetUrl('specialists/assets/'))
          || preparedUrl.startsWith(resolveAssetUrl('vendor/chm/'))
          || preparedUrl.startsWith(resolveAssetUrl('vendor/design/'))
          || preparedUrl.startsWith(resolveAssetUrl('vendor/iwork/'))
          || preparedUrl.startsWith(resolveAssetUrl('vendor/hangul/'))
          || preparedUrl.startsWith(resolveAssetUrl('vendor/wordperfect/'))
        ) {
          // These self-contained bundles fail during module-worker startup
          // under an opaque sandbox origin, but are designed to run as classic
          // scripts too. Keep the workers opaque while selecting that mode here.
          workerOptions = Object.assign({}, options || {}, {
            type: 'classic',
          });
        }
      }

      var worker = new NativeWorker(objectUrl, workerOptions);
      worker.addEventListener('error', function (event) {
        console.error('[file-viewer] Isolated parser worker failed:', event.message || 'Worker error', event.filename || requestedUrl);
      });
      var nativeTerminate = worker.terminate.bind(worker);
      worker.terminate = function () {
        activeSandboxWorkers.delete(worker);
        return nativeTerminate();
      };
      activeSandboxWorkers.add(worker);
      return worker;
    }

    SandboxWorker.prototype = NativeWorker.prototype;
    try {
      Object.setPrototypeOf(SandboxWorker, NativeWorker);
    } catch {
      // Older browsers can still construct workers without the static prototype.
    }
    window.Worker = SandboxWorker;
  }

  function resolveNativeWorkerOptions(scriptUrl, options) {
    if (!libarchiveClassicWorkerUrls.has(String(scriptUrl))) {
      return options;
    }

    return Object.assign({}, options || {}, {
      type: 'classic',
    });
  }

  function isPcbZipFilename(filename) {
    return /(gerber|gbr|pcb|jlc|pcbway|oshpark|easyeda)/i.test(String(filename || ''));
  }

  async function readZipEntryNames(file) {
    if (!file || typeof file.slice !== 'function' || file.size < 22) {
      return [];
    }
    var tailStart = Math.max(0, file.size - 65557);
    var tail = await file.slice(tailStart).arrayBuffer();
    var tailView = new DataView(tail);
    var end = -1;
    for (var offset = tail.byteLength - 22; offset >= 0; offset -= 1) {
      if (tailView.getUint32(offset, true) === 0x06054b50) {
        end = offset;
        break;
      }
    }
    if (end < 0) {
      return [];
    }
    var count = tailView.getUint16(end + 10, true);
    var centralSize = tailView.getUint32(end + 12, true);
    var centralOffset = tailView.getUint32(end + 16, true);
    if (count === 0 || centralSize === 0 || centralOffset + centralSize > file.size) {
      return [];
    }
    var central = await file.slice(centralOffset, centralOffset + centralSize).arrayBuffer();
    var view = new DataView(central);
    var names = [];
    var position = 0;
    for (var index = 0; index < count; index += 1) {
      if (position + 46 > central.byteLength) {
        break;
      }
      if (view.getUint32(position, true) !== 0x02014b50) {
        break;
      }
      var nameLength = view.getUint16(position + 28, true);
      var extraLength = view.getUint16(position + 30, true);
      var commentLength = view.getUint16(position + 32, true);
      if (position + 46 + nameLength > central.byteLength) {
        break;
      }
      var bytes = new Uint8Array(central, position + 46, nameLength);
      names.push(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
      position += 46 + nameLength + extraLength + commentLength;
    }
    return names;
  }

  async function zipContainsGerber(file) {
    var module = await loadSpecialistModule('gerber');
    var predicate = module && module.isGerberOrDrillFilename;
    if (typeof predicate !== 'function') {
      return false;
    }
    var names = await readZipEntryNames(file);
    return names.some(function (name) { return predicate(name); });
  }

  async function loadMessage(data) {
    var currentLoad = ++loadSequence;
    if (!data.file) {
      throw new Error('No file was sent to the sandboxed viewer.');
    }

    var filename = resolveFilename(data.filename);
    var extension = resolveExtension(filename);
    var file = createNamedFile(data.file, filename, data.mime);
    var size = file.size;
    errorEl.dataset.visible = 'false';
    syncFrameMode(extension);

    var pcbArchive = false;
    if (extension === 'zip') {
      try {
        pcbArchive = isPcbZipFilename(filename) ? await zipContainsGerber(file) : false;
      } catch (reason) {
        pcbArchive = false;
      }
    }
    var specialistRenderer;
    try {
      var preparation = await Promise.all([
        prepareSandboxWorker(extension, size),
        prepareSpecialistWorkers(extension),
        loadSpecialistRenderer(extension),
      ]);
      specialistRenderer = preparation[2];
    } catch (reason) {
      if (currentLoad !== loadSequence) {
        return;
      }
      throw reason;
    }
    if (currentLoad !== loadSequence) {
      return;
    }

    viewer.source = {
      file: file,
      filename: filename,
      type: extension,
      size: size,
      options: createViewerOptions(
        data.geo,
        specialistRenderer,
        extension === 'rtf' ? 'replace' : 'extend',
        pcbArchive
      ),
    };
  }

  if (!channel) {
    showError('Missing viewer channel.');
    return;
  }

  if (!isEmbedded) {
    showError('Universal File Viewer frame must be embedded in Nextcloud Viewer.');
    return;
  }

  if (!fileViewer) {
    showError('Flyfish File Viewer did not load.');
    return;
  }

  if (!assetBase) {
    showError('The Universal File Viewer asset location is invalid.');
    return;
  }

  viewer.addEventListener('viewer-ready', function () {
    post('nextcloud-file-viewer:loaded');
  });

  viewer.addEventListener('viewer-state-change', function (event) {
    var state = event.detail && event.detail.state ? event.detail.state : {};
    if (state.ready && !state.loading) {
      post('nextcloud-file-viewer:loaded');
    }
  });

  viewer.addEventListener('viewer-error', function (event) {
    showError(event.detail && event.detail.error ? event.detail.error : 'The viewer failed to render this file.');
  });

  try {
    installLibarchiveWorkerCompatibility();
    installSandboxWorkerFactory();
    fileViewer.setDefaultFullAssetBaseUrl(assetBase);
    fileViewer.defineFileViewerElement();
  } catch (reason) {
    showError(reason);
    return;
  }

  function onParentPortMessage(event) {
    var data = event.data;
    if (!data || typeof data !== 'object' || data.channel !== channel) {
      return;
    }

    if (data.type === CONNECTED_MESSAGE) {
      parentPortConnected = true;
      return;
    }

    if (!parentPortConnected) {
      return;
    }

    if (data.type === 'nextcloud-file-viewer:load') {
      loadMessage(data).catch(showError);
      return;
    }

  }

  function announceReady() {
    if (parentPort) {
      parentPort.addEventListener('message', onParentPortMessage);
      parentPort.start();
      post('nextcloud-file-viewer:runtime-ready');
      return;
    }

    if (typeof MessageChannel !== 'function') {
      showError('This browser cannot create a secure file viewer channel.');
      return;
    }

    var messageChannel = new MessageChannel();
    parentPort = messageChannel.port1;
    parentPort.addEventListener('message', onParentPortMessage);
    parentPort.start();
    postToParentWindow('nextcloud-file-viewer:ready', null, [messageChannel.port2]);
  }

  function announceDocumentLoaded() {
    // The parent independently waits for its matching iframe load event;
    // correctness must not depend on this task's scheduling order.
    window.setTimeout(function () {
      post('nextcloud-file-viewer:document-loaded');
    }, 0);
  }

  window.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      post(CLOSE_REQUEST_MESSAGE);
    }
  }, true);

  window.addEventListener('pagehide', function (event) {
    if (event.persisted) {
      return;
    }

    disposed = true;
    loadSequence += 1;
    if (workerPreparationController) {
      workerPreparationController.abort();
    }
    activeSandboxWorkers.forEach(function (worker) {
      worker.terminate();
    });
    activeSandboxWorkers.clear();
    sandboxWorkerObjectUrls.forEach(function (objectUrl) {
      NativeRevokeObjectURL(objectUrl);
    });
    sandboxWorkerObjectUrls.clear();
    sandboxWorkerPreparations.clear();
    if (parentPort) {
      parentPort.close();
      parentPort = null;
    }
  });

  announceReady();
  if (document.readyState === 'complete') {
    announceDocumentLoaded();
  } else {
    window.addEventListener('load', announceDocumentLoaded, { once: true });
  }
}());
