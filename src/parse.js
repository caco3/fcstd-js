// SPDX-License-Identifier: AGPL-3.0-or-later
// FCStd parsing: zip + XML only, no rendering.
import JSZip from 'jszip'

const GROUP_PROPS = new Set(['Group'])
// Link properties that do NOT mean "this object is an input of the other one"
const NON_INPUT_LINK_PROPS = new Set(['Group', 'Origin', 'OriginFeatures', 'Tip', 'BaseFeature_dummy'])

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
			for (const p of props.children) {
				const pname = p.getAttribute('name')
				const ptype = p.getAttribute('type') || ''
				if (pname === 'Label') {
					obj.label = propValue(p) || obj.name
				} else if (pname === 'Shape') {
					const part = p.querySelector('Part')
					const f = part && part.getAttribute('file')
					if (f) obj.shapeFile = f
				} else if (ptype.startsWith('App::PropertyLink')) {
					for (const l of p.querySelectorAll('Link, LinkSub')) {
						const v = l.getAttribute('value') || l.getAttribute('obj')
						if (!v) continue
						if (pname === 'Tip') obj.tip = v
						if (GROUP_PROPS.has(pname)) obj.group.push(v)
						else if (!NON_INPUT_LINK_PROPS.has(pname)) obj.inputs.add(v)
					}
				}
			}
		}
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
			o.visible = !!o.shapeFile && !usedAsInput.has(o.name) && !/Sketch|Spreadsheet/.test(o.type)
		}
		o.hasShape = !!o.shapeFile && zip.file(o.shapeFile) && zip.file(o.shapeFile)._data.uncompressedSize > 0
	}

	// PartDesign bodies: only the body's own shape (= its tip) is shown, features are intermediates
	for (const o of objects.values()) {
		if (o.type !== 'PartDesign::Body') continue
		const tip = objects.get(o.tip)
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

/**
 * The object hierarchy as FreeCAD shows it (App::Part / Group nesting). Only objects that have a shape or
 * contain such objects are listed; sketches, spreadsheets and the like stay out unless they have a shape.
 *
 * @return {{obj: object, children: object[]}[]} root nodes
 */
export function buildTree(model) {
	const byName = new Map(model.objects.map((o) => [o.name, o]))
	const interesting = (o, seen = new Set()) => {
		if (o.hasShape) return true
		if (seen.has(o.name)) return false
		seen.add(o.name)
		return o.group.some((c) => byName.has(c) && interesting(byName.get(c), seen))
	}
	const node = (o, seen) => ({
		obj: o,
		children: o.group.map((n) => byName.get(n)).filter((c) => c && !seen.has(c.name) && interesting(c))
			.map((c) => node(c, new Set([...seen, o.name]))),
	})
	return model.objects.filter((o) => !o.parent && interesting(o)).map((o) => node(o, new Set()))
}
