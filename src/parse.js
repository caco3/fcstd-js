// SPDX-License-Identifier: AGPL-3.0-or-later
// FCStd parsing: zip + XML only, no rendering.
import JSZip from 'jszip'
import { unpack } from './unpack.js'

const GROUP_PROPS = new Set(['Group', 'ElementList'])
// Link properties that do NOT mean "this object is an input of the other one"
const NON_INPUT_LINK_PROPS = new Set(['Group', 'Origin', 'OriginFeatures', 'Tip', 'BaseFeature_dummy', 'AttachmentSupport', 'Support', 'Source', 'XSource'])

// Plain links; sub-element links (attachments, measurements, dimensions) do not make an object a child
const LINK_TYPES = new Set(['App::PropertyLink', 'App::PropertyLinkList', 'App::PropertyLinkChild', 'App::PropertyLinkListChild'])

function placementFromXml(pl) {
	const n = (a) => Number(pl.getAttribute(a)) || 0
	return { p: [n('Px'), n('Py'), n('Pz')], q: [n('Q0'), n('Q1'), n('Q2'), pl.getAttribute('Q3') === null ? 1 : n('Q3')] }
}

/** Upper bounds, so that a small or damaged file cannot use up memory or time (see the option "limits") */
export const LIMITS = {
	/** shapes drawn, counting every copy a link or array makes */
	instances: 50000,
	/** linked documents that are asked for */
	files: 100,
	/** size of the opened files together when unpacked */
	bytes: 1024 * 1024 * 1024,
}
// the XML files become a DOM tree many times their size
const MAX_XML = 256 * 1024 * 1024
const MAX_DEPTH = 100

class TooBig extends Error {}

/** Counts the work of expanding links; spend() refuses what would go beyond the bounds. */
function budget(instances) {
	let work = instances * 20
	return {
		instances,
		spend(n) {
			if (!(n <= work)) throw new TooBig()
			work -= n
		},
	}
}

function readDoubles(bytes, width) {
	if (bytes.byteLength < 4) return []
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const count = Math.min(dv.getUint32(0, true), Math.floor((bytes.byteLength - 4) / (8 * width)))
	return Array.from({ length: count }, (_, i) => Array.from({ length: width }, (_, k) => dv.getFloat64(4 + (i * width + k) * 8, true)))
}

/** A material list file (FreeCAD >= 1.0): uint32 count, then per material ambient, diffuse, specular, emissive (uint32 0xRRGGBBAA), shininess, transparency */
function readMaterials(bytes) {
	if (bytes.byteLength < 4) return []
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const n = Math.min(dv.getUint32(0, true), Math.floor((bytes.byteLength - 4) / 24))
	return Array.from({ length: n }, (_, i) => ({ color: colorFromUint(dv.getUint32(4 + i * 24 + 4, true)), transparency: Math.round(dv.getFloat32(4 + i * 24 + 20, true) * 100) || 0 }))
}

/** A colour list file: uint32 count, then uint32 0xRRGGBBAA each */
function readColors(bytes) {
	if (bytes.byteLength < 4) return []
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const count = Math.min(dv.getUint32(0, true), Math.floor((bytes.byteLength - 4) / 4))
	return Array.from({ length: count }, (_, i) => colorFromUint(dv.getUint32(4 + i * 4, true)))
}

/** A boost::dynamic_bitset as FreeCAD writes it: the first element is the rightmost character */
function bits(prop) {
	const v = prop.firstElementChild?.getAttribute('value') || ''
	return [...v].reverse().map((c) => c === '1')
}

function propValue(prop) {
	const c = prop.firstElementChild
	return c ? c.getAttribute('value') : null
}

function colorFromUint(v) {
	v = Number(v) >>> 0
	return { r: (v >>> 24) & 255, g: (v >>> 16) & 255, b: (v >>> 8) & 255 }
}

// Containers whose placement applies to what is in them
const GEO_TYPES = new Set(['App::Part', 'Assembly::AssemblyObject', 'Assembly::AssemblyLink'])
const isGeoContainer = (o) => GEO_TYPES.has(o.type) || o.type === 'PartDesign::Body' || (!!o.link && o.group.length > 0)

async function readFile(zip, name) {
	const f = name && zip.file(name)
	return f ? unpack(f) : null
}

