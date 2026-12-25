// SPDX-License-Identifier: AGPL-3.0-or-later
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { contentKey, memoryCache, persistentCache } from '../src/cache.js'

const entry = (bytes) => ({ meshes: [], wires: new Float32Array(bytes / 4) })

afterEach(() => vi.unstubAllGlobals())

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
	it('keeps entries for the next visit', async () => {
		vi.stubGlobal('indexedDB', new IDBFactory())
		await persistentCache('t').set('a', entry(8))
		expect((await persistentCache('t').get('a')).wires).toHaveLength(2)
		expect(await persistentCache('t').get('b')).toBeUndefined()
	})

	it('empties itself when it is full', async () => {
		vi.stubGlobal('indexedDB', new IDBFactory())
		const c = persistentCache('t', 2)
		for (const key of ['a', 'b', 'c']) await c.set(key, entry(4))
		expect(await c.get('a')).toBeUndefined()
		expect(await c.get('c')).toBeDefined()
	})

	it('empties itself when the geometry gets too large', async () => {
		vi.stubGlobal('indexedDB', new IDBFactory())
		const c = persistentCache('t', 100, 100)
		await c.set('a', entry(40))
		await c.set('b', entry(40))
		await c.set('huge', entry(400))
		expect(await c.get('a')).toBeDefined()
		await c.set('c', entry(40))
		expect(await c.get('a')).toBeUndefined()
		expect(await c.get('c')).toBeDefined()
		expect(await c.get('huge')).toBeUndefined()
	})

	it('does nothing where there is no IndexedDB', async () => {
		vi.stubGlobal('indexedDB', undefined)
		const c = persistentCache()
		await c.set('a', entry(4))
		expect(await c.get('a')).toBeUndefined()
	})
})

describe('contentKey', () => {
	it('gives no key without crypto.subtle (plain http)', async () => {
		vi.stubGlobal('crypto', {})
		expect(await contentKey('1', new Uint8Array(1))).toBeNull()
	})
})
