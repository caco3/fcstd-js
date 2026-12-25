// SPDX-License-Identifier: AGPL-3.0-or-later
// What FreeCAD draws that is not a shape: image planes, texts and dimensions.
import * as THREE from 'three'
import { unpack } from './unpack.js'

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', bmp: 'image/bmp', gif: 'image/gif', webp: 'image/webp' }
// pixels per line of text in the texture
const FONT_PX = 64

const rgb = (value, fallback) => {
	if (value === undefined || value === null) return new THREE.Color(fallback)
	const v = Number(value) >>> 0
	return new THREE.Color().setRGB(((v >>> 24) & 255) / 255, ((v >>> 16) & 255) / 255, ((v >>> 8) & 255) / 255, THREE.SRGBColorSpace)
}
const num = (value, fallback) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : fallback)

function textured(texture, transparent, opacity = 1) {
	texture.colorSpace = THREE.SRGBColorSpace
	return new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, transparent: transparent || opacity < 1, opacity })
}

/** The picture of an Image::ImagePlane: a rectangle around the origin in the XY plane */
async function imagePlane(doc, obj) {
	const { file, width, height } = obj.image
	const bytes = await unpack(doc.zip.file(file))
	const type = MIME[file.split('.').pop().toLowerCase()]
	if (!type || !globalThis.createImageBitmap) throw new Error(`cannot show the picture ${file}`)
	// three.js cannot turn an ImageBitmap upside down itself
	const bitmap = await createImageBitmap(new Blob([bytes], { type }), { imageOrientation: 'flipY' })
	const texture = new THREE.Texture(bitmap)
	texture.flipY = false
	texture.needsUpdate = true
	const geometry = new THREE.PlaneGeometry(width || bitmap.width, height || bitmap.height)
	const mesh = new THREE.Mesh(geometry, textured(texture, type !== 'image/jpeg', 1 - (obj.transparency || 0) / 100))
	mesh.userData.isNote = true
	return mesh
}

/** Lines of text drawn on a canvas; null where there is no canvas to draw on (outside a browser) */
function textImage(lines, color, spacing) {
	const canvas = document.createElement('canvas')
	const ctx = canvas.getContext('2d')
	if (!ctx) return null
	const font = `${FONT_PX}px sans-serif`
	ctx.font = font
	const step = FONT_PX * 1.2 * spacing
	// a texture larger than 4096 pixels is not sure to work
	canvas.width = Math.min(4096, Math.ceil(Math.max(1, ...lines.map((l) => ctx.measureText(l).width))) + 4)
	canvas.height = Math.min(4096, Math.ceil(step * (lines.length - 1) + FONT_PX * 1.3))
	ctx.font = font
	ctx.fillStyle = `#${color.getHexString()}`
	ctx.textBaseline = 'alphabetic'
	lines.forEach((line, i) => ctx.fillText(line, 2, FONT_PX + i * step))
	return canvas
}

/**
 * Text lying in the XY plane, the baseline of its first line at y = 0.
 *
 * @param {string[]} lines
 * @param {object} style
 * @param {number} style.size height of the letters' em square in model units
 * @param {THREE.Color} style.color
 * @param {number} [style.align] 0 left, 1 centred, 2 right
 * @param {number} [style.spacing] between lines, in line heights
 */
function flatText(lines, { size, color, align = 0, spacing = 1 }) {
	const image = textImage(lines, color, spacing)
	if (!image) return null
	const scale = size / FONT_PX
	const w = image.width * scale, h = image.height * scale
	const geometry = new THREE.PlaneGeometry(w, h)
	// left, centred or right of the origin
	geometry.translate(w * (0.5 - align / 2), FONT_PX * scale - h / 2, 0)
	const mesh = new THREE.Mesh(geometry, textured(new THREE.CanvasTexture(image), true))
	mesh.userData.isNote = true
	return mesh
}

