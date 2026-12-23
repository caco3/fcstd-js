// SPDX-License-Identifier: AGPL-3.0-or-later
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { buildTree, parseFcstd } from '../src/parse.js'

const prop = (name, type, inner) => `<Property name="${name}" type="${type}">${inner}</Property>`

async function make({ gui = true, body } = {}) {
	const zip = new JSZip()
	zip.file('Document.xml', `<?xml version="1.0"?><Document><Objects Count="5">
		<Object type="App::Part" name="Part" /><Object type="Sketcher::SketchObject" name="Sketch" />
		<Object type="PartDesign::Pad" name="Pad" /><Object type="PartDesign::Body" name="Body" /><Object type="Part::Box" name="Box" /></Objects>
		<ObjectData Count="5">
		<Object name="Part"><Properties>${prop('Label', 'App::PropertyString', '<String value="Assembly"/>')}${prop('Group', 'App::PropertyLinkList', '<LinkList count="2"><Link value="Body"/><Link value="Box"/></LinkList>')}</Properties></Object>
		<Object name="Sketch"><Properties>${prop('Shape', 'Part::PropertyPartShape', '<Part file="Sketch.brp"/>')}</Properties></Object>
		<Object name="Pad"><Properties>${prop('Shape', 'Part::PropertyPartShape', '<Part file="Pad.brp"/>')}${prop('Profile', 'App::PropertyLinkSub', '<LinkSub value="Sketch" count="0"/>')}</Properties></Object>
		<Object name="Body"><Properties>${prop('Shape', 'Part::PropertyPartShape', '<Part file="Body.brp"/>')}${prop('Group', 'App::PropertyLinkList', '<LinkList count="2"><Link value="Sketch"/><Link value="Pad"/></LinkList>')}${prop('Tip', 'App::PropertyLink', '<Link value="Pad"/>')}</Properties></Object>
		<Object name="Box"><Properties>${prop('Label', 'App::PropertyString', '<String value="My box"/>')}${prop('Shape', 'Part::PropertyPartShape', '<Part file="Box.brp"/>')}</Properties></Object>
		</ObjectData></Document>`)
	for (const f of ['Sketch', 'Pad', 'Body', 'Box']) zip.file(f + '.brp', 'x')
	if (gui) {
		zip.file('GuiDocument.xml', `<?xml version="1.0"?><Document><ViewProviderData Count="2">
			<ViewProvider name="Box"><Properties>${prop('Visibility', 'App::PropertyBool', '<Bool value="true"/>')}${prop('ShapeColor', 'App::PropertyColor', '<PropertyColor value="4286578943"/>')}${prop('Transparency', 'App::PropertyPercent', '<Integer value="40"/>')}</Properties></ViewProvider>
			${body === undefined ? '' : `<ViewProvider name="Body"><Properties>${prop('Visibility', 'App::PropertyBool', `<Bool value="${body}"/>`)}</Properties></ViewProvider>`}
			<ViewProvider name="Pad"><Properties>${prop('Visibility', 'App::PropertyBool', '<Bool value="true"/>')}</Properties></ViewProvider>
			</ViewProviderData></Document>`)
	}
	return zip.generateAsync({ type: 'uint8array' })
}

describe('parseFcstd', () => {
	it('keeps a hidden body hidden although its tip is visible', async () => {
		const model = await parseFcstd(await make({ body: false }))
		expect(model.byName.get('Body').visible).toBe(false)
		expect(model.byName.get('Pad').visible).toBe(false)
	})

	it('reads objects, labels, colours and transparency', async () => {
		const m = await parseFcstd(await make())
		const box = m.objects.find((o) => o.name === 'Box')
		expect(box.label).toBe('My box')
		expect(box.visible).toBe(true)
		expect(box.color).toEqual({ r: 255, g: 128, b: 0 })
		expect(box.transparency).toBe(40)
		expect(box.hasShape).toBe(true)
	})

	it('builds the hierarchy from groups', async () => {
		const m = await parseFcstd(await make())
		const tree = buildTree(m)
		expect(tree.map((n) => n.obj.name)).toEqual(['Part'])
		expect(tree[0].children.map((n) => n.obj.name)).toEqual(['Body', 'Box'])
		expect(tree[0].children[0].children.map((n) => n.obj.name)).toEqual(['Sketch', 'Pad'])
	})

	it('shows only the body of a PartDesign body', async () => {
		const m = await parseFcstd(await make())
		const vis = Object.fromEntries(m.objects.map((o) => [o.name, o.visible]))
		expect(vis.Pad).toBe(false)
		expect(vis.Body).toBe(true)
	})

	it('guesses visibility without GuiDocument.xml: inputs and sketches are hidden', async () => {
		const m = await parseFcstd(await make({ gui: false }))
		expect(m.hasGui).toBe(false)
		const vis = Object.fromEntries(m.objects.map((o) => [o.name, o.visible]))
		expect(vis.Sketch).toBe(false)
		expect(vis.Box).toBe(true)
	})

	it('rejects a zip that is not a FreeCAD file', async () => {
		const zip = new JSZip()
		zip.file('x.txt', 'no')
		await expect(parseFcstd(await zip.generateAsync({ type: 'uint8array' }))).rejects.toThrow(/Document.xml/)
	})
})

