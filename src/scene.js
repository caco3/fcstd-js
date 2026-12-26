// SPDX-License-Identifier: AGPL-3.0-or-later
// A three.js scene that shows a FreeCAD file. No UI: the host app draws toolbar and object tree
// and drives this class (see README).
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { annotation } from './annotate.js'
import { contentKey, memoryCache, persistentCache } from './cache.js'
import { CONVERT_VERSION } from './convert.js'
import { loadOcct } from './occt.js'
import { rotateAbout } from './orbit.js'
import { buildTree, LIMITS, parseFcstd, readShape } from './parse.js'
import { formatOf, solidModel } from './solid.js'

/** Camera directions of the standard views (FreeCAD is Z-up). */
export const VIEWS = {
	iso: [1, -1, 0.8],
	front: [0, -1, 0],
	back: [0, 1, 0],
	top: [0, 0.0001, 1],
	bottom: [0, 0.0001, -1],
	left: [-1, 0, 0],
	right: [1, 0, 0],
}

const DEFAULT_COLOR = 0xc8ccd2
/** Opacity of an object that has been made see-through */
const SEE_THROUGH = 0.25
const EDGE_COLOR = 0x151820
const WIRE_COLOR = 0x3b82f6
// Above this many vertices an object with several instances is not merged into one mesh (memory)
const MERGE_LIMIT = 2e6

/** The matrix of an instance chain (see parseFcstd), outermost step first */
export function chainMatrix(chain) {
	const out = new THREE.Matrix4()
	const m = new THREE.Matrix4()
	for (const { p = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1], inverse } of chain) {
		m.compose(new THREE.Vector3(...p), new THREE.Quaternion(...q).normalize(), new THREE.Vector3(...s))
		out.multiply(inverse ? m.invert() : m)
	}
	return out
}

// the file's colours are what FreeCAD puts on the screen, i.e. sRGB
const rgb = (c) => new THREE.Color().setRGB(c.r / 255, c.g / 255, c.b / 255, THREE.SRGBColorSpace)

/** FreeCAD's line colour, unless it is (nearly) black or white and would vanish on a dark or light background */
function wireColor(c) {
	if (!c) return WIRE_COLOR
	const lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b
	return lum < 60 || lum > 215 ? WIRE_COLOR : (c.r << 16) | (c.g << 8) | c.b
}

/** Appends xyz triples, transformed, to a Float32Array */
function copyTransformed(target, offset, source, matrix, isNormal) {
	target.set(source, offset)
	if (!matrix) return
	const attr = new THREE.BufferAttribute(target.subarray(offset, offset + source.length), 3)
	if (isNormal) attr.applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix))
	else attr.applyMatrix4(matrix)
}

function joined(list) {
	const out = new Float32Array(list.reduce((n, x) => n + x.data.length, 0))
	let at = 0
	for (const { data, matrix } of list) {
		copyTransformed(out, at, data, matrix)
		at += data.length
	}
	return out
}

/**
 * One geometry out of several meshes, its triangles grouped by appearance.
 *
 * @param {{mesh: object, matrix: THREE.Matrix4|null, faceKeys: string[]|null, key: string}[]} draws
 * @param {string[]} keys appearance keys; the group's material index is the position in here
 */
function mergeMeshes(draws, keys) {
	const vertices = draws.reduce((n, d) => n + d.mesh.position.length / 3, 0)
	const position = new Float32Array(vertices * 3)
	const normal = new Float32Array(vertices * 3)
	const buckets = new Map()
	let base = 0
	let flat = false
	for (const { mesh, matrix, faceKeys, key } of draws) {
		copyTransformed(position, base * 3, mesh.position, matrix)
		if (mesh.normal) copyTransformed(normal, base * 3, mesh.normal, matrix, true)
		else flat = true
		const add = (k, from, to) => {
			if (!buckets.has(k)) buckets.set(k, [])
			buckets.get(k).push({ index: mesh.index.subarray(from, to), base })
		}
		if (faceKeys) faceKeys.forEach((k, f) => add(k, mesh.faces[f * 2] * 3, (mesh.faces[f * 2 + 1] + 1) * 3))
		else add(key, 0, mesh.index.length)
		base += mesh.position.length / 3
	}
	const index = new Uint32Array([...buckets.values()].flat().reduce((n, r) => n + r.index.length, 0))
	const g = new THREE.BufferGeometry()
	let at = 0
	for (const [key, ranges] of buckets) {
		const start = at
		for (const r of ranges) {
			for (let i = 0; i < r.index.length; i++) index[at + i] = r.index[i] + r.base
			at += r.index.length
		}
		g.addGroup(start, at - start, keys.indexOf(key))
	}
	g.setAttribute('position', new THREE.BufferAttribute(position, 3))
	g.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
	g.setIndex(new THREE.BufferAttribute(index, 1))
	if (flat) g.computeVertexNormals()
	return g
}

