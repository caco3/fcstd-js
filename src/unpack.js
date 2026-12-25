// SPDX-License-Identifier: AGPL-3.0-or-later
// Unpacking with an upper bound: a small zip can hold gigabytes.

/**
 * The content of one zip entry, given up as soon as it gets larger than the zip says it is: the limit on the size of
 * a file is checked against those declared sizes.
 *
 * @param {object} entry a JSZip file of a loaded zip
 * @return {Promise<Uint8Array>}
 */
export function unpack(entry) {
	const declared = entry._data?.uncompressedSize ?? Infinity
	return new Promise((resolve, reject) => {
		const chunks = []
		let size = 0
		const stream = entry.internalStream('uint8array')
		stream.on('data', (chunk) => {
			size += chunk.length
			if (size <= declared) return chunks.push(chunk)
			stream.pause()
			chunks.length = 0
			reject(new Error(`damaged file: ${entry.name} is larger than it says`))
		})
		stream.on('error', reject)
		stream.on('end', () => {
			const out = new Uint8Array(size)
			let at = 0
			for (const chunk of chunks) {
				out.set(chunk, at)
				at += chunk.length
			}
			resolve(out)
		})
		stream.resume()
	})
}
