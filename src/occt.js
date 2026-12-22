// SPDX-License-Identifier: AGPL-3.0-or-later
import occtimportjs from 'occt-import-js'

let instance = null

/**
 * Loads the OpenCASCADE WebAssembly module once.
 *
 * @param {object} [options]
 * @param {string} [options.wasmUrl] where the host serves occt-import-js.wasm (default: next to the script)
 */
export function loadOcct(options = {}) {
	if (!instance) {
		instance = occtimportjs(options.wasmUrl ? { locateFile: () => options.wasmUrl } : {})
	}
	return instance
}
