// SPDX-License-Identifier: AGPL-3.0-or-later
// 3MF files (a zip with XML) to the same form as a converted STEP file. Runs in the worker, which has no DOMParser:
// the XML is read tag by tag.
import JSZip from 'jszip'
import { EDGE_TRIANGLES, meshEdges } from './convert.js'
import { unpack } from './unpack.js'

// one XML part becomes a string of its size
const MAX_XML = 256 * 1024 * 1024
/** Triangles drawn, counting every copy: components that use components multiply */
const MAX_TRIANGLES = 20e6
const MAX_DEPTH = 32
/** Millimetres in one unit of the file */
const UNITS = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }
const GREY = { r: 204, g: 204, b: 204 }
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' }

const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) => {
	if (e[0] !== '#') return ENTITIES[e] ?? all
	const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
	return code <= 0x10ffff ? String.fromCodePoint(code) : all
})

/**
 * Calls open(name, attributes) and close(name) for every element; names without their namespace prefix.
 *
 * @param {string} xml
 * @param {(name: string, attributes: Record<string, string>) => void} open
 * @param {(name: string) => void} [close]
 */
function scan(xml, open, close) {
	const tag = /<!--[\s\S]*?-->|<(\/?)([^\s<>/!?]+)((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)>/g
	const attribute = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
	const local = (name) => name.slice(name.indexOf(':') + 1)
	for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
		if (m[2] === undefined) continue // a comment
		const name = local(m[2])
		if (m[1]) {
			close?.(name)
			continue
		}
		const attributes = {}
		attribute.lastIndex = 0
		for (let a = attribute.exec(m[3]); a; a = attribute.exec(m[3])) {
			if (!a[1].startsWith('xmlns')) attributes[local(a[1])] = decode(a[2] ?? a[3])
		}
		open(name, attributes)
		if (m[4]) close?.(name)
	}
}

/** "#RRGGBB" or "#RRGGBBAA"; the transparency is not used */
function colour(text) {
	const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(text || '')
	return m ? { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) } : null
}

/** The twelve numbers of a transform; points are rows: x' = x*m00 + y*m10 + z*m20 + m30 */
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
function matrix(text) {
	const m = (text || '').trim().split(/\s+/).map(Number)
	return m.length === 12 && m.every(Number.isFinite) ? m : IDENTITY
}

/** first a, then b */
function multiply(a, b) {
	const out = new Array(12)
	for (let row = 0; row < 4; row++) {
		for (let col = 0; col < 3; col++) {
			out[row * 3 + col] = a[row * 3] * b[col] + a[row * 3 + 1] * b[3 + col] + a[row * 3 + 2] * b[6 + col] + (row === 3 ? b[9 + col] : 0)
		}
	}
	return out
}

const clean = (path) => path.replace(/^\/+/, '')

/** The objects and colours of one model part */
function readPart(xml, part) {
	const objects = new Map() // id -> object
	const colours = new Map() // resource id -> colours
	const items = []
	let unit = 1
	let object = null
	let group = null
	scan(xml, (name, a) => {
		if (name === 'vertex') object?.vertices.push(Number(a.x), Number(a.y), Number(a.z))
		else if (name === 'triangle') object?.triangles.push(Number(a.v1), Number(a.v2), Number(a.v3), a.p1 === undefined ? null : [a.pid, Number(a.p1)])
		else if (name === 'model') unit = UNITS[a.unit] ?? 1
		else if (name === 'basematerials' || name === 'colorgroup') colours.set(a.id, group = [])
		else if (name === 'base') group?.push(colour(a.displaycolor))
		else if (name === 'color') group?.push(colour(a.color))
		else if (name === 'object') {
			object = { id: a.id, name: a.name || '', pid: a.pid, pindex: Number(a.pindex) || 0, vertices: [], triangles: [], components: [] }
			objects.set(a.id, object)
		} else if (name === 'component') object?.components.push({ part: a.path ? clean(a.path) : part, id: a.objectid, transform: matrix(a.transform) })
		else if (name === 'item') items.push({ part: a.path ? clean(a.path) : part, id: a.objectid, transform: matrix(a.transform), name: a.partnumber || '' })
	}, (name) => {
		if (name === 'object') object = null
		else if (name === 'basematerials' || name === 'colorgroup') group = null
	})
	return { objects, colours, items, unit }
}

