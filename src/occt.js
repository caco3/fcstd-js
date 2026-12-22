// SPDX-License-Identifier: AGPL-3.0-or-later

let client = null

class OcctClient {
	constructor(wasmUrl) {
		this.wasmUrl = wasmUrl
		this.next = 0
		this.pending = new Map()
		this.worker = new Worker(new URL('./occt.worker.js', import.meta.url), { type: 'module' })
		this.worker.onmessage = (ev) => {
			const p = this.pending.get(ev.data.id)
			if (!p) return
			this.pending.delete(ev.data.id)
			if (ev.data.error) p.reject(new Error(ev.data.error))
			else p.resolve(ev.data.result)
		}
		this.worker.onerror = (ev) => {
			for (const p of this.pending.values()) p.reject(new Error(ev.message || 'OpenCASCADE worker failed'))
			this.pending.clear()
		}
	}

	/**
	 * Tessellates a BREP file.
	 *
	 * @param {Uint8Array} data the .brp content (transferred to the worker, do not reuse)
	 * @return {Promise<{success: boolean, meshes: object[]}>}
	 */
	ReadBrepFile(data) {
		return new Promise((resolve, reject) => {
			const id = ++this.next
			this.pending.set(id, { resolve, reject })
			this.worker.postMessage({ id, buffer: data, wasmUrl: this.wasmUrl }, [data.buffer])
		})
	}

	terminate() {
		this.worker.terminate()
	}
}

/**
 * Starts the OpenCASCADE worker (once).
 *
 * @param {object} [options]
 * @param {string} [options.wasmUrl] where the host serves occt-import-js.wasm (default: next to the worker script)
 * @return {OcctClient}
 */
export function loadOcct(options = {}) {
	client ??= new OcctClient(options.wasmUrl)
	return client
}