async function readXml(entry, parser) {
	if (entry._data?.uncompressedSize > MAX_XML) throw new Error(`${entry.name} is too large`)
	return parser.parseFromString(new TextDecoder().decode(await unpack(entry)), 'application/xml')
}

/** Refuses a zip that unpacks to more than is left of the budget. */
function claimSize(zip, size) {
	for (const f of Object.values(zip.files)) size.left -= f._data?.uncompressedSize || 0
	if (size.left < 0) throw new Error('the file is too large when unpacked')
}

const vector = (p) => {
	const v = p.querySelector('PropertyVector')
	return v ? ['valueX', 'valueY', 'valueZ'].map((a) => Number(v.getAttribute(a)) || 0) : null
}
const strings = (p) => [...p.querySelectorAll('StringList > String')].map((x) => x.getAttribute('value'))

/** Texts and dimensions: what is needed to draw them, from the properties of the object */
function readNote(obj, props) {
	const find = (name) => [...props.children].find((p) => p.getAttribute('name') === name)
	const points = (names) => Object.fromEntries(names.map((n) => [n[0].toLowerCase() + n.slice(1), find(n) && vector(find(n))]))
	const number = (name) => Number(find(name) && propValue(find(name))) || 0
	const lines = find('LabelText') || (obj.type === 'App::FeaturePython' && !find('Shape') && find('Text'))
	if (lines && (obj.type.startsWith('App::Annotation') || obj.type === 'App::FeaturePython')) {
		const text = strings(lines)
		if (!text.length) return null
		if (obj.type === 'App::FeaturePython') return { kind: 'text', lines: text, view: {} }
		if (obj.type === 'App::Annotation') return { kind: 'annotation', lines: text, view: {}, ...points(['Position']) }
		return { kind: 'annotation', lines: text, view: {}, ...points(['BasePosition', 'TextPosition']) }
	}
	if (obj.type !== 'App::FeaturePython' || !find('Dimline')) return null
	if (find('Center') && find('FirstAngle')) {
		return { kind: 'angle', view: {}, ...points(['Center', 'Dimline', 'Normal']), first: number('FirstAngle'), last: number('LastAngle') }
	}
	if (!find('Start') || !find('End')) return null
	return { kind: 'length', view: {}, ...points(['Start', 'End', 'Dimline', 'Direction', 'Normal']) }
}