/**
 * What Bambu Studio and OrcaSlicer keep beside the model: names and filament numbers of the objects and their parts.
 *
 * @return {Map<string, {name?: string, extruder?: number, parts: Map<string, {name?: string, extruder?: number}>}>}
 */
function slicerObjects(xml) {
	const objects = new Map()
	let object = null
	let part = null
	scan(xml, (name, a) => {
		if (name === 'object') objects.set(a.id, object = { parts: new Map() })
		else if (name === 'part') object?.parts.set(a.id, part = {})
		else if (name === 'metadata' && a.value) {
			const target = part || object
			if (target && a.key === 'name') target.name = a.value
			else if (target && a.key === 'extruder') target.extruder = Number(a.value)
		}
	}, (name) => {
		if (name === 'object') object = null
		else if (name === 'part') part = null
	})
	return objects
}

/** The colours of the filaments of a Bambu Studio or OrcaSlicer project, the first is filament 1 */
function filamentColours(json) {
	try {
		return JSON.parse(json).filament_colour.map(colour)
	} catch {
		return []
	}
}

/** One object in one place: corners, normals and a face for every colour */
function mesh(object, part, transform, name, triangles, filament) {
	const { vertices } = object
	const count = vertices.length / 3
	const groups = new Map() // "r,g,b" -> { colour, corners: vertex numbers }
	const own = object.pid === undefined ? null : part.colours.get(object.pid)?.[object.pindex]
	const source = object.triangles
	for (let i = 0; i < source.length; i += 4) {
		const corners = [source[i], source[i + 1], source[i + 2]]
		if (!corners.every((v) => Number.isInteger(v) && v >= 0 && v < count && [0, 1, 2].every((k) => Number.isFinite(vertices[v * 3 + k])))) continue
		const p = source[i + 3]
		const c = (p && part.colours.get(p[0] ?? object.pid)?.[p[1]]) || own || filament || null
		const key = c ? `${c.r},${c.g},${c.b}` : ''
		if (!groups.has(key)) groups.set(key, { colour: c, corners: [] })
		groups.get(key).corners.push(...corners)
	}
	const total = [...groups.values()].reduce((n, g) => n + g.corners.length, 0)
	if (!total) return null
	const position = new Float32Array(total * 3)
	const normal = new Float32Array(total * 3)
	// a mirroring transform turns the triangles inside out
	const m = transform
	const mirrored = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0
	const order = mirrored ? [0, 2, 1] : [0, 1, 2]
	const faces = []
	const faceColors = []
	let at = 0
	for (const g of groups.values()) {
		const first = at / 9
		for (let t = 0; t < g.corners.length; t += 3, at += 9) {
			for (let c = 0; c < 3; c++) {
				const v = g.corners[t + order[c]] * 3
				const x = vertices[v], y = vertices[v + 1], z = vertices[v + 2]
				for (let k = 0; k < 3; k++) position[at + c * 3 + k] = x * m[k] + y * m[3 + k] + z * m[6 + k] + m[9 + k]
			}
			const p = position.subarray(at, at + 9)
			const u = [p[3] - p[0], p[4] - p[1], p[5] - p[2]]
			const w = [p[6] - p[0], p[7] - p[1], p[8] - p[2]]
			const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
			const length = Math.hypot(...n) || 1
			for (let c = 0; c < 9; c++) normal[at + c] = n[c % 3] / length
		}
		faces.push(first, at / 9 - 1)
		faceColors.push(g.colour || GREY)
	}
	triangles.left -= total / 3
	// one budget for all objects of the file
	const outlined = total / 3 <= triangles.edges
	if (outlined) triangles.edges -= total / 3
	const index = new Uint32Array(total)
	for (let i = 0; i < total; i++) index[i] = i
	const colours = groups.size > 1
	return {
		name,
		color: colours ? null : [...groups.values()][0].colour,
		faceColors: colours ? faceColors : null,
		position,
		normal,
		index,
		faces: new Uint32Array(faces),
		edges: outlined ? meshEdges(position) : new Float32Array(),
	}
}

