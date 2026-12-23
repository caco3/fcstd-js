// SPDX-License-Identifier: AGPL-3.0-or-later
// FCStd parsing: zip + XML only, no rendering.
import JSZip from 'jszip'

const GROUP_PROPS = new Set(['Group', 'ElementList'])
// Link properties that do NOT mean "this object is an input of the other one"
const NON_INPUT_LINK_PROPS = new Set(['Group', 'Origin', 'OriginFeatures', 'Tip', 'BaseFeature_dummy', 'AttachmentSupport', 'Support', 'Source', 'XSource'])

// Plain links; sub-element links (attachments, measurements, dimensions) do not make an object a child
const LINK_TYPES = new Set(['App::PropertyLink', 'App::PropertyLinkList', 'App::PropertyLinkChild', 'App::PropertyLinkListChild'])

function placementFromXml(pl) {
	const n = (a) => Number(pl.getAttribute(a)) || 0
	return { p: [n('Px'), n('Py'), n('Pz')], q: [n('Q0'), n('Q1'), n('Q2'), pl.getAttribute('Q3') === null ? 1 : n('Q3')] }
}

function readDoubles(bytes, width) {
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const count = Math.min(dv.getUint32(0, true), Math.floor((bytes.byteLength - 4) / (8 * width)))
	return Array.from({ length: count }, (_, i) => Array.from({ length: width }, (_, k) => dv.getFloat64(4 + (i * width + k) * 8, true)))
}

function propValue(prop) {
	const c = prop.firstElementChild
	return c ? c.getAttribute('value') : null
}

function colorFromUint(v) {
	v = Number(v) >>> 0
	return { r: (v >>> 24) & 255, g: (v >>> 16) & 255, b: (v >>> 8) & 255 }
}

/**
 * Reads the structure of a .FCStd file (a zip with Document.xml, GuiDocument.xml and one BREP file per shape).
 *
 * @param {ArrayBuffer|Uint8Array|Blob} buffer the file
 * @param {object} [options]
 * @param {typeof DOMParser} [options.DOMParser] XML parser class, for use outside a browser
 * @return {Promise<{zip: object, objects: object[], hasGui: boolean, thumbnail: object|null}>}
 */
