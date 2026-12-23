// SPDX-License-Identifier: AGPL-3.0-or-later
// A three.js scene that shows a FreeCAD file. No UI: the host app draws toolbar and object tree
// and drives this class (see README).
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { loadOcct } from './occt.js'
import { rotateAbout } from './orbit.js'
import { buildTree, parseFcstd, readShape } from './parse.js'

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

function matrixOf(p, q, sc = [1, 1, 1]) {
	return new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion(...q).normalize(), new THREE.Vector3(...sc))
}

const DEFAULT_COLOR = 0xc8ccd2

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
	 * Loads a file: parses it and tessellates the objects that are visible by default
	 * (the others when they are switched on). Dispatches "progress" ({done, total, label}) and, for an object whose shape cannot be converted, "problem" ({name, label, message}).
	 *
	 * @param {ArrayBuffer|Uint8Array|Blob} buffer
	 */
	async load(buffer) {
		this.clear()
		const model = await parseFcstd(buffer)
		if (this._disposed) return model
		this.model = model
		this.tree = buildTree(model)
		for (const obj of model.objects) {
			const group = new THREE.Group()
			group.name = obj.name
			group.visible = !!obj.visible
			this.root.add(group)
			this.items.set(obj.name, { obj, group, loaded: false, own: !!obj.visible })
		}
		this.dispatchEvent(new CustomEvent('tree', { detail: this.tree }))
		const occt = await this._occt()
		const todo = [...this.items.values()].filter((it) => it.own && it.obj.hasShape)
		let done = 0
		const total = todo.length
		const queue = [...todo]
		let fitted = false
		// the workers convert several shapes at once; each result is shown as soon as it is there
		const run = async () => {
			for (let it = queue.shift(); it; it = queue.shift()) {
				if (this._disposed) return
				this.dispatchEvent(new CustomEvent('progress', { detail: { done, total, label: it.obj.label } }))
				await this._ensureMesh(it, occt)
				done++
				if (!fitted && !it.empty) {
					fitted = true
					this.fit() // show the first part in view while the rest loads
				}
				await new Promise((r) => setTimeout(r)) // let the browser paint
			}
		}
		await Promise.all(Array.from({ length: Math.min(occt.size || 1, total) }, run))
		if (this._disposed) return model
		this.dispatchEvent(new CustomEvent('progress', { detail: { done: total, total, label: '' } }))
		this.fit()
		return model
	}

	_occt() {
		return loadOcct({ wasmUrl: this.options.wasmUrl })
	}

	/** The tessellation of one object's shape, converted once however many links point at it. */
	_tessellate(obj, occt) {
		this._tess ??= new Map()
		if (!this._tess.has(obj.name)) {
			this._tess.set(obj.name, (async () => {
				const res = await occt.ReadBrepFile(await readShape(this.model, obj))
				if (!res || !res.success) throw new Error('the shape could not be read')
				// one colour per face, if the file has exactly as many as the shape has faces
				const nFaces = res.meshes.reduce((n, m) => n + (m.brep_faces?.length || 0), 0)
				const faceColors = obj.faceColors && obj.faceColors.length === nFaces ? obj.faceColors : null
				let face = 0
				return res.meshes.filter((m) => m.attributes.position.array.length).map((m) => {
					const g = new THREE.BufferGeometry()
					g.setAttribute('position', new THREE.Float32BufferAttribute(m.attributes.position.array, 3))
					if (m.attributes.normal) g.setAttribute('normal', new THREE.Float32BufferAttribute(m.attributes.normal.array, 3))
					g.setIndex(m.index.array)
					if (!m.attributes.normal) g.computeVertexNormals()
					let palette = null
					if (faceColors && m.brep_faces?.length) {
						palette = []
						for (const f of m.brep_faces) {
							const c = faceColors[face++]
							const key = (c.r << 16) | (c.g << 8) | c.b
							let idx = palette.findIndex((x) => x.key === key)
							if (idx < 0) idx = palette.push({ key, colour: new THREE.Color(c.r / 255, c.g / 255, c.b / 255) }) - 1
							g.addGroup(f.first * 3, (f.last - f.first + 1) * 3, idx)
						}
					} else if (m.brep_faces) face += m.brep_faces.length
					return { geometry: g, edges: new THREE.EdgesGeometry(g, 30), triangles: m.index.array.length / 3, palette }
				})
			})())
		}
		return this._tess.get(obj.name)
	}

	/** Adds the meshes of a shape to an item, each with the transform (a Matrix4) if there is one. */
	_addParts(it, parts, colourFrom, matrix) {
		const o = colourFrom
		const colour = o.color ? new THREE.Color(o.color.r / 255, o.color.g / 255, o.color.b / 255) : new THREE.Color(DEFAULT_COLOR)
		for (const part of parts) {
			this._triangles += part.triangles
			const material = (c) => new THREE.MeshStandardMaterial({
				color: c, metalness: 0.1, roughness: 0.6, side: THREE.DoubleSide,
				polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
				transparent: o.transparency > 0, opacity: 1 - o.transparency / 100,
				wireframe: this.settings.wireframe,
			})
			// per-face colours belong to the shape's own object, not to a link that has a colour of its own
			const mat = part.palette && colourFrom.faceColors ? part.palette.map((x) => material(x.colour)) : material(colour)
			const mesh = new THREE.Mesh(part.geometry, mat)
			mesh.userData.name = it.obj.name
			const lines = new THREE.LineSegments(part.edges, new THREE.LineBasicMaterial({ color: 0x151820 }))
			lines.userData.isEdges = true
			lines.visible = this.settings.edges && !this.settings.wireframe
			for (const m of [mesh, lines]) {
				if (matrix) {
					m.matrixAutoUpdate = false
					m.matrix.copy(matrix)
				}
				it.group.add(m)
			}
		}
	}

	async _ensureMesh(it, occt) {
		if (it.loaded || !it.obj.hasShape) return
		it.loaded = true
		const o = it.obj
		try {
			if (o.link) {
				const byName = new Map(this.model.objects.map((x) => [x.name, x]))
				const placement = o.placement ? matrixOf(o.placement.p, o.placement.q) : new THREE.Matrix4()
				const elements = o.link.elements || [{ p: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1] }]
				for (const name of o.link.leaves) {
					const leaf = byName.get(name)
					const parts = await this._tessellate(leaf, occt)
					// the saved shape carries its own placement; unless the link takes it over, undo it
					const undo = !o.link.transform && leaf.placement ? matrixOf(leaf.placement.p, leaf.placement.q).invert() : new THREE.Matrix4()
					for (const el of elements) {
						const m = placement.clone().multiply(matrixOf(el.p, el.q, el.s)).multiply(undo)
						this._addParts(it, parts, o.color ? o : leaf, m)
					}
				}
			} else {
				this._addParts(it, await this._tessellate(o, occt), o)
			}
		} catch (e) {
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
		for (const it of this.items.values()) {
			it.group.traverse((o) => {
				o.geometry?.dispose()
				for (const m of [].concat(o.material || [])) m.dispose?.()
			})
		}
		this.root.clear()
		this.items = new Map()
		this.model = null
		this.tree = []
		this.selected = null
		this._triangles = 0
		this._tess = new Map()
		this.requestRender()
	}

	// ---- visibility and selection ----

	/** @return {true|false|'mixed'} state of an object; containers are mixed when only some children are shown */
	state(name) {
		const it = this.items.get(name)
		if (!it) return false
		// An object with a shape is a leaf (a PartDesign body lists its features as children, but shows the tip)
		const kids = it.obj.hasShape ? [] : it.obj.group.filter((c) => this.items.has(c))
		if (!kids.length) return it.own
		const states = kids.map((c) => this.state(c))
		if (states.every((s) => s === true)) return true
		if (states.every((s) => s === false)) return false
		return 'mixed'
	}

	/** Shows or hides an object; for a container all its children. Tessellates on first use. */
	async setVisible(name, visible) {
		const it = this.items.get(name)
		if (!it) return
		it.own = visible
		it.group.visible = visible
		if (visible && !it.loaded && it.obj.hasShape) {
			this.dispatchEvent(new CustomEvent('progress', { detail: { done: 0, total: 1, label: it.obj.label } }))
			await new Promise((r) => setTimeout(r))
			await this._ensureMesh(it, await this._occt())
			this.dispatchEvent(new CustomEvent('progress', { detail: { done: 1, total: 1, label: '' } }))
		}
		if (!it.obj.hasShape) for (const c of it.obj.group) await this.setVisible(c, visible)
		this.requestRender()
		this.dispatchEvent(new CustomEvent('visibility', { detail: name }))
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

	/** The first visible mesh under the mouse, or undefined. */
	_pick(e) {
		const r = this.canvas.getBoundingClientRect()
		this._ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera)
		const meshes = []
		this.root.traverse((o) => {
			if (!o.isMesh) return
			for (let p = o; p && p !== this.root; p = p.parent) if (!p.visible) return
			meshes.push(o)
		})
		return this._ray.intersectObjects(meshes, false)[0]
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
			if (o.isMesh) for (const m of [].concat(o.material)) m.wireframe = this.settings.wireframe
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
		this.root.traverse((o) => {
			if (!o.isMesh) return
			for (let p = o; p && p !== this.root; p = p.parent) if (!p.visible) return
			box.expandByObject(o)
		})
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

	/** A heavy model is drawn at lower resolution while the camera moves, and sharp again when it stops. */
	_moving() {
		if (this._triangles < 100000 || this._disposed) return
		const dpr = window.devicePixelRatio || 1
		if (!this._low) {
			this._low = true
			this.renderer.setPixelRatio(Math.max(0.5, dpr * 0.6))
			this.resize()
		}
		clearTimeout(this._lowTimer)
		this._lowTimer = setTimeout(() => {
			this._low = false
			this.renderer.setPixelRatio(dpr)
			this.resize()
		}, 200)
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
