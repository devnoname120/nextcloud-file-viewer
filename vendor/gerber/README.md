# Vendored tracespace browser bundles

This file is the upstream prebuilt browser bundle from the MIT-licensed
[tracespace](https://github.com/tracespace/tracespace) project. They are loaded
as classic scripts by the Gerber specialist renderer so that the app build does
not need Node `buffer`/`events` polyfills (the npm packages depend on
`readable-stream`).

| File | Upstream package | Version |
| --- | --- | --- |
| `gerber-to-svg.min.js` | `gerber-to-svg` | 4.2.8 |

The bundle is unmodified. `LICENSE.txt` is the license banner emitted by the
`gerber-to-svg` bundle build. Upstream is MIT; see
https://github.com/tracespace/tracespace/blob/master/LICENSE.