export class FcstdScene extends EventTarget {
	/**
	 * @param {HTMLCanvasElement} canvas
	 * @param {object} [options]
	 * @param {string} [options.wasmUrl] URL of occt-import-js.wasm
	 * @param {number|string} [options.background] CSS colour; null/undefined = transparent
	 * @param {boolean} [options.edges] draw edges (default true)
	 * @param {boolean} [options.wireframe] default false
	 * @param {boolean} [options.rotateAroundCursor] rotate around the point under the mouse and zoom towards it (default true);
	 *   false: classic orbit around the view centre
	 * @param {(path: string) => Promise<ArrayBuffer|null>} [options.resolve] fetches linked files (see parseFcstd)
	 * @param {{instances?: number, files?: number, bytes?: number}} [options.limits] see parseFcstd
	 * @param {boolean} [options.persistentCache] keep converted shapes in IndexedDB (default false: in memory only)
	 * @param {{get: (key: string) => Promise<object>, set: (key: string, value: object) => Promise<void>}} [options.cache]
	 *   own cache for converted shapes, instead of the built-in ones
	 */
	constructor(canvas, options = {}) {
		super()
		this.canvas = canvas
		this.options = options
		this.settings = { edges: options.edges !== false, wireframe: !!options.wireframe }
		this.model = null
		this.tree = []
		this.items = new Map() // object name -> { obj, group, loaded, own }
		this.selected = null
		this._disposed = false
		this._generation = 0 // counts clear(): work that was started for an earlier model stops
		this._cache = options.cache || (options.persistentCache ? persistentCache() : memoryCache())

		this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
		this.renderer.setPixelRatio(window.devicePixelRatio)
		this.scene = new THREE.Scene()
		this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1e7)
		this.camera.up.set(0, 0, 1)
		this.camera.position.set(200, -200, 150)
		this.controls = new OrbitControls(this.camera, canvas)
		this.controls.addEventListener('change', () => {
			this._moving()
			this.requestRender()
		})
		this._triangles = 0
		// The left button turns the view around the point under the mouse: done here (orbit.js), OrbitControls keeps pan and zoom.
		this._cursorRotate = options.rotateAroundCursor !== false
		if (this._cursorRotate) {
			this.controls.enableRotate = false
			this.controls.zoomToCursor = true
		}
		this.insetRight = 0
		this._culled = []
		this._pointers = new Set()
		this._rot = null
		this.scene.add(new THREE.HemisphereLight(0xffffff, 0x555566, 1.2))
		this.sun = new THREE.DirectionalLight(0xffffff, 2.0)
		this.scene.add(this.sun, this.sun.target)
		this.root = new THREE.Group()
		this.scene.add(this.root)
		this.axes = new THREE.AxesHelper(1)
		this.scene.add(this.axes)
		this.setBackground(options.background)

