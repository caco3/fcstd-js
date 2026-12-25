// SPDX-License-Identifier: AGPL-3.0-or-later
// One BREP or mesh file to drawable arrays. Runs in the worker: tessellation (OpenCASCADE), feature edges and wires.
import { BufferAttribute, BufferGeometry, EdgesGeometry, Vector3 } from 'three'
import { parseWires } from './brep.js'

/** Part of the cache key: change it when the result of convertBrep changes. */
export const CONVERT_VERSION = 2

/** Most triangles of an STL or 3MF file that edges are looked for in: it takes seconds and memory per million */
export const EDGE_TRIANGLES = 1e6

/**
 * Where the surface of a mesh folds by more than 30 degrees, and its open borders.
 *
 * @param {Float32Array} position nine numbers for each triangle
 * @return {Float32Array} six numbers for each line
 */
export function meshEdges(position) {
	const g = new BufferGeometry()
	g.setAttribute('position', new BufferAttribute(position, 3))
	return new Float32Array(new EdgesGeometry(g, 30).attributes.position.array)
}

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
	const edges = meshEdges(position)
	const faces = new Uint32Array(count ? [0, count - 1] : [])
	return { success: count > 0, meshes: count ? [{ position, normal, index, faces, edges }] : [], wires }
}

/** The buffers of a result, for transferring it between threads. */
export function transferables(result) {
	return [result.wires.buffer, ...result.meshes.flatMap((m) => [m.position, m.normal, m.index, m.faces, m.edges].filter(Boolean).map((a) => a.buffer))]
}

const colour = (c) => {
	// OpenCASCADE works in linear RGB; the model holds sRGB bytes, as FreeCAD's files do
	const srgb = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))
	return c ? { r: srgb(c[0]), g: srgb(c[1]), b: srgb(c[2]) } : null
}

/**
 * A STEP file: all of it at once, with the names, colours and structure it holds.
 *
 * @param {object} occt the occt-import-js module
 * @param {Uint8Array} data content of the file
 * @return {{success: boolean, root: {name: string, meshes: number[], children: object[]}, meshes: object[], wires: Float32Array}}
 *   root: the structure, its "meshes" are positions in the list of meshes; each mesh is like one of convertBrep, with
 *   name, color and faceColors
 */
export function convertStep(occt, data) {
	const res = occt.ReadStepFile(data, null)
	const meshes = (res?.success ? res.meshes : []).map((m) => {
		const position = new Float32Array(m.attributes.position.array)
		const index = new Uint32Array(m.index.array)
		const g = new BufferGeometry()
		g.setAttribute('position', new BufferAttribute(position, 3))
		g.setIndex(new BufferAttribute(index, 1))
		const faces = m.brep_faces || []
		const color = colour(m.color)
		return {
			name: m.name || '',
			color,
			faceColors: faces.some((f) => f.color) ? faces.map((f) => colour(f.color) || color || { r: 204, g: 204, b: 204 }) : null,
			position,
			normal: m.attributes.normal ? new Float32Array(m.attributes.normal.array) : null,
			index,
			faces: new Uint32Array(faces.flatMap((f) => [f.first, f.last])),
			edges: new Float32Array(position.length ? new EdgesGeometry(g, 30).attributes.position.array : 0),
		}
	})
	return { success: !!res?.success && meshes.some((m) => m.position.length), root: res?.root, meshes, wires: new Float32Array() }
}

/** The corners of the triangles of a binary or text STL file, nine numbers for each; null if it is neither */
function stlCorners(data) {
	const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
	const count = data.byteLength >= 84 ? dv.getUint32(80, true) : 0
	const needed = 84 + count * 50
	const text = new TextDecoder().decode(data.subarray(0, 6)).trimStart().startsWith('solid')
	// binary files may start with "solid" too: their size gives them away
	if (count && (needed === data.byteLength || (!text && needed < data.byteLength))) {
		const out = new Float32Array(count * 9)
		for (let i = 0; i < count; i++) {
			// the normal stored in front is often zero or wrong: it is computed from the corners
			for (let k = 0; k < 9; k++) out[i * 9 + k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true)
		}
		return out
	}
	if (!text) return null
	const values = []
	for (const m of new TextDecoder().decode(data).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) values.push(+m[1], +m[2], +m[3])
	return new Float32Array(values.slice(0, values.length - values.length % 9))
}

/**
 * An STL file: one mesh without colour or structure, shaded flat.
 *
 * @param {Uint8Array} data content of the file
 * @param {object} [limits]
 * @param {number} [limits.edgeTriangles] no edges are drawn for a mesh with more triangles
 * @return {ReturnType<typeof convertStep>}
 */
export function convertStl(data, limits = {}) {
	const position = stlCorners(data)
	const wires = new Float32Array()
	if (!position?.length || !position.every(Number.isFinite)) return { success: false, meshes: [], wires }
	const g = new BufferGeometry()
	g.setAttribute('position', new BufferAttribute(position, 3))
	g.computeVertexNormals() // not indexed: one normal per triangle
	const index = new Uint32Array(position.length / 3)
	for (let i = 0; i < index.length; i++) index[i] = i
	const mesh = {
		name: '',
		color: null,
		faceColors: null,
		position,
		normal: new Float32Array(g.attributes.normal.array),
		index,
		faces: new Uint32Array([0, index.length / 3 - 1]),
		edges: index.length / 3 <= (limits.edgeTriangles ?? EDGE_TRIANGLES) ? meshEdges(position) : new Float32Array(),
	}
	return { success: true, root: { name: '', meshes: [0], children: [] }, meshes: [mesh], wires }
}