/** Text that always faces the viewer and keeps its size in pixels */
function screenText(lines, { size, color, align = 0, spacing = 1 }) {
	const image = textImage(lines, color, spacing)
	if (!image) return null
	const texture = new THREE.CanvasTexture(image)
	texture.colorSpace = THREE.SRGBColorSpace
	const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, sizeAttenuation: false }))
	sprite.center.set(align / 2, 1 - FONT_PX / image.height)
	const height = (size * image.height) / FONT_PX
	sprite.scale.set((height / 600) * (image.width / image.height), height / 600, 1)
	sprite.onBeforeRender = (renderer, scene, camera) => {
		const unit = (2 * Math.tan((camera.fov * Math.PI) / 360)) / (renderer.domElement.clientHeight || 600)
		sprite.scale.set(image.width * (size / FONT_PX) * unit, height * unit, 1)
		sprite.updateMatrixWorld()
	}
	// picked and framed like a line
	sprite.userData.isWire = true
	return sprite
}

function segments(points, color) {
	const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color }))
	lines.userData.isWire = true
	return lines
}

/** The end of a dimension line at `at`, pointing along `dir`. type: FreeCAD's Dot, Circle, Arrow, Tick, Tick-2, None */
function arrow(at, dir, type, size, color) {
	if (type === 5 || !(size > 0)) return null
	const material = new THREE.MeshBasicMaterial({ color })
	let mesh
	if (type === 2) {
		const geometry = new THREE.ConeGeometry(size / 2, size * 2, 12)
		geometry.translate(0, -size, 0)
		mesh = new THREE.Mesh(geometry, material)
		mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
	} else mesh = new THREE.Mesh(new THREE.SphereGeometry(size, 12, 8), material)
	mesh.position.copy(at)
	mesh.userData.isNote = true
	return mesh
}

const vec = (a) => new THREE.Vector3(...(a || [0, 0, 0]))

function formatted(value, unit, view) {
	const factor = { mm: 1, cm: 0.1, m: 0.001, in: 1 / 25.4 }[view.UnitOverride] || 1
	const shownUnit = unit === '°' ? '°' : factor === 1 ? 'mm' : view.UnitOverride
	const number = (value * (unit === '°' ? 1 : factor)).toFixed(Math.min(12, Math.max(0, num(view.Decimals, 2))))
	const dim = view.ShowUnit === 'false' ? number : `${number}${unit === '°' ? '' : ' '}${shownUnit}`
	return view.Override ? view.Override.replace('$dim', dim) : dim
}

/** Text of a dimension, lying in the plane with the given normal, along `dir`, turned so that it reads from the front */
function label(text, at, dir, normal, style, gap) {
	const mesh = flatText([text], { ...style, align: 1 })
	if (!mesh) return null
	const x = dir.clone().normalize()
	if (x.x < -1e-9 || (Math.abs(x.x) <= 1e-9 && x.y < 0)) x.negate()
	const y = new THREE.Vector3().crossVectors(normal, x).normalize()
	mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)))
	mesh.position.copy(at).addScaledVector(y, gap)
	return mesh
}