/** Reads one document: its objects with their properties, without relating them to other documents. */
async function readDocument(buffer, DomParser, size) {
	const zip = await JSZip.loadAsync(buffer)
	claimSize(zip, size)
	const docFile = zip.file('Document.xml')
	if (!docFile) throw new Error('Not a FreeCAD file: Document.xml missing')
	const parser = new DomParser()
	const doc = await readXml(docFile, parser)
	if (doc.querySelector('parsererror')) throw new Error('Document.xml could not be parsed')
	const label = doc.querySelector('Document > Properties > Property[name="Label"] > String')?.getAttribute('value') || ''

	// --- object list (types) ---
	const objects = new Map()
	for (const o of doc.querySelectorAll('Objects > Object')) {
		objects.set(o.getAttribute('name'), {
			name: o.getAttribute('name'),
			type: o.getAttribute('type') || '',
			label: o.getAttribute('name'),
			shapeFile: null,
			meshFile: null,
			meshEdges: false,
			image: null,
			note: null,
			group: [],
			inputs: new Set(),
			visible: null,
			color: null,
			lineColor: null,
			transparency: 0,
			parent: null,
			geoParent: null,
			placement: null,
			link: null,
			faceColors: null,
			instances: [],
		})
	}

	// --- object data ---
	const objData = doc.querySelector('ObjectData')
	if (objData) {
		for (const o of objData.children) {
			const obj = objects.get(o.getAttribute('name'))
			if (!obj) continue
			const props = o.querySelector('Properties')
			if (!props) continue
			// App::Link, App::LinkElement and everything with a link extension (Draft link arrays)
			const isLink = obj.type.startsWith('App::Link') || !!o.querySelector('Extensions > Extension[type^="App::Link"]')
			if (isLink) obj.link = { target: null, file: null, transform: false, scale: [1, 1, 1], files: {}, elements: null, count: 0, visibility: [], material: null, materials: [], coloured: [], faces: [] }
			obj.note = readNote(obj, props)
			if (obj.type === 'Image::ImagePlane') obj.image = { file: null, width: 0, height: 0 }
			for (const p of props.children) {
				const pname = p.getAttribute('name')
				const ptype = p.getAttribute('type') || ''
				const child = p.firstElementChild
				if (pname === 'Placement') {
					const pl = p.querySelector('PropertyPlacement')
					if (pl) obj.placement = placementFromXml(pl)
				} else if (isLink && pname === 'LinkedObject') {
					const x = p.querySelector('XLink, Link')
					if (x) {
						obj.link.file = x.getAttribute('file') || null
						obj.link.target = x.getAttribute('name') || x.getAttribute('value') || null
					}
				} else if (isLink && pname === 'LinkTransform') {
					obj.link.transform = propValue(p) === 'true'
				} else if (isLink && pname === 'ElementCount') {
					obj.link.count = Number(propValue(p)) || 0
				} else if (isLink && pname === 'VisibilityList') {
					obj.link.visibility = bits(p)
				} else if (isLink && pname === 'ScaleVector' && child) {
					const v = ['valueX', 'valueY', 'valueZ'].map((a) => Number(child.getAttribute(a) ?? 1))
					if (v.every((x) => Number.isFinite(x) && x !== 0)) obj.link.scale = v
				} else if (isLink && (pname === 'PlacementList' || pname === 'ScaleList')) {
					const f = child?.getAttribute('file')
					if (f) obj.link.files[pname] = f
				} else if (isLink && pname === 'ColoredElements') {
					// names like Face6, 1.Face6 (of one array element) or Pin.Face1 (of an object in the target)
					obj.link.coloured = [...p.querySelectorAll('Sub')].map((x) => x.getAttribute('value'))
				} else if (pname === 'Mesh' && ptype === 'Mesh::PropertyMeshKernel') {
					obj.meshFile = child?.getAttribute('file') || null
				} else if (obj.image && pname === 'ImageFile') {
					obj.image.file = child?.getAttribute('file') || null
				} else if (obj.image && (pname === 'XSize' || pname === 'YSize')) {
					obj.image[pname === 'XSize' ? 'width' : 'height'] = Number(propValue(p)) || 0
				} else if (pname === 'Label') {
					obj.label = propValue(p) || obj.name
				} else if (pname === 'Shape') {
					const part = p.querySelector('Part')
					const f = part && part.getAttribute('file')
					if (f) obj.shapeFile = f
				} else if (LINK_TYPES.has(ptype) || (pname === 'Base' && ptype.startsWith('App::PropertyLinkSub'))) {
					for (const l of p.querySelectorAll('Link, LinkSub')) {
						const v = l.getAttribute('value') || l.getAttribute('obj')
						if (!v) continue
						if (pname === 'Tip') obj.tip = v
						if (isLink && pname === 'Base' && !obj.link.target) obj.link.target = v
						if (GROUP_PROPS.has(pname)) obj.group.push(v)
						else if (!NON_INPUT_LINK_PROPS.has(pname)) obj.inputs.add(v)
					}
				}
			}
		}
	}

	// --- link placements (binary files: uint32 count, then 7 doubles x y z qx qy qz qw / 3 doubles per element) ---
	for (const o of objects.values()) {
		if (!o.link) continue
		const pf = await readFile(zip, o.link.files.PlacementList)
		const sf = await readFile(zip, o.link.files.ScaleList)
		const pls = pf ? readDoubles(pf, 7) : []
		const scs = sf ? readDoubles(sf, 3) : []
		if (pls.length) o.link.elements = pls.map((v, i) => ({ p: v.slice(0, 3), q: v.slice(3, 7), s: scs[i] || [1, 1, 1] }))
	}

	const hasGui = await readGui(zip, objects, parser)
	return { zip, label, objects: [...objects.values()], byName: objects, hasGui }
}