describe('buildTree like the FreeCAD model tree', () => {
	it('puts inputs below the object that uses them and skips attachment links and origins', async () => {
		const zip = new JSZip()
		const o = (type, name, props = '') => ({ type, name, props })
		const objs = [
			o('Part::MultiFuse', 'Fusion', prop('Shapes', 'App::PropertyLinkList', '<LinkList count="2"><Link value="Ext"/><Link value="Box"/></LinkList>')),
			o('Part::Extrusion', 'Ext', prop('Base', 'App::PropertyLinkSub', '<LinkSub value="Sk" count="0"/>')),
			o('Sketcher::SketchObject', 'Sk', prop('AttachmentSupport', 'App::PropertyLinkSubList', '<LinkSubList count="1"><Link obj="XY" sub=""/></LinkSubList>')),
			o('Part::Box', 'Box'),
			o('App::Plane', 'XY'),
		]
		zip.file('Document.xml', `<?xml version="1.0"?><Document><Objects Count="5">${objs.map((x) => `<Object type="${x.type}" name="${x.name}"/>`).join('')}</Objects>
			<ObjectData Count="5">${objs.map((x) => `<Object name="${x.name}"><Properties>${x.props}</Properties></Object>`).join('')}</ObjectData></Document>`)
		const tree = buildTree(await parseFcstd(await zip.generateAsync({ type: 'uint8array' })))
		expect(tree.map((n) => n.obj.name)).toEqual(['Fusion'])
		expect(tree[0].children.map((n) => n.obj.name)).toEqual(['Ext', 'Box'])
		expect(tree[0].children[0].children.map((n) => n.obj.name)).toEqual(['Sk'])
	})
})

describe('links', () => {
	it('reads link arrays: target, placement list and scales, and gives the link the geometry of its target', async () => {
		const zip = new JSZip()
		const doubles = (rows) => {
			const b = new DataView(new ArrayBuffer(4 + rows.flat().length * 8))
			b.setUint32(0, rows.length, true)
			rows.flat().forEach((v, i) => b.setFloat64(4 + i * 8, v, true))
			return new Uint8Array(b.buffer)
		}
		zip.file('Document.xml', `<?xml version="1.0"?><Document><Objects Count="3">
			<Object type="Part::Box" name="Box"/><Object type="Part::FeaturePython" name="Array" Extensions="True"/><Object type="App::Link" name="Link"/></Objects>
			<ObjectData Count="3">
			<Object name="Box"><Properties>${prop('Shape', 'Part::PropertyPartShape', '<Part file="Box.brp"/>')}${prop('Placement', 'App::PropertyPlacement', '<PropertyPlacement Px="1" Py="0" Pz="0" Q0="0" Q1="0" Q2="0" Q3="1"/>')}</Properties></Object>
			<Object name="Array" Extensions="True"><Extensions Count="1"><Extension type="App::LinkExtensionPython" name="LinkExtensionPython"></Extension></Extensions><Properties>
				${prop('Base', 'App::PropertyLink', '<Link value="Box"/>')}${prop('PlacementList', 'App::PropertyPlacementList', '<PlacementList file="PlacementList"/>')}${prop('ScaleList', 'App::PropertyVectorList', '<VectorList file="ScaleList"/>')}</Properties></Object>
			<Object name="Link"><Properties>${prop('LinkedObject', 'App::PropertyXLink', '<XLink file="" name="Box"/>')}${prop('LinkTransform', 'App::PropertyBool', '<Bool value="true"/>')}</Properties></Object>
			</ObjectData></Document>`)
		zip.file('Box.brp', 'x')
		zip.file('PlacementList', doubles([[0, 0, 0, 0, 0, 0, 1], [10, 0, 0, 0, 0, 0, 1]]))
		zip.file('ScaleList', doubles([[1, 1, 1], [2, 2, 2]]))
		const m = await parseFcstd(await zip.generateAsync({ type: 'uint8array' }))
		const by = Object.fromEntries(m.objects.map((o) => [o.name, o]))
		expect(by.Box.placement.p).toEqual([1, 0, 0])
		expect(by.Array.link.target).toBe('Box')
		expect(by.Array.link.elements).toEqual([{ p: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1] }, { p: [10, 0, 0], q: [0, 0, 0, 1], s: [2, 2, 2] }])
		expect(by.Array.instances.map((i) => i.name)).toEqual(['Box', 'Box'])
		expect(by.Array.hasShape).toBe(true)
		expect(by.Link.link.target).toBe('Box')
		expect(by.Link.link.transform).toBe(true)
		expect(by.Link.hasShape).toBe(true)
	})
})

