import JSZip from 'jszip'
// SPDX-License-Identifier: AGPL-3.0-or-later
// Builds small FreeCAD files for the tests, with real shapes taken from the demo fixture.
import { readFileSync } from 'node:fs'

export const prop = (name, type, inner) => `<Property name="${name}" type="${type}">${inner}</Property>`
export const label = (v) => prop('Label', 'App::PropertyString', `<String value="${v}"/>`)
export const shape = (file) => prop('Shape', 'Part::PropertyPartShape', `<Part file="${file}"/>`)
export const placement = (x, y = 0, z = 0, q = [0, 0, 0, 1], name = 'Placement') => prop(name, 'App::PropertyPlacement', `<PropertyPlacement Px="${x}" Py="${y}" Pz="${z}" Q0="${q[0]}" Q1="${q[1]}" Q2="${q[2]}" Q3="${q[3]}"/>`)
export const links = (name, targets) => prop(name, 'App::PropertyLinkList', `<LinkList count="${targets.length}">${targets.map((t) => `<Link value="${t}"/>`).join('')}</LinkList>`)
export const linked = (name, file = '') => prop('LinkedObject', 'App::PropertyXLink', `<XLink file="${file}" name="${name}"/>`)
export const bool = (name, v) => prop(name, 'App::PropertyBool', `<Bool value="${v}"/>`)
export const boolList = (name, v) => prop(name, 'App::PropertyBoolList', `<BoolList value="${v}"/>`)
export const color = (name, r, g, b) => prop(name, 'App::PropertyColor', `<PropertyColor value="${((r << 24) | (g << 16) | (b << 8) | 255) >>> 0}"/>`)

let demo
/** BREP of a 5 x 5 x 5 box at the origin */
export async function cube() {
	demo ??= await JSZip.loadAsync(readFileSync('tests/fixtures/demo.FCStd'))
	return demo.file('HiddenBox.Shape.brp').async('uint8array')
}

/**
 * @param {object} spec
 * @param {string} [spec.label] document name
 * @param {[string, string, string[]?][]} spec.objects name, type, properties
 * @param {Object<string, string[]>} [spec.gui] view provider properties by object name
 * @param {Object<string, Uint8Array|string>} [spec.files] further files in the zip
 */
export async function fcstd({ label: title, objects, gui, files = {} }) {
	const zip = new JSZip()
	const head = title ? `<Properties>${label(title)}</Properties>` : ''
	zip.file('Document.xml', `<?xml version="1.0"?><Document>${head}<Objects>${objects.map(([n, t]) => `<Object type="${t}" name="${n}"/>`).join('')}</Objects>
		<ObjectData>${objects.map(([n, , p = []]) => `<Object name="${n}"><Properties>${p.join('')}</Properties></Object>`).join('')}</ObjectData></Document>`)
	if (gui) {
		zip.file('GuiDocument.xml', `<?xml version="1.0"?><Document><ViewProviderData>${Object.entries(gui).map(([n, p]) => `<ViewProvider name="${n}"><Properties>${p.join('')}</Properties></ViewProvider>`).join('')}</ViewProviderData></Document>`)
	}
	for (const [name, data] of Object.entries(files)) zip.file(name, data)
	return zip.generateAsync({ type: 'uint8array' })
}

/** The binary material list of FreeCAD >= 1.0 */
export function materialList(colors) {
	const b = new DataView(new ArrayBuffer(4 + colors.length * 24))
	b.setUint32(0, colors.length, true)
	colors.forEach(([r, g, bl], i) => b.setUint32(4 + i * 24 + 4, ((r << 24) | (g << 16) | (bl << 8) | 255) >>> 0, true))
	return new Uint8Array(b.buffer)
}
