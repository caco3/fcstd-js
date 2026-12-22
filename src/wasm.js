// SPDX-License-Identifier: AGPL-3.0-or-later
// URL of the OpenCASCADE WebAssembly file as a Vite (or compatible bundler) resolves it: the bundler copies the file
// into the build output. Other hosts pass their own URL to FcstdScene / mountViewer ({ wasmUrl }).
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url'

export default wasmUrl
