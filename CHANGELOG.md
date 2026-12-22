# Changelog

All notable changes to Universal File Viewer are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- Restored legacy binary PowerPoint (`.ppt`/`.pot`) previews in the sandboxed viewer. The wrapper now uses the engine's direct parsing path and loads per-file viewer options through `viewer.load()`, avoiding Flyfish 3.4.2's default-options overwrite of `source.options`.

## [0.5.10] - 2026-12-21

### Changed

- Updated Flyfish core, web-full, RTF capability, and specialist renderers from 3.2.2 to 3.4.2 (updating bundled `@flyfish-dev/cad-viewer` from 0.8.3 to 0.8.5), and refreshed compatible transitive dependencies and Playground samples to Flyfish 3.4.2.
- Updated Vite to 8.4.4 and the DOMPurify and minimatch overrides to 3.5.2 and 11.0.19.
- Updated the bundled CAD runtime path to `wasm/cad/0.8.5/` and the binary-PPT asset paths to Flyfish 3.4's `vendor/ppt/dist/` layout (`pptjs.mjs` and `pptjs.worker.js`).
- Integrated Flyfish 3.4's native Gerber, Excellon, and G-code EDA formats into the generated format settings and Nextcloud MIME inventory, bringing the enabled extension count from 274 to 305.

### Fixed

- Fixed garbled CJK text in DXF previews when R2007+ files declare a legacy `$DWGCODEPAGE` header while storing UTF-8 text (via `@flyfish-dev/cad-viewer` 0.8.4+).
- Fixed the missing DXF layer table and ignored layer visibility for turned-off layers (via `@flyfish-dev/cad-viewer` 0.8.4+).

## [0.5.9] - 2026-10-20

### Changed

- Updated Flyfish core, web-full, RTF capability, and specialist renderers from 3.1.2 to 3.2.2, with refreshed compatible transitive dependencies.
- Updated Playwright from 1.64.0 to 1.64.1 and the Playground samples to Flyfish 3.2.2.
- Integrated LRC lyrics preview into the generated format settings and MIME inventory, bringing the enabled extension count to 274.

### Fixed

- Fixed legacy binary Word files named `.docx`, including archive members, by picking up Flyfish's content-based Word parser dispatch (issue #5).
- Added regressions using identical binary Word bytes with `.doc` and `.docx` filenames, directly and inside ZIPs, plus live Nextcloud coverage.
- Copy and validate Flyfish's separate CAD/drawing asset packs, use the bundled CAD 0.8.3 runtime, and retain a stable sandbox-local DICOM decode-worker URL.
- Added packaging checks for required CAD and DICOM worker resources.

## [0.5.8] - 2026-10-14

### Changed

- Updated Vue to 3.5.44, Playwright to 1.64.0, and Vite to 8.3.4, with refreshed compatible transitive dependencies.
- Updated the DOMPurify and KaTeX overrides to 3.4.17 and 0.19.0.
- Verified the current Flyfish 3.1.2 format inventory: all 273 enabled extensions retain generated settings and MIME mappings; the unshipped experimental BPMN capability remains excluded.
- Reviewed Nextcloud 33–35 API changes and documented the supported server/PHP ranges; no Nextcloud 35-only API migration is required, so the minimum remains Nextcloud 33.

### Fixed

- Integrated sandbox-local workers for Apple Pages, Numbers, Keynote, Hangul HWP/HWPX, and WordPerfect, including previews opened inside archives.
- Resolve WordPerfect's structured libwpd parser assets against the hosted worker source instead of its sandbox-local blob URL.
- Include Excel XLA/XLAM add-ins in large-spreadsheet worker routing and guard office format aliases against upstream inventory changes.
- Correct Composer's PHP upper bound to allow all PHP 8.5 patch releases while excluding PHP 8.6.

## [0.5.7] - 2026-10-13

### Fixed

- Fixed intermittent startup failures by distinguishing the initial iframe load from subsequent navigation, including the EPUB bootstrap's two document loads.
- Wait for the authenticated document handshake and matching iframe load before transferring file bytes, and ignore stale load events from replaced frames.
- Prepare the fixed parser-worker inventory before opening archives so nested document, presentation, CAD, model, and spreadsheet previews can start sandbox-local workers.
- Added deterministic event-order tests and browser regressions exercising the shipped parent component, EPUB startup, nested PowerPoint rendering, and opaque CAD/OCCT workers.

## [0.5.6] - 2026-10-08

### Changed

- Updated Flyfish File Viewer and the specialist renderer packages from 3.1.1 to 3.1.2.
- Updated Nextcloud Router to 3.2.0, Nextcloud Vue to 9.13.1, Vue to 3.5.43, Playwright to 1.63.0, and Vite to 8.3.2, with refreshed compatible transitive dependencies.
- Enforced patched DOMPurify 3.4.16 and KaTeX 0.18.10 versions throughout the dependency graph.
- Kept unshipped opt-in renderers out of the generated supported-format inventory.
- Updated the Nextcloud Playground demo to install version 0.5.6 and use Flyfish 3.1.2 samples.

### Security

- Require confirmation that custom basemap URLs and keys are public browser configuration, withhold legacy unconfirmed credentials, load geo options only for geospatial files, and remove credential-bearing console output.
- Authorize releases using trusted signed annotated tags on protected main, build without publication credentials, and verify the approved artifact digest in a separate publication job.
- Serialize MIME mapping, ownership, and filecache updates; detect conflicting edits and atomically replace the mapping file while preserving its permissions and ownership.
- Confine the browser-test asset server to canonical viewer/runtime roots and limit CORS to opaque sandbox origins.

## [0.5.5] - 2026-09-14

### Added

- Added lazy, self-hosted previews for CHM help files, binary/executable inspection, Adobe and design formats, DICOM medical images, and cryptographic signature/evidence containers.

