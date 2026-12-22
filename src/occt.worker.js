// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs OpenCASCADE (WebAssembly) off the main thread. Besides keeping the page responsive, this keeps the
// engine's use of `new Function` (embind) out of the page: a host with a strict Content-Security-Policy
// (Nextcloud) then needs no 'unsafe-eval' for its pages.
import occtimportjs from 'occt-import-js'

let occt = null

self.onmessage = async (ev) => {
	const { id, buffer, wasmUrl } = ev.data
	try {
		occt ??= await occtimportjs(wasmUrl ? { locateFile: () => wasmUrl } : {})
		self.postMessage({ id, result: occt.ReadBrepFile(buffer, null) })
	} catch (e) {
		self.postMessage({ id, error: String(e?.message || e) })
	}
}