/**
 * A 3MF file: what its build list places, with the names, colours and structure of the objects.
 *
 * @param {Uint8Array} data content of the file
 * @param {object} [limits]
 * @param {number} [limits.bytes] most the XML parts may be together when unpacked
 * @param {number} [limits.instances] most objects that are placed
 * @param {number} [limits.triangles] most triangles of all placed objects together
 * @param {number} [limits.edgeTriangles] most triangles that edges are looked for in
 * @return {Promise<ReturnType<typeof import('./convert.js').convertStep>>}
 */
export async function convert3mf(data, limits = {}) {
	const failed = { success: false, meshes: [], wires: new Float32Array() }
	const zip = await JSZip.loadAsync(data)
	let bytes = limits.bytes ?? 1024 * 1024 * 1024
	const text = async (path) => {
		const entry = zip.file(path)
		if (!entry) return null
		const size = entry._data?.uncompressedSize ?? Infinity
		if (size > MAX_XML || size > bytes) throw new Error('the file is too large')
		bytes -= size
		return new TextDecoder().decode(await unpack(entry))
	}

	let root = '3D/3dmodel.model'
	scan(await text('_rels/.rels') || '', (name, a) => {
		if (name === 'Relationship' && a.Type?.endsWith('/3dmodel') && a.Target) root = clean(a.Target)
	})
	const parts = new Map()
	const load = async (path) => {
		if (!parts.has(path)) {
			const xml = await text(path)
			parts.set(path, xml === null ? null : readPart(xml, path))
		}
		return parts.get(path)
	}
	const main = await load(root)
	if (!main) return failed
	const slicer = slicerObjects(await text('Metadata/model_settings.config') || '')
	const filaments = filamentColours(await text('Metadata/project_settings.config'))

	const meshes = []
	const triangles = { left: limits.triangles ?? MAX_TRIANGLES, edges: limits.edgeTriangles ?? EDGE_TRIANGLES }
	let places = (limits.instances ?? 50000) * 2
	const place = async (ref, transform, depth, { label, settings, extruder } = {}) => {
		const part = await load(ref.part)
		const object = part?.objects.get(ref.id)
		if (!object || depth > MAX_DEPTH || --places < 0 || triangles.left < object.triangles.length / 4) return null
		const node = { name: label || object.name || settings?.name || '', meshes: [], children: [] }
		// a part without a filament of its own is printed with that of its object
		const filament = settings?.extruder || extruder
		if (object.triangles.length) {
			const m = mesh(object, part, transform, node.name, triangles, filaments[filament - 1])
			if (m) node.meshes.push(meshes.push(m) - 1)
		}
		for (const component of object.components) {
			const child = await place(component, multiply(component.transform, transform), depth + 1,
				{ settings: settings?.parts?.get(component.id), extruder: filament })
			if (child) node.children.push(child)
		}
		return node.meshes.length || node.children.length ? node : null
	}
	const scale = [main.unit, 0, 0, 0, main.unit, 0, 0, 0, main.unit, 0, 0, 0]
	const children = []
	for (const item of main.items) {
		const node = await place(item, multiply(item.transform, scale), 0, { label: item.name, settings: slicer.get(item.id) })
		if (node) children.push(node)
	}
	return { success: meshes.length > 0, root: { name: '', meshes: [], children }, meshes, wires: new Float32Array() }
}