/** Colours and visibility from GuiDocument.xml. @return {Promise<boolean>} whether there is such data */
async function readGui(zip, objects, parser) {
	let hasGui = false
	const guiFile = zip.file('GuiDocument.xml')
	if (!guiFile) return hasGui
	const gdoc = await readXml(guiFile, parser)
	for (const vp of gdoc.querySelectorAll('ViewProviderData > ViewProvider')) {
		const obj = objects.get(vp.getAttribute('name'))
		if (!obj) continue
		hasGui = true
		const props = vp.querySelector('Properties')
		if (!props) continue
		const override = { on: false, material: null, appearance: null, list: [], file: null, colors: null }
		for (const p of props.children) {
			const n = p.getAttribute('name')
			if (n === 'Visibility') obj.visible = propValue(p) === 'true'
			else if (obj.note) obj.note.view[n] = propValue(p)
			else if (obj.link && (n === 'ShapeColor' || n === 'ShapeAppearance')) {
			// a link shows its target's colours; its own appearance is only what it would override them with
				if (n === 'ShapeAppearance') override.appearance = p.querySelector('MaterialList')?.getAttribute('file')
			} else if (n === 'ShapeColor' || n === 'LineColor') {
				const c = p.querySelector('PropertyColor')
				if (c) obj[n === 'ShapeColor' ? 'color' : 'lineColor'] = colorFromUint(c.getAttribute('value'))
			} else if (n === 'ShapeAppearance') {
				// FreeCAD >= 1.0: material list; use first diffuse colour if no ShapeColor
				if (!obj.color) {
					const m = p.querySelector('Material, MaterialList > *, [diffuseColor]')
					if (m && m.getAttribute('diffuseColor')) obj.color = colorFromUint(m.getAttribute('diffuseColor'))
				}
				// FreeCAD >= 1.0 keeps the list in a binary file
				const bytes = await readFile(zip, p.querySelector('MaterialList')?.getAttribute('file'))
				if (bytes) {
					const cols = readMaterials(bytes).map((m) => m.color)
					if (cols.length === 1 && !obj.color) obj.color = cols[0]
					else if (cols.length > 1) {
						obj.faceColors = cols
						obj.color ??= cols[0]
					}
				}
			} else if (n === 'DiffuseColor') {
				// older files: colour list file, uint32 count then 0xRRGGBBAA per face; used when there is more than one
				const bytes = await readFile(zip, p.querySelector('ColorList')?.getAttribute('file'))
				if (bytes && !obj.faceColors) {
					const list = readColors(bytes)
					if (list.length > 1) obj.faceColors = list
				}
			} else if (n === 'DisplayMode' && obj.meshFile) {
				// Shaded (FreeCAD's default for meshes), Wireframe, Flat Lines, Points
				obj.meshEdges = p.querySelector('Integer')?.getAttribute('value') === '2'
			} else if (n === 'Transparency') {
				obj.transparency = Number(propValue(p)) || 0
			} else if (n === 'OverrideMaterial') override.on = propValue(p) === 'true'
			else if (n === 'ShapeMaterial') override.material = p.firstElementChild
			else if (n === 'OverrideMaterialList') override.list = bits(p)
			else if (n === 'MaterialList') override.file = p.firstElementChild?.getAttribute('file')
			else if (n === 'OverrideColorList') override.colors = p.firstElementChild?.getAttribute('file')
		}
		// appearance overrides of links: for the whole link, or per array element
		if (!obj.link) continue
		const m = override.material
		if (override.on) {
			// FreeCAD >= 1.0 keeps the material in ShapeAppearance, older versions in ShapeMaterial
			const appearance = await readFile(zip, override.appearance)
			if (appearance) obj.link.material = readMaterials(appearance)[0] || null
			else if (m?.getAttribute('diffuseColor')) {
				obj.link.material = { color: colorFromUint(m.getAttribute('diffuseColor')), transparency: Math.round((Number(m.getAttribute('transparency')) || 0) * 100) }
			}
		}
		const bytes = override.list.includes(true) && await readFile(zip, override.file)
		if (bytes) obj.link.materials = readMaterials(bytes).map((x, i) => override.list[i] ? x : null)
		// colours of single faces, in the order of the names in ColoredElements
		const colors = obj.link.coloured.length && await readFile(zip, override.colors)
		if (colors) {
			const list = readColors(colors)
			obj.link.faces = obj.link.coloured.slice(0, list.length).map((sub, i) => ({ sub, color: list[i] }))
		}
	}
	return hasGui
}

