// SPDX-License-Identifier: AGPL-3.0-or-later
// STEP, STL and 3MF files: what was converted from them, in the form of a parsed FCStd document.

/** Deeper structures are cut off */
const MAX_DEPTH = 100

/**
 * The kind of a file, from its content; the name only decides where the content does not tell.
 *
 * @param {Uint8Array} data
 * @param {string} [path]
 * @return {'fcstd'|'step'|'stl'|'3mf'}
 */
export function formatOf(data, path = '') {
	if (data[0] === 0x50 && data[1] === 0x4b) {
		// two kinds of zip: a 3MF file names its model in the list of contents at the end
		if (/\.3mf$/i.test(path)) return '3mf'
		return !/\.fcstd$/i.test(path) && new TextDecoder().decode(data.subarray(-65536)).includes('3D/3dmodel.model') ? '3mf' : 'fcstd'
	}
	const head = new TextDecoder().decode(data.subarray(0, 64)).trimStart()
	if (head.startsWith('ISO-10303-21')) return 'step'
	const binaryStl = data.byteLength >= 84
		&& 84 + new DataView(data.buffer, data.byteOffset).getUint32(80, true) * 50 === data.byteLength
	if (/\.stl$/i.test(path) || head.startsWith('solid') || binaryStl) return 'stl'
	return /\.(step|stp)$/i.test(path) ? 'step' : 'fcstd'
}

/**
 * @param {Awaited<ReturnType<typeof import('./convert.js').convertStep>>} result
 * @param {string} path of the file, for the name of the document
 * @param {number} limit most shapes that are drawn
 * @return {object} like the result of parseFcstd; each object with a shape carries it as "shape"
 */
export function solidModel(result, path, limit) {
	const label = path.split('/').pop().replace(/\.(step|stp|stl|3mf)$/i, '')
	const model = { label, path, objects: [], byName: new Map(), missing: [], problems: [], hasGui: false, thumbnail: null }
	let shapes = 0
	const add = (name, extra) => {
		const obj = { name: `n${model.objects.length}`, label: name, type: 'Part::Feature', group: [], inputs: [], visible: true, hasShape: false, instances: [], ...extra }
		model.objects.push(obj)
		model.byName.set(obj.name, obj)
		return obj
	}
	const leaf = (i, name) => {
		const mesh = result.meshes[i]
		if (!mesh?.position.length || shapes >= limit) return null
		shapes++
		const obj = add(name || mesh.name || label, {
			hasShape: true,
			color: mesh.color,
			faceColors: mesh.faceColors,
			shape: { success: true, meshes: [mesh], wires: new Float32Array() },
		})
		obj.instances.push({ doc: model, name: obj.name, chain: [] })
		return obj
	}
	const walk = (node, depth) => {
		const meshes = node.meshes || []
		const children = node.children || []
		if (meshes.length === 1 && !children.length) return [leaf(meshes[0], node.name)].filter(Boolean)
		const group = node.name && add(node.name, { type: 'App::Part' })
		const inside = [
			...(depth < MAX_DEPTH ? children.flatMap((c) => walk(c, depth + 1)) : []),
			...meshes.map((i) => leaf(i)).filter(Boolean),
		]
		// a node without a name is only a wrapper
		if (!group) return inside
		for (const obj of inside) {
			group.group.push(obj.name)
			obj.geoParent = group.name
		}
		return [group]
	}
	walk(result.root, 0)
	if (shapes >= limit) model.problems.push({ name: '', label, message: `only the first ${limit} shapes are shown` })
	return model
}