### Changed

- Updated Flyfish File Viewer from core 2.3.0/web-full 2.3.7 to 3.1.1 and refreshed the full transitive dependency lockfile.
- Kept specialist parser workers inside the existing opaque iframe boundary by preparing their self-hosted worker sources as frame-owned `blob:` workers on demand.
- Added an RTF compatibility bundle so RTF remains available with Flyfish 3.1.1's split optional capability loading.
- Pinned patched transitive versions of `adm-zip`, `fflate`, and `uuid` used by the DICOM dependency stack.
- Updated the Nextcloud Playground demo to install version 0.5.5 and use Flyfish 3.1.1 samples, including representative CHM, binary, design, DICOM, and signature files.

## [0.5.4] - 2026-09-01

### Fixed

- Added canonical MIME mappings for Flyfish 2.3.7's new FB2, HWP/HWPX, and WordPerfect extensions so supported-format generation succeeds.
- Added regression coverage against Flyfish's live supported-extension inventory so future dependency updates fail in unit tests before generated format files become stale.

## [0.5.3] - 2026-09-01

### Changed

- Updated Flyfish File Viewer from core 2.2.9/web-full 2.2.9 to core 2.3.0/web-full 2.3.7 and aligned dependency verification with Flyfish's independently versioned direct packages.
- Updated `@nextcloud/vue` from 9.9.0 to 9.10.0 and Vite from 8.2.1 to 8.2.2, with refreshed transitive dependency resolutions.
- Updated the Nextcloud Playground demo to install version 0.5.3 and use Flyfish 2.3.7 samples.

## [0.5.2] - 2026-08-25

### Changed

- Updated the Nextcloud Vue integration from 9.8.2 to 9.9.0 and Vue from 3.5.39 to 3.5.41.
- Updated the development toolchain to Playwright 1.62.1, TypeScript 7.0.2, and Vite 8.2.1.
- Updated the Nextcloud Playground demo to install version 0.5.2.

## [0.5.1] - 2026-08-18

### Changed

- Updated the bundled Flyfish File Viewer packages from 2.2.3 to 2.2.9.
- Use Flyfish CAD 0.8.0's versioned DWG and DWF runtime paths and resolve Flyfish's CAD/DOCX version queries to the already-prepared opaque worker assets.
- Updated the Nextcloud Playground demo to install version 0.5.1 and use Flyfish 2.2.9 samples.

## [0.5.0] - 2026-07-24

### Added

- Added legacy PowerPoint (`.ppt`) and tab-separated value (`.tsv`) previews to the generated format settings and Nextcloud MIME mappings.

### Changed

- Updated the bundled Flyfish File Viewer packages from 2.1.23 to 2.2.3, including the self-hosted PPT, OCCT model, PDF font, CAD, and EPUB runtime updates.
- Run the new STEP/IGES/BREP parser worker inside the existing opaque sandbox worker boundary.
- Use the legacy PPT renderer's asynchronous direct path inside the opaque iframe because its integrity-verifying Worker requires Web Crypto, which is unavailable to opaque Chromium workers.

## [0.4.0] - 2026-07-12

### Changed

- Replaced raw MIME controls with human-readable extension groups backed by stable app format identifiers.
- Resolve Viewer registrations from Nextcloud's effective extension-to-MIME mapping, including administrator overrides, and migrate existing disabled-MIME preferences.
- Register fallback extension-to-MIME mappings for every Flyfish-supported format while preserving administrator and future Nextcloud core mappings.
- Label MIME-colliding format groups with explicit extensions such as `DOC/DOT` and `C/CC` instead of generic MIME descriptions.
- Show Markdown alongside source and text formats in the `Code and text` section.
- Sort format names alphabetically within each settings section.
- Remove MIME-registration bookkeeping when the app is disabled or uninstalled while preserving administrator mappings and user format preferences.
- Avoid racing Nextcloud's queued Viewer registration when promoting Universal File Viewer ahead of built-in handlers.

## [0.3.1] - 2026-07-12

### Added

- Added source repository, user, administrator, developer, and discussion metadata.
- Added a complete AGPL-3.0-or-later licence file to the source and release archive.
- Added App Store and user-facing release changelogs from one canonical source file.
- Added an optimized App Store banner thumbnail.
- Added Composer homepage, documentation, issue tracker, and source support metadata.

### Changed

- Replaced the deprecated `agpl` licence alias with the exact `AGPL-3.0-or-later` SPDX identifier.
- Removed the obsolete raster app icon so Nextcloud consistently uses the maintained SVG glyphs.

## [0.3.0] - 2026-07-11

### Added

- Renamed the app to Universal File Viewer and refreshed its App Store artwork.
- Added automatic saving for geospatial basemap settings.
- Added request-scoped content security policies and sandbox-local parser workers.

### Security

- Hardened viewer communication with document-bound message channels and navigation fail-closed behavior.
- Moved EPUB rendering to an opaque `blob:null` bootstrap while preserving publisher styling and blocking chapter scripts.

## [0.2.0] - 2026-07-10

### Added

- Added Nextcloud 33 support, Vue 3 administration settings, release automation, and App Store artwork.

## [0.1.0] - 2026-07-09

### Added

- Initial App Store release with Flyfish-powered previews and grouped MIME settings.

[Unreleased]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.5.7...HEAD
[0.5.7]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.5.6...v0.5.7
[0.5.6]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.5.5...v0.5.6
[0.5.5]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.5.4...v0.5.5
[0.5.4]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.5.3...v0.5.4
[0.5.3]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.5.2...v0.5.3
[0.5.2]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/devnoname120/nextcloud-file-viewer/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/devnoname120/nextcloud-file-viewer/releases/tag/v0.1.0