/** Parents, default visibility and what a PartDesign body shows; within one document. */
function arrange(model) {
	const objects = model.byName
	for (const o of objects.values()) {
		for (const child of o.group) {
			const c = objects.get(child)
			if (!c) continue
			c.parent = o.name
			if (isGeoContainer(o)) c.geoParent = o.name
		}
	}
	const usedAsInput = new Set()
	for (const o of objects.values()) for (const i of o.inputs) usedAsInput.add(i)

	for (const o of objects.values()) {
		const file = o.shapeFile || o.meshFile || o.image?.file
		// texts and dimensions have no file, they are drawn from their properties
		o.ownShape = !!o.note || !!(file && model.zip.file(file)?._data.uncompressedSize > 0)
		if (o.visible === null) {
			// no GUI info (file saved headless): show only "final" shapes, and all containers
			o.visible = GEO_TYPES.has(o.type) || !!o.image || !!o.note || ((!!o.shapeFile || !!o.meshFile || !!o.link) && !usedAsInput.has(o.name) && !/Sketch|Spreadsheet/.test(o.type))
		}
	}
	// elements of a link array that exist as objects: FreeCAD saves them as hidden, the array says which are shown
	for (const o of objects.values()) {
		if (!o.link) continue
		o.group.forEach((name, i) => {
			const element = objects.get(name)
			if (element?.type === 'App::LinkElement') element.visible = o.link.visibility[i] !== false
		})
	}

	// PartDesign bodies: only the body's own shape (= its tip) is shown, features are intermediates
	for (const o of objects.values()) {
		if (o.type !== 'PartDesign::Body') continue
		const tip = objects.get(o.tip)
		// the body is drawn the way its tip is (the body's own appearance is only a default)
		if (tip?.faceColors) {
			o.faceColors = tip.faceColors
			o.color = tip.color
		} else if (tip?.color && !o.color) o.color = tip.color
		for (const c of o.group) {
			const co = objects.get(c)
			if (co) co.visible = false
		}
	}
}

/** The step of an instance chain that puts something into the coordinates of a container */
const stepOf = (o) => ({ ...(o.placement || { p: [0, 0, 0], q: [0, 0, 0, 1] }), s: o.link?.scale || [1, 1, 1] })
// a material for the whole of something replaces the face colours set further in
function under(work, instances, steps, material) {
	work.spend(instances.length)
	return instances.map((i) => ({ ...i, chain: [...steps, ...i.chain], material: material || i.material, faces: material ? null : i.faces }))
}

/**
 * The face colours of a link on top of an instance of it.
 *
 * @param {object} work the budget
 * @param {object} instance its path : the names from the link's target (or, in a container, its member) to the shape
 * @param {object} link
 * @param {number} element which array element or member of the container this is
 */
function painted(work, instance, link, element) {
	work.spend(link.faces.length >> 4)
	const faces = {}
	// colours for all elements first, so that those of one element win
	for (const indexed of [false, true]) {
		for (const { sub, color } of link.faces) {
			const names = sub.split('.')
			const face = /^Face(\d+)$/.exec(names.pop())
			const index = /^\d+$/.test(names[0]) ? Number(names.shift()) : null
			if (!face || (index !== null) !== indexed || (indexed && index !== element)) continue
			// inside a container the first name is the member, unless an index said which one
			const path = link.container && !indexed ? instance.path : instance.path.slice(link.container ? 1 : 0)
			if (names.join('.') === path.join('.')) faces[face[1] - 1] = color
		}
	}
	return Object.keys(faces).length ? { ...instance, faces: { ...instance.faces, ...faces } } : instance
}

/**
 * What an object draws, in the coordinates of its container (its own placement included): the shapes of itself,
 * of the target of a link, or of the visible objects in a container.
 */