export async function parseFcstd(buffer, options = {}) {
	const zip = await JSZip.loadAsync(buffer)
	const docFile = zip.file('Document.xml')
	if (!docFile) throw new Error('Not a FreeCAD file: Document.xml missing')
	const parser = new (options.DOMParser || globalThis.DOMParser)()
	const doc = parser.parseFromString(await docFile.async('string'), 'application/xml')
	if (doc.querySelector('parsererror')) throw new Error('Document.xml could not be parsed')

	// --- object list (types) ---
	const objects = new Map()
	for (const o of doc.querySelectorAll('Objects > Object')) {
		objects.set(o.getAttribute('name'), {
			name: o.getAttribute('name'),
			type: o.getAttribute('type') || '',
			label: o.getAttribute('name'),
			shapeFile: null,
			group: [],
			inputs: new Set(),
			visible: null,
			color: null,
			transparency: 0,
			parent: null,
			placement: null,
			link: null,
			faceColors: null,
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
			if (isLink) obj.link = { target: null, transform: false, files: {}, elements: null }
			for (const p of props.children) {
				const pname = p.getAttribute('name')
				const ptype = p.getAttribute('type') || ''
				if (pname === 'Placement') {
					const pl = p.querySelector('PropertyPlacement')
					if (pl) obj.placement = placementFromXml(pl)
				} else if (isLink && pname === 'LinkedObject') {
					const x = p.querySelector('XLink, Link')
					// links into other documents cannot be shown
					if (x && !x.getAttribute('file')) obj.link.target = x.getAttribute('name') || x.getAttribute('value') || null
				} else if (isLink && pname === 'LinkTransform') {
					obj.link.transform = propValue(p) === 'true'
				} else if (isLink && (pname === 'PlacementList' || pname === 'ScaleList')) {
					const f = p.firstElementChild?.getAttribute('file')
					if (f) obj.link.files[pname] = f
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
		const { PlacementList: pf, ScaleList: sf } = o.link.files
		const pls = pf && zip.file(pf) ? readDoubles(await zip.file(pf).async('uint8array'), 7) : []
		const scs = sf && zip.file(sf) ? readDoubles(await zip.file(sf).async('uint8array'), 3) : []
		if (pls.length) o.link.elements = pls.map((v, i) => ({ p: v.slice(0, 3), q: v.slice(3, 7), s: scs[i] || [1, 1, 1] }))
	}

	// --- GUI data (optional) ---
	let hasGui = false
	const guiFile = zip.file('GuiDocument.xml')
	if (guiFile) {
		const gdoc = parser.parseFromString(await guiFile.async('string'), 'application/xml')
		for (const vp of gdoc.querySelectorAll('ViewProviderData > ViewProvider')) {
			const obj = objects.get(vp.getAttribute('name'))
			if (!obj) continue
			hasGui = true
			const props = vp.querySelector('Properties')
			if (!props) continue
			for (const p of props.children) {
				const n = p.getAttribute('name')
				if (n === 'Visibility') obj.visible = propValue(p) === 'true'
				else if (n === 'ShapeColor') {
					const c = p.querySelector('PropertyColor')
					if (c) obj.color = colorFromUint(c.getAttribute('value'))
				} else if (n === 'ShapeAppearance') {
					// FreeCAD >= 1.0: material list; use first diffuse colour if no ShapeColor
					if (!obj.color) {
						const m = p.querySelector('Material, MaterialList > *, [diffuseColor]')
						if (m && m.getAttribute('diffuseColor')) obj.color = colorFromUint(m.getAttribute('diffuseColor'))
					}
					// FreeCAD >= 1.0 keeps the list in a binary file: uint32 count, then per material
					// ambient, diffuse, specular, emissive (uint32 0xRRGGBBAA), shininess, transparency
					const f = p.querySelector('MaterialList')?.getAttribute('file')
					if (f && zip.file(f)) {
						const bytes = await zip.file(f).async('uint8array')
						const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
						const n = Math.min(dv.getUint32(0, true), Math.floor((bytes.byteLength - 4) / 24))
						const cols = Array.from({ length: n }, (_, i) => colorFromUint(dv.getUint32(4 + i * 24 + 4, true)))
						if (n === 1 && !obj.color) obj.color = cols[0]
						else if (n > 1) {
							obj.faceColors = cols
							obj.color ??= cols[0]
						}
					}
				} else if (n === 'DiffuseColor') {
					// older files: colour list file, uint32 count then 0xRRGGBBAA per face; used when there is more than one
					const f = p.querySelector('ColorList')?.getAttribute('file')
					if (f && zip.file(f) && !obj.faceColors) {
						const bytes = await zip.file(f).async('uint8array')
						const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
						const n = Math.min(dv.getUint32(0, true), Math.floor((bytes.byteLength - 4) / 4))
						if (n > 1) obj.faceColors = Array.from({ length: n }, (_, i) => colorFromUint(dv.getUint32(4 + i * 4, true)))
					}
				} else if (n === 'Transparency') {
					obj.transparency = Number(propValue(p)) || 0
				}
			}
		}
	}

	// --- hierarchy ---
	for (const o of objects.values()) {
		for (const child of o.group) {
			const c = objects.get(child)
			if (c) c.parent = o.name
		}
	}
	const usedAsInput = new Set()
	for (const o of objects.values()) for (const i of o.inputs) usedAsInput.add(i)

	// --- default visibility ---
	for (const o of objects.values()) {
		if (o.visible === null) {
			// no GUI info (file saved headless): show only "final" shapes
			o.visible = (!!o.shapeFile || !!o.link) && !usedAsInput.has(o.name) && !/Sketch|Spreadsheet/.test(o.type)
		}
		o.hasShape = !!o.shapeFile && zip.file(o.shapeFile) && zip.file(o.shapeFile)._data.uncompressedSize > 0
	}
	// a link shows the shapes of what it points to (a container: of everything in it)
	const leaves = (o, seen = new Set()) => {
		if (!o || seen.has(o.name)) return []
		seen.add(o.name)
		if (o.hasShape && !o.link) return [o]
		if (o.link) return o.link.target ? leaves(objects.get(o.link.target), seen) : []
		return o.group.flatMap((c) => leaves(objects.get(c), seen))
	}
	for (const o of objects.values()) {
		if (!o.link || !o.link.target || o.hasShape) continue
		o.link.leaves = leaves(objects.get(o.link.target)).map((l) => l.name)
		o.hasShape = o.link.leaves.length > 0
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
		if (o.hasShape && (o.visible || (tip && tip.visible))) o.visible = true
		for (const c of o.group) {
			const co = objects.get(c)
			if (co) co.visible = false
		}
	}

	return {
		zip,
		objects: [...objects.values()],
		hasGui,
		thumbnail: zip.file('thumbnails/Thumbnail.png'),
	}
}

export async function readShape(model, obj) {
	return model.zip.file(obj.shapeFile).async('uint8array')
}

// Objects FreeCAD keeps out of the tree (they live inside an App::Origin)
const ORIGIN_TYPES = new Set(['App::Origin', 'App::Line', 'App::Plane', 'App::Point'])
// Drawings and measurements have nothing to show in 3D
const FLAT_TYPES = /^(TechDraw|Measure|Spreadsheet|Drawing)::/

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
	// groups take precedence over input links
	for (const o of objs) for (const c of o.group) claim(o, c)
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
