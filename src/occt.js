// SPDX-License-Identifier: AGPL-3.0-or-later

let client = null

class Slot {
	constructor(wasmUrl) {
		this.busy = 0
		this.pending = new Map()
		this.worker = new Worker(new URL('./occt.worker.js', import.meta.url), { type: 'module' })
		this.wasmUrl = wasmUrl
		this.worker.onmessage = (ev) => {
			const p = this.pending.get(ev.data.id)
			if (!p) return
			this.pending.delete(ev.data.id)
			this.busy--
			if (ev.data.error) p.reject(new Error(ev.data.error))
			else p.resolve(ev.data.result)
		}
		this.worker.onerror = (ev) => {
			for (const p of this.pending.values()) p.reject(new Error(ev.message || 'OpenCASCADE worker failed'))
			this.pending.clear()
			this.busy = 0
		}
	}
}

/** A small pool of OpenCASCADE workers: shapes are converted in parallel, one at a time per worker. */
class OcctClient {
	constructor(wasmUrl) {
		this.wasmUrl = wasmUrl
		this.next = 0
		this.slots = []
		const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2
		/** how many conversions can run at once */
		this.size = Math.max(1, Math.min(6, cores - 1))
	}

	/**
	 * Converts a BREP file (see convertBrep).
	 *
	 * @param {Uint8Array} data the .brp or .bms content (transferred to the worker, do not reuse)
	 * @param {'brep'|'mesh'} [kind]
	 * @return {Promise<{success: boolean, meshes: object[], wires: Float32Array}>}
	 */
	convert(data, kind = 'brep') {
		let slot = this.slots.reduce((best, s) => (!best || s.busy < best.busy ? s : best), null)
		if (!slot || (slot.busy > 0 && this.slots.length < this.size)) {
			slot = new Slot(this.wasmUrl)
			this.slots.push(slot)
		}
		return new Promise((resolve, reject) => {
			const id = ++this.next
			slot.pending.set(id, { resolve, reject })
			slot.busy++
			slot.worker.postMessage({ id, buffer: data, kind, wasmUrl: this.wasmUrl }, [data.buffer])
		})
	}

	terminate() {
		for (const s of this.slots) s.worker.terminate()
		this.slots = []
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