function geometry(work, model, o, externals, seen) {
	const key = model.path + '#' + o.name
	if (seen.has(key)) return []
	if (seen.size >= MAX_DEPTH) throw new TooBig()
	work.spend(1)
	const path = new Set(seen).add(key)
	const members = () => {
		const out = []
		for (const c of o.group.map((n) => model.byName.get(n)).filter((c) => c && c.visible)) {
			const items = geometry(work, model, c, externals, path)
			work.spend(items.length)
			for (const i of items) out.push({ ...i, path: [c.name, ...i.path] })
			if (out.length > work.instances) throw new TooBig()
		}
		return out
	}
	// a mesh, an image and a text are saved without their placement, a shape with it
	const placed = o.placement && !o.shapeFile && (o.meshFile || o.image || o.note?.kind === 'text')
	const own = () => o.ownShape ? [{ doc: model, name: o.name, path: [], chain: placed ? [o.placement] : [], material: null, faces: null }] : []
	if (o.link) {
		// link groups, and arrays whose elements are objects
		if (o.group.length) return under(work, members(), [stepOf(o)], o.link.material).map((i) => painted(work, i, { ...o.link, container: true }, o.group.indexOf(i.path[0])))
		const doc = o.link.file ? externals.get(resolvePath(model.path, o.link.file)) : model
		const target = doc?.byName.get(o.link.target)
		if (!target) return own()
		let items = geometry(work, doc, target, externals, path)
		// the target carries its own placement; unless the link takes it over, undo it
		if (!o.link.transform && target.placement) items = under(work, items, [{ ...target.placement, inverse: true }])
		// check before making the copies
		const count = o.link.elements?.length || o.link.count || 1
		if (count * Math.max(items.length, 1) > work.instances) throw new TooBig()
		const elements = o.link.elements || Array(count).fill({})
		return elements.flatMap((el, i) => o.link.visibility[i] === false
			? []
			: under(work, items, [stepOf(o), el], o.link.materials[i] || o.link.material).map((x) => painted(work, x, o.link, i)))
	}
	if (o.ownShape) return own()
	return o.group.length ? under(work, members(), o.placement && isGeoContainer(o) ? [stepOf(o)] : []) : []
}

/** The instances of one object, placed within the containers it is in. */
function instancesOf(work, model, o, externals) {
	let list = geometry(work, model, o, externals, new Set())
	const seen = new Set()
	let child = o
	for (let p = model.byName.get(o.geoParent); p && !seen.has(p.name); p = model.byName.get(p.geoParent)) {
		if (seen.size >= MAX_DEPTH) throw new TooBig()
		seen.add(p.name)
		const name = child.name
		list = under(work, list, [stepOf(p)], p.link?.material).map((i) => ({ ...i, path: [name, ...i.path] }))
		if (p.link) list = list.map((i) => painted(work, i, { ...p.link, container: true }, p.group.indexOf(name)))
		child = p
	}
	return list
}

/** @return {{name: string, label: string, message: string}[]} the objects left out because of the bounds */
function collectInstances(work, model, externals, total) {
	const problems = []
	for (const o of model.objects) {
		const isContainer = o.group.length > 0 && (o.link || !o.ownShape)
		if (!isContainer) {
			try {
				const list = instancesOf(work, model, o, externals)
				if (total.count + list.length > work.instances) throw new TooBig()
				total.count += list.length
				o.instances = list
			} catch (e) {
				if (!(e instanceof TooBig)) throw e
				problems.push({ name: o.name, label: o.label, message: 'too many copies or too deeply nested' })
			}
		}
		o.hasShape = o.instances.length > 0
	}
	return problems
}

/** Path of a linked file, relative to the same base as the path of the document that links it */
function resolvePath(from, file) {
	const out = []
	for (const part of [...from.split('/').slice(0, -1), ...file.replace(/\\/g, '/').split('/')]) {
		if (part === '..' && out.length && out.at(-1) !== '..') out.pop()
		else if (part && part !== '.') out.push(part)
	}
	return (file.startsWith('/') ? '/' : '') + out.join('/')
}

/**
 * Reads the structure of a .FCStd file (a zip with Document.xml, GuiDocument.xml and one BREP file per shape).
 *
 * @param {ArrayBuffer|Uint8Array|Blob} buffer the file
 * @param {object} [options]
 * @param {typeof DOMParser} [options.DOMParser] XML parser class, for use outside a browser
 * @param {string} [options.path] where the file is, as understood by resolve
 * @param {(path: string) => Promise<ArrayBuffer|Uint8Array|Blob|null>} [options.resolve] fetches a file that the
 *   document links to. The path comes from the document and is not to be trusted: check it before reading.
 * @param {{instances?: number, files?: number, bytes?: number}} [options.limits] overrides of LIMITS
 * @return {Promise<{zip: object, label: string, objects: object[], hasGui: boolean, thumbnail: object|null, missing: string[], problems: object[]}>}
 *   missing: linked files that could not be read; problems: objects that are not drawn because of the limits
 */
