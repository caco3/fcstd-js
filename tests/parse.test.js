// SPDX-License-Identifier: AGPL-3.0-or-later
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { buildTree, parseFcstd } from '../src/parse.js'

const prop = (name, type, inner) => `<Property name="${name}" type="${type}">${inner}</Property>`

async function make({ gui = true } = {}) {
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
			<ViewProvider name="Pad"><Properties>${prop('Visibility', 'App::PropertyBool', '<Bool value="true"/>')}</Properties></ViewProvider>
			</ViewProviderData></Document>`)
	}
	return zip.generateAsync({ type: 'uint8array' })
}

describe('parseFcstd', () => {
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