function dimension(note) {
	const view = note.view
	const color = rgb(view.LineColor, 0x21305e)
	const style = { size: num(view.FontSize, 3.5) * num(view.ScaleMultiplier, 1), color: rgb(view.TextColor, 0x000000) }
	const scale = num(view.ScaleMultiplier, 1)
	const ends = [num(view.ArrowTypeStart ?? view.ArrowType, 0), num(view.ArrowTypeEnd ?? view.ArrowType, 0)]
	const sizes = [num(view.ArrowSizeStart ?? view.ArrowSize, 1) * scale, num(view.ArrowSizeEnd ?? view.ArrowSize, 1) * scale]
	const gap = num(view.TextSpacing, 1) * scale
	const normal = vec(note.normal || [0, 0, 1]).normalize()
	if (!normal.lengthSq()) normal.set(0, 0, 1)
	const out = []
	const line = []
	if (note.kind === 'angle') {
		const center = vec(note.center)
		const radius = vec(note.dimline).distanceTo(center)
		const x = new THREE.Vector3(1, 0, 0).addScaledVector(normal, -normal.x)
		if (x.lengthSq() < 1e-9) x.set(0, 1, 0)
		x.normalize()
		const y = new THREE.Vector3().crossVectors(normal, x)
		const at = (deg) => center.clone().addScaledVector(x, radius * Math.cos((deg * Math.PI) / 180)).addScaledVector(y, radius * Math.sin((deg * Math.PI) / 180))
		const span = (((note.last - note.first) % 360) + 360) % 360
		const steps = Math.max(2, Math.ceil(span / 5))
		for (let i = 0; i < steps; i++) line.push(at(note.first + (span * i) / steps), at(note.first + (span * (i + 1)) / steps))
		// the two sides of the angle
		line.push(center, at(note.first), center, at(note.first + span))
		const mid = note.first + span / 2
		const tangent = (deg) => at(deg + 90).sub(center).normalize()
		out.push(arrow(at(note.first), tangent(note.first).negate(), ends[0], sizes[0], color))
		out.push(arrow(at(note.first + span), tangent(note.first + span), ends[1], sizes[1], color))
		out.push(label(formatted(span, '°', view), at(mid), tangent(mid), normal, style, gap))
	} else {
		const start = vec(note.start), end = vec(note.end), through = vec(note.dimline)
		// radius and diameter are marked by their text only
		const radial = /^\s*(R|Ø)/.exec(view.Override || '')?.[1]
		const dir = end.clone().sub(start)
		if (!radial && vec(note.direction).lengthSq() > 0) dir.copy(vec(note.direction))
		if (!dir.lengthSq()) return []
		dir.normalize()
		const value = radial ? start.distanceTo(end) : Math.abs(end.clone().sub(start).dot(dir))
		if (radial) {
			line.push(start, end)
			out.push(arrow(end, dir, ends[1] === 5 ? ends[0] : ends[1], sizes[1], color))
			if (radial === 'Ø') out.push(arrow(start, dir.clone().negate(), ends[0], sizes[0], color))
			// on the line, as FreeCAD writes it
			out.push(label(formatted(value, 'mm', view), start.clone().add(end).multiplyScalar(0.5), dir, normal, style, gap))
		} else {
			// the measured points, moved onto the line through `dimline`
			const onto = (p) => through.clone().addScaledVector(dir, p.clone().sub(through).dot(dir))
			const a = onto(start), b = onto(end)
			for (const [from, to] of [[start, a], [end, b]]) {
				const out2 = to.clone().sub(from)
				const length = out2.length()
				if (length < 1e-9) continue
				out2.normalize()
				// ExtLines limits the extension lines to that length next to the dimension line
				const limit = Math.abs(num(view.ExtLines, 0)) * scale
				const begin = limit && limit < length ? to.clone().addScaledVector(out2, -limit) : from
				line.push(begin, to.clone().addScaledVector(out2, num(view.ExtOvershoot, 0) * scale))
			}
			if (view.ShowLine !== 'false') line.push(a, b)
			const along = b.clone().sub(a).normalize()
			out.push(arrow(a, along.clone().negate(), ends[0], sizes[0], color), arrow(b, along, ends[1], sizes[1], color))
			out.push(label(formatted(value, 'mm', view), a.clone().add(b).multiplyScalar(0.5), along, normal, style, gap))
		}
	}
	if (line.length) out.unshift(segments(line, color))
	return out.filter(Boolean)
}

function annotationText(note) {
	const view = note.view
	const style = { size: num(view.FontSize, 12), color: rgb(view.TextColor, 0x000000), align: num(view.Justification, 0), spacing: num(view.LineSpacing, 1) || 1 }
	const base = vec(note.position || note.basePosition)
	// an AnnotationLabel has its text away from the point it marks, joined by a line
	const at = base.clone().add(vec(note.textPosition))
	const text = screenText(note.lines, style)
	text?.position.copy(at)
	return [text, note.textPosition ? segments([base, at], style.color) : null].filter(Boolean)
}

/**
 * @param {object} doc parsed document the object is in
 * @param {object} obj an object with `image` or `note`
 * @return {Promise<THREE.Object3D[]>} in the object's own coordinates (dimensions: those of its container)
 */
export async function annotation(doc, obj) {
	if (obj.image) return [await imagePlane(doc, obj)]
	const note = obj.note
	if (note.kind === 'annotation') return annotationText(note)
	if (note.kind !== 'text') return dimension(note)
	const view = note.view
	const size = num(view.FontSize, 3.5) * num(view.ScaleMultiplier, 1)
	const style = { size, color: rgb(view.TextColor, 0x000000), align: num(view.Justification, 0), spacing: num(view.LineSpacing, 1) || 1 }
	// Draft's display mode 1 is "Screen": facing the viewer
	const text = num(view.DisplayMode, 0) === 1 ? screenText(note.lines, style) : flatText(note.lines, style)
	return text ? [text] : []
}