		this._ray = new THREE.Raycaster()
		this._down = null
		this._onDown = (e) => {
			this._down = [e.clientX, e.clientY]
			this._pointers.add(e.pointerId)
			this._rot = null
			if (this._cursorRotate && this._pointers.size === 1 && e.button === 0 && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
				const hit = this._pick(e)
				this._rot = { id: e.pointerId, x: e.clientX, y: e.clientY, pivot: hit ? hit.point.clone() : this.controls.target.clone() }
				canvas.setPointerCapture?.(e.pointerId)
			}
		}
		this._onMove = (e) => {
			const r = this._rot
			if (!r || e.pointerId !== r.id || this._pointers.size !== 1) return
			const h = canvas.clientHeight || 1
			this._moving()
			rotateAbout(this.camera, this.controls.target, r.pivot, (-2 * Math.PI * (e.clientX - r.x)) / h, (2 * Math.PI * (e.clientY - r.y)) / h)
			r.x = e.clientX
			r.y = e.clientY
			this.requestRender()
		}
		this._onUp = (e) => {
			this._pointers.delete(e.pointerId)
			if (this._rot?.id === e.pointerId) this._rot = null
			this._click(e)
		}
		this._onCancel = (e) => {
			this._pointers.delete(e.pointerId)
			if (this._rot?.id === e.pointerId) this._rot = null
		}
		canvas.addEventListener('pointerdown', this._onDown)
		canvas.addEventListener('pointermove', this._onMove)
		canvas.addEventListener('pointerup', this._onUp)
		canvas.addEventListener('pointercancel', this._onCancel)
		this._resizeObserver = new ResizeObserver(() => this.resize())
		this._resizeObserver.observe(canvas.parentElement || canvas)
		this.resize()
	}

	// ---- loading ----

	/**
	 * Loads a file (FCStd, STEP, STL or 3MF): parses it and tessellates the objects that are visible by default
	 * (the others when they are switched on). Dispatches "progress" ({done, total, label}) and, for an object whose shape cannot be converted, "problem" ({name, label, message}).
	 *
	 * Calling it again (or clear()) before it is done abandons the earlier load: that one still resolves, but adds nothing more.
	 *
	 * @param {ArrayBuffer|Uint8Array|Blob} buffer
	 * @param {object} [options]
	 * @param {string} [options.path] where the file is, for links to other files (see parseFcstd); its name tells a
	 *   STL, STEP or 3MF file whose content does not
	 */
	async load(buffer, options = {}) {
		this.clear()
		const generation = this._generation
		const superseded = () => this._disposed || generation !== this._generation
		const model = await this._parse(buffer, options.path || '')
		if (superseded()) return model
		this.model = model
		this.tree = buildTree(model)
		for (const obj of model.objects) {
			const group = new THREE.Group()
			group.name = obj.name
			this.root.add(group)
			this.items.set(obj.name, { obj, group, loaded: false, own: !!obj.visible, see: null })
		}
		this._applyVisibility()
		this.dispatchEvent(new CustomEvent('tree', { detail: this.tree }))
		for (const problem of model.problems) this.dispatchEvent(new CustomEvent('problem', { detail: problem }))
		if (model.missing.length) this.dispatchEvent(new CustomEvent('missing', { detail: { files: model.missing } }))
		const occt = await this._occt()
		if (superseded()) return model
		const todo = [...this.items.values()].filter((it) => it.group.visible && it.obj.hasShape)
		let done = 0
		const total = todo.length
		const queue = [...todo]
		let fitted = false
		// the workers convert several shapes at once; each result is shown as soon as it is there
		const run = async () => {
			for (let it = queue.shift(); it; it = queue.shift()) {
				if (superseded()) return
				this.dispatchEvent(new CustomEvent('progress', { detail: { done, total, label: it.obj.label } }))
				await this._ensureMesh(it, occt)
				if (superseded()) return
				done++
				if (!fitted && !it.empty) {
					fitted = true
					this.fit() // show the first part in view while the rest loads
				}
				await new Promise((r) => setTimeout(r)) // let the browser paint
			}
		}
		await Promise.all(Array.from({ length: Math.min(occt.size || 1, total) }, run))
		if (superseded()) return model
		this.dispatchEvent(new CustomEvent('progress', { detail: { done: total, total, label: '' } }))
		this.fit()
		return model
	}

	async _parse(buffer, path) {
		const whole = buffer instanceof Blob ? await buffer.arrayBuffer() : buffer
		const data = ArrayBuffer.isView(whole) ? new Uint8Array(whole.buffer, whole.byteOffset, whole.byteLength) : new Uint8Array(whole)
		const format = formatOf(data, path)
		if (format === 'fcstd') {
			return parseFcstd(whole, { resolve: this.options.resolve, path, limits: this.options.limits })
		}
		const limits = { ...LIMITS, ...this.options.limits }
		if (data.byteLength > limits.bytes) throw new Error('the file is too large')
		// the whole file is converted at once, so the whole result is kept in the cache
		// STL and 3MF results without edges, from before, are not used again
		const key = await contentKey(`${CONVERT_VERSION}-${format}${format === 'step' ? '' : '-edges'}`, data)
		let result = key && await this._cache.get(key)
		if (!result) {
			const label = path.split('/').pop() || format.toUpperCase()
			this.dispatchEvent(new CustomEvent('progress', { detail: { done: 0, total: 1, label } }))
			const occt = await this._occt()
			// a copy: the worker takes over what it is given
			result = await occt.convert(data.slice(), format, limits)
			if (!result.success) throw new Error(`the ${format.toUpperCase()} file could not be read`)
			if (key) this._cache.set(key, result)
		}
		return solidModel(result, path, limits.instances)
	}

	_occt() {
		return loadOcct({ wasmUrl: this.options.wasmUrl })
	}

	/** One object's shape converted, once however many links point at it, and kept in the cache. */
	_convert(doc, obj, occt) {
		this._tess ??= new Map()
		if (!this._tess.has(obj)) {
			this._tess.set(obj, (async () => {
				const kind = obj.shapeFile ? 'brep' : 'mesh'
				// hashed as it is in the zip, so that a cached shape is not even decompressed
				const entry = doc.zip.file(obj.shapeFile || obj.meshFile)._data
				const packed = entry.compressedContent instanceof Uint8Array
				const key = await contentKey(`${CONVERT_VERSION}-${kind}-${packed ? entry.compression.magic.charCodeAt(0) : 'raw'}`, packed ? entry.compressedContent : await readShape(doc, obj))
				let res = key && await this._cache.get(key)
				if (!res) {
					res = await occt.convert(await readShape(doc, obj), kind)
					if (!res?.success) throw new Error('the shape could not be read')
					if (key) this._cache.set(key, res)
				}
				return res
			})())
		}
		return this._tess.get(obj)
	}

	/** Everything an item draws: each instance's shape with its transform and appearance. */
	async _draws(it, occt) {
		const out = []
		for (const inst of it.obj.instances) {
			// the model it belongs to is gone: do not convert the rest of it
			if (this.items.get(it.obj.name) !== it) break
			const leaf = inst.doc.byName.get(inst.name)
			const matrix = inst.chain.length ? chainMatrix(inst.chain) : null
			// image planes, texts and dimensions are not shapes to convert
			if (leaf.image || leaf.note) {
				out.push({ objects: await annotation(inst.doc, leaf), matrix })
				continue
			}
			// what comes from a STEP or STL file is converted already
			const shape = leaf.shape || await this._convert(inst.doc, leaf, occt)
			const look = inst.material || leaf
			out.push({ shape, matrix, look, leaf, faces: !inst.material && leaf.faceColors, painted: inst.faces })
		}
		return out
	}

	/** Turns the draws of an item into as few three.js objects as possible: one mesh, edges and wires. */
	_build(it, draws) {
		const keys = []
		const materials = []
		const appearance = (colour, transparency) => {
			const key = `${colour.getHexString()}:${transparency}`
			if (!keys.includes(key)) {
				keys.push(key)
				materials.push(new THREE.MeshStandardMaterial({
					color: colour, metalness: 0.1, roughness: 0.6, side: THREE.DoubleSide,
					polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
					transparent: transparency > 0, opacity: 1 - transparency / 100,
					wireframe: this.settings.wireframe,
				}))
			}
			return key
		}
		const meshes = []
		const edges = []
		const wires = []
		for (const { shape, matrix, look, leaf, faces, painted } of draws.filter((d) => d.shape)) {
			const transparency = look.transparency || 0
			const colour = look.color ? rgb(look.color) : new THREE.Color(DEFAULT_COLOR)
			// one colour per face, if the file has exactly as many as the shape has faces
			const nFaces = shape.meshes.reduce((n, m) => n + m.faces.length / 2, 0)
			const faceColors = faces && faces.length === nFaces ? faces : null
			// single faces a link has coloured come on top
			const faceColor = (i) => painted?.[i] ? rgb(painted[i]) : faceColors ? rgb(faceColors[i]) : colour
			let face = 0
			for (const mesh of shape.meshes) {
				const faceKeys = (faceColors || painted) && Array.from({ length: mesh.faces.length / 2 }, () => appearance(faceColor(face++), transparency))
				meshes.push({ mesh, matrix, faceKeys, key: faceKeys ? null : appearance(colour, transparency) })
				// FreeCAD draws the edges of a mesh only in its "Flat Lines" mode
				edges.push({ data: leaf.meshFile && !leaf.meshEdges ? new Float32Array() : mesh.edges, matrix })
				this._triangles += mesh.index.length / 3
			}
			if (shape.wires.length) wires.push({ data: shape.wires, matrix, color: shape.meshes.length ? EDGE_COLOR : wireColor(leaf.lineColor) })
		}
		const add = (object, matrix) => {
			object.userData.name = it.obj.name
			if (matrix) {
				object.matrixAutoUpdate = false
				object.matrix.copy(matrix)
			}
			it.group.add(object)
		}
		const segments = (positions, color, flag) => {
			const g = new THREE.BufferGeometry()
			g.setAttribute('position', new THREE.BufferAttribute(positions, 3))
			const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color }))
			lines.userData[flag] = true
			return lines
		}
		const addMesh = (geometry, matrix) => {
			// only the materials this geometry uses
			const used = [...new Set(geometry.groups.map((g) => g.materialIndex))]
			for (const g of geometry.groups) g.materialIndex = used.indexOf(g.materialIndex)
			const mats = used.map((i) => materials[i])
			const mesh = new THREE.Mesh(geometry, mats.length === 1 ? mats[0] : mats)
			// image planes and the like are not, their materials stay as they are
			mesh.userData.isSurface = true
			add(mesh, matrix)
		}
		const addEdges = (positions, matrix) => {
			if (!positions.length) return
			const lines = segments(positions, EDGE_COLOR, 'isEdges')
			lines.visible = this.settings.edges && !this.settings.wireframe
			add(lines, matrix)
		}

		for (const { objects, matrix } of draws.filter((d) => d.objects)) {
			for (const object of objects) {
				// each instance has its own place: the object's own one inside that of the instance
				if (matrix) {
					const holder = new THREE.Group()
					holder.matrixAutoUpdate = false
					holder.matrix.copy(matrix)
					object.userData.name = it.obj.name
					holder.add(object)
					it.group.add(holder)
				} else add(object)
			}
		}

		const vertices = meshes.reduce((n, d) => n + d.mesh.position.length / 3, 0)
		if (meshes.length && (draws.length === 1 || vertices <= MERGE_LIMIT)) {
			addMesh(mergeMeshes(meshes, keys))
			addEdges(joined(edges))
		} else {
			// too big to copy for every instance
			meshes.forEach((d, i) => {
				addMesh(mergeMeshes([{ ...d, matrix: null }], keys), d.matrix)
				addEdges(edges[i].data, d.matrix)
			})
		}
		for (const color of new Set(wires.map((w) => w.color))) {
			add(segments(joined(wires.filter((w) => w.color === color)), color, 'isWire'))
		}
	}

	async _ensureMesh(it, occt) {
		if (it.loaded || !it.obj.hasShape) return
		it.loaded = true
		try {
			const draws = await this._draws(it, occt)
			if (this._disposed || this.items.get(it.obj.name) !== it) return
			this._build(it, draws)
			if (it.see !== null) this._opacity(it)
		} catch (e) {
			if (this.items.get(it.obj.name) !== it) return
			this._failed(it, e.message || String(e))
			return
		}
		it.empty = !it.group.children.length
		this.requestRender()
	}

	_failed(it, message) {
		console.warn('fcstd-js: could not convert', it.obj.name, message)
		it.error = message
		this.dispatchEvent(new CustomEvent('problem', { detail: { name: it.obj.name, label: it.obj.label, message } }))
	}

	/** Remove the current model. */
	clear() {
		this._generation++
		for (const it of this.items.values()) {
			it.group.traverse((o) => {
				o.geometry?.dispose()
				for (const m of [].concat(o.material || [])) {
					m.map?.dispose()
					m.dispose?.()
				}
			})
		}
		this.root.clear()
		this.items = new Map()
		this.model = null
		this.tree = []
		this.selected = null
		this._triangles = 0
		this._tess = new Map()
		this._culled = []
		this.requestRender()
	}

	// ---- visibility and selection ----

	/** @return {true|false|'mixed'} state of an object; containers are mixed when only some children are shown */
	state(name, known = new Map()) {
		const it = this.items.get(name)
		if (!it) return false
		if (known.has(name)) return known.get(name)
		// while it is being worked out: groups can contain each other
		known.set(name, it.own)
		// An object with a shape is a leaf (a PartDesign body lists its features as children, but shows the tip)
		const kids = it.obj.hasShape ? [] : it.obj.group.filter((c) => this.items.has(c))
		if (!kids.length) return it.own
		// a hidden part hides what is in it
		if (!it.own && this._hides(it)) return false
		const states = kids.map((c) => this.state(c, known))
		let result = 'mixed'
		if (states.every((s) => s === true)) result = true
		else if (states.every((s) => s === false)) result = false
		known.set(name, result)
		return result
	}

	/** Whether hiding this object hides the objects in it (parts and link groups do, plain groups do not) */
	_hides(it) {
		return it.obj.group.some((c) => this.items.get(c)?.obj.geoParent === it.obj.name) && it.obj.type !== 'PartDesign::Body'
	}

	/** Applies the objects' own visibility and that of the parts they are in to the scene. */
	_applyVisibility() {
		for (const it of this.items.values()) {
			let visible = it.own
			const seen = new Set()
			for (let p = this.items.get(it.obj.geoParent); visible && p && !seen.has(p); p = this.items.get(p.obj.geoParent)) {
				seen.add(p)
				if (this._hides(p)) visible = p.own
			}
			it.group.visible = visible
		}
	}

	/**
	 * Shows or hides an object. Showing a hidden part brings back what was visible in it; a container that shows
	 * nothing or only a part of its content shows or hides all of it. Converts shapes on first use.
	 */
	async setVisible(name, visible) {
		if (!this.items.has(name)) return
		this._switch(name, visible, new Set())
		this._applyVisibility()
		await this._loadShown()
		this.requestRender()
		this.dispatchEvent(new CustomEvent('visibility', { detail: name }))
	}

	/** Sets the objects' own visibility, each once. */
	_switch(name, visible, done) {
		const it = this.items.get(name)
		if (!it || done.has(name)) return
		done.add(name)
		const kids = it.obj.hasShape ? [] : it.obj.group.filter((c) => this.items.has(c))
		const wasHidden = !it.own && this._hides(it)
		it.own = visible
		// what is switched on must be seen: show the parts around it too
		if (visible) {
			const seen = new Set()
			for (let p = this.items.get(it.obj.geoParent); p && !seen.has(p); p = this.items.get(p.obj.geoParent)) {
				seen.add(p)
				p.own = true
			}
		}
		const keep = visible && wasHidden && kids.some((c) => this.state(c) !== false)
		if (!keep && (visible || !this._hides(it))) for (const c of kids) this._switch(c, visible, done)
	}

	/** Converts what has become visible and is not there yet. */
	async _loadShown() {
		const todo = [...this.items.values()].filter((it) => it.group.visible && !it.loaded && it.obj.hasShape)
		const generation = this._generation
		let done = 0
		for (const it of todo) {
			this.dispatchEvent(new CustomEvent('progress', { detail: { done, total: todo.length, label: it.obj.label } }))
			await new Promise((r) => setTimeout(r))
			await this._ensureMesh(it, await this._occt())
			if (generation !== this._generation) return
			done++
		}
		if (todo.length) this.dispatchEvent(new CustomEvent('progress', { detail: { done, total: todo.length, label: '' } }))
	}

	// ---- see-through ----

	/** The objects with a shape that an object is, or holds. */
	_shapes(name, done = new Set()) {
		const it = this.items.get(name)
		if (!it || done.has(name)) return []
		done.add(name)
		return it.obj.hasShape ? [it] : it.obj.group.flatMap((c) => this._shapes(c, done))
	}

	/** The meshes of an item's shape. */
	_surfaces(it) {
		const out = []
		it.group.traverse((o) => o.userData.isSurface && out.push(o))
		return out
	}

	/** Whether an item is see-through: as chosen, else as the file has it. */
	_seeThrough(it) {
		if (it.see !== null) return it.see
		const materials = this._surfaces(it).flatMap((o) => [].concat(o.material))
		return materials.length > 0 && materials.every((m) => m.transparent)
	}

	/**
	 * @return {true|false|'mixed'|null} whether what is shown of an object is see-through, by the file or as chosen;
	 *   null where there are no surfaces that could be, as with a sketch
	 */
	transparency(name) {
		// what is not converted yet may have surfaces
		const all = this._shapes(name).filter((it) => !it.loaded || this._surfaces(it).length)
		if (!all.length) return null
		const shown = all.filter((it) => this.state(it.obj.name))
		const see = (shown.length ? shown : all).map((it) => this._seeThrough(it))
		if (see.every((s) => !s)) return false
		return see.every(Boolean) ? true : 'mixed'
	}

	/**
	 * Makes an object, or everything in a container, see-through or solid, whatever the file says. One that the file
	 * has see-through is shown with the file's transparency. Only the view changes.
	 */
	setTransparent(name, on) {
		for (const it of this._shapes(name)) {
			it.see = on
			this._opacity(it)
		}
		this.requestRender()
		this.dispatchEvent(new CustomEvent('visibility', { detail: name }))
	}

	_opacity(it) {
		for (const m of this._surfaces(it).flatMap((o) => [].concat(o.material))) {
			const file = m.userData.file ??= { opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite }
			let next = { opacity: 1, transparent: false, depthWrite: true }
			if (it.see) next = file.transparent ? file : { opacity: SEE_THROUGH, transparent: true, depthWrite: false }
			if (m.transparent !== next.transparent) m.needsUpdate = true
			Object.assign(m, next)
		}
	}

	/** Selects (highlights) an object, or clears the selection with null. Selecting it again deselects. */
	select(name) {
		if (this.selected) this._highlight(this.selected, 0)
		this.selected = name && name !== this.selected ? name : null
		if (this.selected) this._highlight(this.selected, 0x1a4a8a)
		this.requestRender()
		this.dispatchEvent(new CustomEvent('select', { detail: this.selected }))
	}

	_highlight(name, hex) {
		this.items.get(name)?.group.traverse((o) => o.isMesh && [].concat(o.material).forEach((m) => m.emissive?.setHex(hex)))
	}

	/** The visible meshes and wires (not the edges of faces). */
	_drawn() {
		const out = []
		this.root.traverse((o) => {
			if (!o.isMesh && !o.userData.isWire) return
			for (let p = o; p && p !== this.root; p = p.parent) if (!p.visible) return
			out.push(o)
		})
		return out
	}

	/** The first visible mesh or wire under the mouse, or undefined. */
	_pick(e) {
		const r = this.canvas.getBoundingClientRect()
		this._ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera)
		// a wire is hit within about five pixels
		const distance = this.camera.position.distanceTo(this.controls.target)
		this._ray.params.Line.threshold = (distance * Math.tan((this.camera.fov * Math.PI) / 360) * 10) / (r.height || 1)
		return this._ray.intersectObjects(this._drawn(), false)[0]
	}

	_click(e) {
		if (!this._down || Math.hypot(e.clientX - this._down[0], e.clientY - this._down[1]) > 4) return
		const hit = this._pick(e)
		if (hit) this.select(hit.object.userData.name)
		else if (this.selected) this.select(null)
	}

	// ---- display settings ----

	setEdges(on) {
		this.settings.edges = on
		this._applySettings()
	}

	setWireframe(on) {
		this.settings.wireframe = on
		this._applySettings()
	}

	_applySettings() {
		this.root.traverse((o) => {
			if (o.isMesh && !o.userData.isNote) for (const m of [].concat(o.material)) m.wireframe = this.settings.wireframe
			if (o.userData.isEdges) o.visible = this.settings.edges && !this.settings.wireframe
		})
		this.requestRender()
	}

	/** @param {string|number|null} colour CSS colour, or null/undefined for a transparent canvas */
	setBackground(colour) {
		this.scene.background = null
		this.renderer.setClearColor(colour ?? 0x000000, colour === null || colour === undefined ? 0 : 1)
		this.requestRender()
	}

	// ---- camera ----

	_visibleBox() {
		const box = new THREE.Box3()
		this.root.updateMatrixWorld()
		for (const o of this._drawn()) box.expandByObject(o)
		return box
	}

	/**
	 * Frames the visible objects.
	 *
	 * @param {string|number[]} [view] name from VIEWS or a direction vector; default: keep the current direction
	 */
	fit(view) {
		const box = this._visibleBox()
		if (box.isEmpty()) return
		const dir = view
			? new THREE.Vector3(...(typeof view === 'string' ? VIEWS[view] : view))
			: this.camera.position.clone().sub(this.controls.target)
		if (dir.lengthSq() < 1e-6) dir.set(...VIEWS.iso)
		const c = box.getCenter(new THREE.Vector3())
		const r = box.getSize(new THREE.Vector3()).length() / 2 || 1
		// Tightest distance at which all eight corners of the box are inside the frustum
		dir.normalize()
		const up = this.camera.up
		const right = new THREE.Vector3().crossVectors(up, dir)
		if (right.lengthSq() < 1e-8) right.set(1, 0, 0)
		right.normalize()
		const vert = new THREE.Vector3().crossVectors(dir, right)
		// the free part of the canvas (panels float over the right side)
		const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1
		const freeW = Math.max(w - this.insetRight, w * 0.3)
		const tanFull = Math.tan((this.camera.fov * Math.PI) / 360)
		const tanV = tanFull
		const tanH = tanFull * (freeW / h)
		let dist = 0
		const p = new THREE.Vector3()
		for (let i = 0; i < 8; i++) {
			p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c)
			const z = p.dot(dir)
			dist = Math.max(dist, z + Math.abs(p.dot(right)) / tanH, z + Math.abs(p.dot(vert)) / tanV)
		}
		dist = Math.max(dist * 1.08, r * 0.1)
		this.camera.near = dist / 1000
		this.camera.far = dist * 100
		this.camera.updateProjectionMatrix()
		this.camera.position.copy(c).add(dir.normalize().multiplyScalar(dist))
		this.controls.target.copy(c)
		this.controls.update()
		this.axes.scale.setScalar(r * 0.4)
		this.axes.position.copy(box.min)
		this.requestRender()
	}

	/**
	 * Keeps a strip on the right free of the model (a floating panel), for fit() and the view centre.
	 *
	 * @param {number} right width in pixels
	 */
	setInsetRight(right) {
		this.insetRight = Math.max(0, right | 0)
		this._applyInset()
	}

	_applyInset() {
		const w = this.canvas.clientWidth, h = this.canvas.clientHeight
		if (!w || !h) return
		if (this.insetRight) this.camera.setViewOffset(w, h, this.insetRight / 2, 0, w, h)
		else this.camera.clearViewOffset()
		this.camera.updateProjectionMatrix()
		this.requestRender()
	}

	// ---- rendering ----

	resize() {
		const el = this.canvas.parentElement || this.canvas
		const w = el.clientWidth, h = el.clientHeight
		if (!w || !h) return
		this.renderer.setSize(w, h, false)
		this.camera.aspect = w / h
		this.camera.updateProjectionMatrix()
		this._applyInset()
		this.requestRender()
	}

	/**
	 * A heavy model is drawn at lower resolution and without its tiny objects while the camera moves,
	 * and in full again when it stops.
	 */
	_moving() {
		if (this._triangles < 100000 || this._disposed) return
		const dpr = window.devicePixelRatio || 1
		if (!this._low) {
			this._low = true
			this._cull()
			this.renderer.setPixelRatio(Math.max(0.5, dpr * 0.6))
			this.resize()
		}
		clearTimeout(this._lowTimer)
		this._lowTimer = setTimeout(() => {
			this._low = false
			// layers rather than "visible", which belongs to the user's settings
			for (const o of this._culled) o.layers.set(0)
			this._culled = []
			this.renderer.setPixelRatio(dpr)
			this.resize()
		}, 200)
	}

	/** Leaves out objects that would cover only a few pixels (frustum culling is three.js's own). */
	_cull() {
		const scale = (this.canvas.clientHeight || 1) / (2 * Math.tan((this.camera.fov * Math.PI) / 360))
		const sphere = new THREE.Sphere()
		this._culled = []
		for (const it of this.items.values()) {
			if (!it.group.visible || !it.group.children.length) continue
			it.sphere ??= new THREE.Box3().setFromObject(it.group).getBoundingSphere(new THREE.Sphere())
			sphere.copy(it.sphere)
			if ((2 * sphere.radius * scale) / (this.camera.position.distanceTo(sphere.center) || 1) >= 4) continue
			for (const o of it.group.children) {
				o.layers.set(1)
				this._culled.push(o)
			}
		}
	}

	requestRender() {
		if (this._raf || this._disposed) return
		this._raf = requestAnimationFrame(() => {
			this._raf = 0
			this.sun.position.copy(this.camera.position)
			this.sun.target.position.copy(this.controls.target)
			this.renderer.render(this.scene, this.camera)
		})
	}

	/** Frees everything. The scene cannot be used afterwards. */
	dispose() {
		this._disposed = true
		clearTimeout(this._lowTimer)
		cancelAnimationFrame(this._raf)
		this._resizeObserver.disconnect()
		this.canvas.removeEventListener('pointerdown', this._onDown)
		this.canvas.removeEventListener('pointermove', this._onMove)
		this.canvas.removeEventListener('pointerup', this._onUp)
		this.canvas.removeEventListener('pointercancel', this._onCancel)
		this.clear()
		this.controls.dispose()
		this.renderer.dispose()
	}
}
