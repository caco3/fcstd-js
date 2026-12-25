// SPDX-License-Identifier: AGPL-3.0-or-later

let client = null

/**
 * A conversion that takes longer than this is given up: a damaged shape can keep OpenCASCADE busy for ever.
 * Long enough for a large STEP file, which is converted in one piece.
 */
const TIMEOUT = 600000

class Slot {
	constructor(wasmUrl, retire) {
		this.pending = new Map()
		this.dead = false
		this.retire = retire
		this.timer = 0
		this.worker = new Worker(new URL('./occt.worker.js', import.meta.url), { type: 'module' })
		this.wasmUrl = wasmUrl
		this.worker.onmessage = (ev) => {
			const p = this.pending.get(ev.data.id)
			if (!p) return
			this.pending.delete(ev.data.id)
			if (ev.data.error) {
				// after a crash inside WebAssembly (out of memory, abort) the module cannot be trusted: no new work
				this.dead = true
				p.reject(new Error(ev.data.error))
			} else p.resolve(ev.data.result)
			this.watch()
		}
		this.worker.onerror = (ev) => this.fail(ev.message || 'OpenCASCADE worker failed')
	}

	get busy() {
		return this.pending.size
	}

	/** Restarts the time limit for the job the worker is on, and ends a worker that is used up. */
	watch() {
		clearTimeout(this.timer)
		if (this.pending.size) this.timer = setTimeout(() => this.fail('the conversion took too long'), TIMEOUT)
		else if (this.dead) this.fail('')
	}

	fail(message) {
		clearTimeout(this.timer)
		this.dead = true
		this.worker.terminate()
		for (const p of this.pending.values()) p.reject(new Error(message))
		this.pending.clear()
		this.retire(this)
	}

	post(id, job, message, transfer) {
		this.pending.set(id, job)
		if (this.pending.size === 1) this.watch()
		this.worker.postMessage(message, transfer)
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
	 * @param {'brep'|'mesh'|'step'|'stl'|'3mf'} [kind] brep and mesh: one shape out of an FCStd file; step, stl and 3mf: a whole file
	 * @param {object} [limits] for 3mf: see convert3mf
	 * @return {Promise<{success: boolean, meshes: object[], wires: Float32Array}>}
	 */
	convert(data, kind = 'brep', limits = undefined) {
		const usable = this.slots.filter((s) => !s.dead)
		let slot = usable.reduce((best, s) => (!best || s.busy < best.busy ? s : best), null)
		if (!slot || (slot.busy > 0 && usable.length < this.size)) {
			slot = new Slot(this.wasmUrl, (gone) => {
				this.slots = this.slots.filter((s) => s !== gone)
			})
			this.slots.push(slot)
		}
		return new Promise((resolve, reject) => {
			const id = ++this.next
			slot.post(id, { resolve, reject }, { id, buffer: data, kind, limits, wasmUrl: this.wasmUrl }, [data.buffer])
		})
	}

	terminate() {
		for (const s of [...this.slots]) s.fail('terminated')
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
