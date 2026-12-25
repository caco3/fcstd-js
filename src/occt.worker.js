// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs OpenCASCADE (WebAssembly) off the main thread. Besides keeping the page responsive, this keeps the
// engine's use of `new Function` (embind) out of the page: a host with a strict Content-Security-Policy
// (Nextcloud) then needs no 'unsafe-eval' for its pages.
import occtimportjs from 'occt-import-js'
import { convertBrep, convertMesh, convertStep, convertStl, transferables } from './convert.js'
import { convert3mf } from './threemf.js'

let occt = null

self.onmessage = async (ev) => {
	const { id, buffer, wasmUrl, kind, limits } = ev.data
	try {
		let result
		if (kind === 'mesh') result = convertMesh(buffer)
		else if (kind === 'stl') result = convertStl(buffer, limits)
		else if (kind === '3mf') result = await convert3mf(buffer, limits)
		else {
			occt ??= await occtimportjs(wasmUrl ? { locateFile: () => wasmUrl } : {})
			result = kind === 'step' ? convertStep(occt, buffer) : convertBrep(occt, buffer)
		}
		self.postMessage({ id, result }, transferables(result))
	} catch (e) {
		self.postMessage({ id, error: String(e?.message || e) })
	}
}
