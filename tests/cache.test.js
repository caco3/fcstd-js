// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { memoryCache, persistentCache } from '../src/cache.js'

const entry = (bytes) => ({ meshes: [], wires: new Float32Array(bytes / 4) })

describe('memoryCache', () => {
	it('drops the entry used longest ago', async () => {
		const c = memoryCache(100)
		await c.set('a', entry(40))
		await c.set('b', entry(40))
		await c.get('a')
		await c.set('c', entry(40))
		expect(await c.get('b')).toBeUndefined()
		expect(await c.get('a')).toBeDefined()
		expect(await c.get('c')).toBeDefined()
	})

	it('does not keep what can never fit', async () => {
		const c = memoryCache(100)
		await c.set('a', entry(400))
		expect(await c.get('a')).toBeUndefined()
	})
})

describe('persistentCache', () => {
	it('does nothing where there is no IndexedDB (the browser test covers the rest)', async () => {
		const c = persistentCache()
		await c.set('a', entry(4))
		expect(await c.get('a')).toBeUndefined()
	})
})
