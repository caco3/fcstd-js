// SPDX-License-Identifier: AGPL-3.0-or-later
// The worker pool, with stand-in workers.
import { afterEach, describe, expect, it, vi } from 'vitest'

const workers = []
class FakeWorker {
	constructor() {
		this.sent = []
		workers.push(this)
	}

	postMessage(message) {
		this.sent.push(message)
	}

	terminate() {
		this.terminated = true
	}

	answer(data) {
		this.onmessage({ data: { id: this.sent.shift().id, ...data } })
	}
}

afterEach(() => vi.unstubAllGlobals())

describe('loadOcct', () => {
	it('spreads conversions over several workers and passes results and errors on', async () => {
		vi.stubGlobal('Worker', FakeWorker)
		vi.stubGlobal('navigator', { hardwareConcurrency: 3 })
		const { loadOcct } = await import('../src/occt.js')
		const pool = loadOcct({ wasmUrl: 'x.wasm' })
		expect(loadOcct()).toBe(pool)
		expect(pool.size).toBe(2)
		const jobs = [1, 2, 3].map(() => pool.convert(new Uint8Array(1)))
		expect(workers.map((w) => w.sent.length)).toEqual([2, 1])
		expect(workers[0].sent[0].wasmUrl).toBe('x.wasm')
		workers[0].answer({ result: 'one' })
		workers[1].answer({ error: 'broken' })
		workers[0].onerror({ message: 'crashed' })
		expect(pool.slots).toEqual([])
		await expect(jobs[0]).resolves.toBe('one')
		await expect(jobs[1]).rejects.toThrow('broken')
		await expect(jobs[2]).rejects.toThrow('crashed')
		pool.terminate()
	})
})

describe('a worker in trouble', () => {
	const pool = async () => {
		workers.length = 0
		vi.stubGlobal('Worker', FakeWorker)
		vi.stubGlobal('navigator', { hardwareConcurrency: 2 })
		vi.resetModules()
		return (await import('../src/occt.js')).loadOcct()
	}

	it('is ended when a conversion takes too long, and replaced', async () => {
		vi.useFakeTimers()
		try {
			const p = await pool()
			const stuck = p.convert(new Uint8Array(1))
			const failed = expect(stuck).rejects.toThrow('took too long')
			await vi.advanceTimersByTimeAsync(600000)
			await failed
			expect(workers[0].terminated).toBe(true)
			const next = p.convert(new Uint8Array(1))
			expect(workers).toHaveLength(2)
			workers[1].answer({ result: 'ok' })
			await expect(next).resolves.toBe('ok')
		} finally {
			vi.useRealTimers()
		}
	})

	it('gets no new work after an error', async () => {
		const p = await pool()
		const bad = p.convert(new Uint8Array(1))
		workers[0].answer({ error: 'out of memory' })
		await expect(bad).rejects.toThrow('out of memory')
		expect(workers[0].terminated).toBe(true)
		const pending = expect(p.convert(new Uint8Array(1))).rejects.toThrow('terminated')
		expect(workers).toHaveLength(2)
		p.terminate()
		await pending
	})
})