export async function parseFcstd(buffer, options = {}) {
	const DomParser = options.DOMParser || globalThis.DOMParser
	const limits = { ...LIMITS, ...options.limits }
	const size = { left: limits.bytes }
	const model = await readDocument(buffer, DomParser, size)
	model.path = options.path || ''
	const externals = new Map([[model.path, model]])
	const missing = []
	let asked = 0
	const queue = [model]
	for (let doc = queue.shift(); doc; doc = queue.shift()) {
		arrange(doc)
		for (const o of doc.objects) {
			if (!o.link?.file) continue
			const path = resolvePath(doc.path, o.link.file)
			if (externals.has(path) || missing.includes(path)) continue
			try {
				const data = options.resolve && asked++ < limits.files && await options.resolve(path)
				if (!data) throw new Error('not available')
				const other = await readDocument(data, DomParser, size)
				other.path = path
				externals.set(path, other)
				queue.push(other)
			} catch {
				missing.push(path)
			}
		}
	}
	// the opened document first: it gets the budget before the documents it links to
	const work = budget(limits.instances)
	const problems = collectInstances(work, model, externals, { count: 0 })

	model.problems = problems
	model.missing = missing
	model.thumbnail = model.zip.file('thumbnails/Thumbnail.png')
	return model
}

/** The geometry file of an object: a BREP shape or a mesh */
export async function readShape(model, obj) {
	return unpack(model.zip.file(obj.shapeFile || obj.meshFile))
}

// Objects FreeCAD keeps out of the tree (they live inside an App::Origin)
const ORIGIN_TYPES = new Set(['App::Origin', 'App::Line', 'App::Plane', 'App::Point'])
// Drawings and measurements have nothing to show in 3D
const FLAT_TYPES = /^(TechDraw|Measure|Spreadsheet|Drawing)::|^App::Measure/

/**
 * The object hierarchy as FreeCAD's model tree shows it: an object sits under the group (App::Part, Body, Group)
 * that contains it, otherwise under the first object that uses it as input (the Fusion above its Extrusions, the
 * Extrusion above its Sketch). What nothing claims is a root. Objects without a shape (sketches, pages) are
 * listed too; the origin planes and axes are not.
 *
 * @return {{obj: object, children: object[]}[]} root nodes
 */
export function buildTree(model) {
	const objs = model.objects.filter((o) => !ORIGIN_TYPES.has(o.type) && !FLAT_TYPES.test(o.type))
	const byName = new Map(objs.map((o) => [o.name, o]))
	const claimedBy = new Map()
	const claim = (parent, name) => {
		if (byName.has(name) && name !== parent.name && !claimedBy.has(name)) claimedBy.set(name, parent.name)
	}
	// Groups take precedence over input links. A part lists all that is in it, also what sits in a folder inside it:
	// the folder claims first.
	const isFolder = (o) => !GEO_TYPES.has(o.type) && o.type !== 'PartDesign::Body'
	for (const o of [...objs].sort((a, b) => isFolder(b) - isFolder(a))) for (const c of o.group) claim(o, c)
	for (const o of objs) for (const c of o.inputs) claim(o, c)
	const kids = new Map(objs.map((o) => [o.name, []]))
	for (const [child, parent] of claimedBy) kids.get(parent).push(byName.get(child))
	const order = new Map(objs.map((o, i) => [o.name, i]))
	const node = (o, seen) => ({
		obj: o,
		children: kids.get(o.name)
			.sort((a, b) => order.get(a.name) - order.get(b.name))
			.filter((c) => !seen.has(c.name))
			.map((c) => node(c, new Set([...seen, o.name]))),
	})
	// a group that held only such objects is left out too
	const prune = (n) => {
		n.children = n.children.map(prune).filter(Boolean)
		return n.obj.hasShape || n.children.length || !(n.obj.group.length || n.obj.type === 'App::DocumentObjectGroup') ? n : null
	}
	return objs.filter((o) => !claimedBy.has(o.name)).map((o) => prune(node(o, new Set()))).filter(Boolean)
}