describe('buildTree leaves out what cannot be shown', () => {
	it('drops drawings, measurements and the groups left empty', async () => {
		const zip = new JSZip()
		const t = [['TechDraw::DrawPage', 'Page'], ['Measure::MeasureLength', 'Len'], ['App::MeasureDistance', 'Dist'], ['App::DocumentObjectGroup', 'Measurements'], ['Part::Box', 'Box']]
		zip.file('Document.xml', `<?xml version="1.0"?><Document><Objects Count="5">${t.map(([ty, n]) => `<Object type="${ty}" name="${n}"/>`).join('')}</Objects>
			<ObjectData Count="4"><Object name="Measurements"><Properties>${prop('Group', 'App::PropertyLinkList', '<LinkList count="1"><Link value="Len"/></LinkList>')}</Properties></Object>
			<Object name="Box"><Properties>${prop('Shape', 'Part::PropertyPartShape', '<Part file="Box.brp"/>')}</Properties></Object></ObjectData></Document>`)
		zip.file('Box.brp', 'x')
		const tree = buildTree(await parseFcstd(await zip.generateAsync({ type: 'uint8array' })))
		expect(tree.map((n) => n.obj.name)).toEqual(['Box'])
	})
})

describe('colours from the material list file', () => {
	it('reads one colour per face (FreeCAD 1.0 ShapeAppearance)', async () => {
		const zip = new JSZip()
		zip.file('Document.xml', `<?xml version="1.0"?><Document><Objects Count="1"><Object type="Part::Box" name="Box"/></Objects>
			<ObjectData Count="1"><Object name="Box"><Properties>${prop('Shape', 'Part::PropertyPartShape', '<Part file="Box.brp"/>')}</Properties></Object></ObjectData></Document>`)
		zip.file('Box.brp', 'x')
		const b = new DataView(new ArrayBuffer(4 + 2 * 24))
		b.setUint32(0, 2, true)
		b.setUint32(4 + 4, 0xff8000ff, true) // face 1 diffuse: orange
		b.setUint32(4 + 24 + 4, 0x0000ffff, true) // face 2: blue
		zip.file('ShapeAppearance', new Uint8Array(b.buffer))
		zip.file('GuiDocument.xml', `<?xml version="1.0"?><Document><ViewProviderData Count="1"><ViewProvider name="Box"><Properties>${prop('ShapeAppearance', 'App::PropertyMaterialList', '<MaterialList file="ShapeAppearance" version="3"/>')}</Properties></ViewProvider></ViewProviderData></Document>`)
		const box = (await parseFcstd(await zip.generateAsync({ type: 'uint8array' }))).objects[0]
		expect(box.faceColors).toEqual([{ r: 255, g: 128, b: 0 }, { r: 0, g: 0, b: 255 }])
		expect(box.color).toEqual({ r: 255, g: 128, b: 0 })
	})
})
