// SPDX-License-Identifier: AGPL-3.0-or-later
// One BREP or mesh file to drawable arrays. Runs in the worker: tessellation (OpenCASCADE), feature edges and wires.
import { BufferAttribute, BufferGeometry, EdgesGeometry, Vector3 } from 'three'
import { parseWires } from './brep.js'

/** Part of the cache key: change it when the result of convertBrep changes. */
export const CONVERT_VERSION = 1

/**
 * @param {object} occt the occt-import-js module
 * @param {Uint8Array} data content of a .brp file
 * @return {{success: boolean, meshes: {position: Float32Array, normal: Float32Array|null, index: Uint32Array, faces: Uint32Array, edges: Float32Array}[], wires: Float32Array}}
 *   faces: first and last triangle of each BREP face
 */
export function convertBrep(occt, data) {
	const res = occt.ReadBrepFile(data, null)
	const meshes = (res?.success ? res.meshes : []).filter((m) => m.attributes.position.array.length).map((m) => {
		const position = new Float32Array(m.attributes.position.array)
		const index = new Uint32Array(m.index.array)
		const g = new BufferGeometry()
		g.setAttribute('position', new BufferAttribute(position, 3))
		g.setIndex(new BufferAttribute(index, 1))
		return {
			position,
			normal: m.attributes.normal ? new Float32Array(m.attributes.normal.array) : null,
			index,
			faces: new Uint32Array((m.brep_faces || []).flatMap((f) => [f.first, f.last])),
			edges: new Float32Array(new EdgesGeometry(g, 30).attributes.position.array),
		}
	})
	let wires = new Float32Array()
	try {
		wires = parseWires(new TextDecoder().decode(data))
	} catch (e) {
		console.warn('fcstd-js: could not read the wires', e)
	}
	// OpenCASCADE reports failure for shapes without faces: fine as long as there is something to draw
	return { success: !!res?.success || wires.length > 0, meshes, wires }
}

const MESH_MAGIC = 0xA0B0C0D0

/**
 * A FreeCAD mesh kernel file (.bms): magic, version, 256 bytes of text, the numbers of points and triangles, the points
 * (3 floats each), the triangles (3 point and 3 neighbour indices each). Little endian. Shaded flat, as FreeCAD does.
 *
 * @param {Uint8Array} data content of the file
 * @return {ReturnType<typeof convertBrep>} the whole mesh as one face
 */
export function convertMesh(data) {
	const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
	const wires = new Float32Array()
	if (data.byteLength < 272 || dv.getUint32(0, true) !== MESH_MAGIC) return { success: false, meshes: [], wires }
	const points = dv.getUint32(264, true)
	const count = dv.getUint32(268, true)
	const facets = 272 + points * 12
	if (facets + count * 24 > data.byteLength) return { success: false, meshes: [], wires }
	const position = new Float32Array(count * 9)
	const normal = new Float32Array(count * 9)
	const a = new Vector3(), b = new Vector3()
	for (let f = 0; f < count; f++) {
		for (let c = 0; c < 3; c++) {
			const point = dv.getUint32(facets + f * 24 + c * 4, true)
			if (point >= points) return { success: false, meshes: [], wires }
			for (let k = 0; k < 3; k++) position[f * 9 + c * 3 + k] = dv.getFloat32(272 + point * 12 + k * 4, true)
		}
		const p = position.subarray(f * 9, f * 9 + 9)
		a.set(p[3] - p[0], p[4] - p[1], p[5] - p[2])
		b.set(p[6] - p[0], p[7] - p[1], p[8] - p[2])
		a.cross(b).normalize().toArray(normal, f * 9)
		normal.copyWithin(f * 9 + 3, f * 9, f * 9 + 3)
		normal.copyWithin(f * 9 + 6, f * 9, f * 9 + 3)
	}
	const index = new Uint32Array(count * 3).map((_, i) => i)
	const g = new BufferGeometry()
	g.setAttribute('position', new BufferAttribute(position, 3))
	const edges = new Float32Array(new EdgesGeometry(g, 30).attributes.position.array)
	const faces = new Uint32Array(count ? [0, count - 1] : [])
	return { success: count > 0, meshes: count ? [{ position, normal, index, faces, edges }] : [], wires }
}

/** The buffers of a result, for transferring it between threads. */
export function transferables(result) {
	return [result.wires.buffer, ...result.meshes.flatMap((m) => [m.position, m.normal, m.index, m.faces, m.edges].filter(Boolean).map((a) => a.buffer))]
}
