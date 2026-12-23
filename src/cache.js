// SPDX-License-Identifier: AGPL-3.0-or-later
// Caches converted shapes (see convertBrep) by the content of their BREP file.

const sizeOf = (r) => r.meshes.reduce((n, m) => n + [m.position, m.normal, m.index, m.faces, m.edges].reduce((s, a) => s + (a?.byteLength || 0), 0), r.wires.byteLength)

/**
 * A key that names the content itself: the CRC32 in a zip is only what the file claims, so one file could make the
 * cache give its shape for that of another.
 *
 * @param {string} prefix converter version and kind of file
 * @param {Uint8Array} data the content, compressed or not (the prefix says which)
 * @return {Promise<string|null>} null where the browser has no crypto.subtle (plain http): then nothing is cached
 */
export async function contentKey(prefix, data) {
	const subtle = globalThis.crypto?.subtle
	if (!subtle) return null
	const hash = new Uint8Array(await subtle.digest('SHA-256', data))
	return `${prefix}-${Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

/**
 * In memory, least recently used entries go first.
 *
 * @param {number} [maxBytes]
 */
export function memoryCache(maxBytes = 128 * 1024 * 1024) {
	const map = new Map()
	let bytes = 0
	return {
		async get(key) {
			const v = map.get(key)
			if (v) {
				map.delete(key)
				map.set(key, v)
			}
			return v
		},
		async set(key, value) {
			const size = sizeOf(value)
			if (size > maxBytes || map.has(key)) return
			map.set(key, value)
			bytes += size
			for (const [k, v] of map) {
				if (bytes <= maxBytes) break
				map.delete(k)
				bytes -= sizeOf(v)
			}
		},
	}
}

const done = (request) => new Promise((resolve, reject) => {
	request.onsuccess = () => resolve(request.result)
	request.onerror = () => reject(request.error)
})

/**
 * Kept in IndexedDB, so that a file opens faster the next time. Falls back to doing nothing where IndexedDB is not
 * usable (private windows, no permission). The browser holds geometry of the opened files until site data is cleared.
 *
 * @param {string} [name] database name
 * @param {number} [maxEntries] the store is emptied when it grows beyond this
 */
export function persistentCache(name = 'fcstd-js', maxEntries = 5000) {
	let db = null
	const open = () => {
		db ??= new Promise((resolve, reject) => {
			const request = globalThis.indexedDB.open(name, 1)
			request.onupgradeneeded = () => request.result.createObjectStore('shapes')
			request.onsuccess = () => resolve(request.result)
			request.onerror = () => reject(request.error)
		})
		return db
	}
	const store = async (mode) => (await open()).transaction('shapes', mode).objectStore('shapes')
	return {
		async get(key) {
			try {
				return await done((await store('readonly')).get(key))
			} catch {
				return undefined
			}
		},
		async set(key, value) {
			try {
				if (await done((await store('readonly')).count()) >= maxEntries) await done((await store('readwrite')).clear())
				await done((await store('readwrite')).put(value, key))
			} catch {
				// a full or unavailable database only costs speed
			}
		},
	}
}
