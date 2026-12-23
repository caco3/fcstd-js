// SPDX-License-Identifier: AGPL-3.0-or-later
// Placements of containers, links, arrays and linked files, checked on where things end up in space.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { buildTree, parseFcstd } from '../src/parse.js'
import { chainMatrix } from '../src/scene.js'
import { bool, boolList, color, cube, fcstd, linked, links, materialList, placement, prop, shape } from './helpers/fcstd.js'

const box = async (...props) => ({ object: ['Box', 'Part::Box', [shape('Box.brp'), ...props]], files: { 'Box.brp': await cube() } })
const byName = (m) => Object.fromEntries(m.objects.map((o) => [o.name, o]))
/** Where the instances of an object put the point (0, 0, 0) of their shape file */
const origins = (o) => o.instances.map((i) => new THREE.Vector3().applyMatrix4(chainMatrix(i.chain)).toArray().map((v) => +v.toFixed(6) + 0))
const turned = [0, 0, Math.SQRT1_2, Math.SQRT1_2] // 90 degrees about Z
const vector = (x, y, z) => prop('ScaleVector', 'App::PropertyVector', `<PropertyVector valueX="${x}" valueY="${y}" valueZ="${z}"/>`)

describe('placements of containers', () => {
	it('applies the placement of parts, nested', async () => {
		const b = await box()
		const m = byName(await parseFcstd(await fcstd({
			objects: [['Outer', 'App::Part', [placement(100, 0, 0, turned), links('Group', ['Inner'])]],
				['Inner', 'App::Part', [placement(10), links('Group', ['Box'])]], b.object],
			files: b.files,
		})))
		expect(origins(m.Box)).toEqual([[100, 10, 0]])
		expect(m.Outer.instances).toEqual([])
		expect(m.Outer.hasShape).toBe(false)
	})

	it('shows the content of containers in a file without GuiDocument.xml', async () => {
		const b = await box()
		const m = byName(await parseFcstd(await fcstd({ objects: [['Part', 'App::Part', [links('Group', ['Box'])]], b.object], files: b.files })))
		expect(m.Part.visible).toBe(true)
		expect(m.Box.visible).toBe(true)
	})

	it('does not apply the body placement to the body shape, which contains it already', async () => {
		const m = byName(await parseFcstd(await fcstd({
			objects: [['Body', 'PartDesign::Body', [placement(50), shape('B.brp'), links('Group', ['Pad'])]], ['Pad', 'PartDesign::Pad', [shape('P.brp')]]],
			files: { 'B.brp': await cube(), 'P.brp': await cube() },
		})))
		expect(origins(m.Body)).toEqual([[0, 0, 0]])
		expect(origins(m.Pad)).toEqual([[50, 0, 0]]) // a feature is relative to its body
	})
})

describe('App::Link', () => {
	it('replaces the placement of the target unless LinkTransform is set', async () => {
		const b = await box(placement(7))
		const m = byName(await parseFcstd(await fcstd({
			objects: [b.object, ['Moved', 'App::Link', [linked('Box'), placement(100)]], ['Stacked', 'App::Link', [linked('Box'), placement(100), bool('LinkTransform', true)]]],
			files: b.files,
		})))
		// the shape file holds the geometry with the placement (7) applied
		expect(origins(m.Moved)).toEqual([[93, 0, 0]])
		expect(origins(m.Stacked)).toEqual([[100, 0, 0]])
	})

	it('scales by ScaleVector', async () => {
		const b = await box()
		const m = byName(await parseFcstd(await fcstd({ objects: [b.object, ['L', 'App::Link', [linked('Box'), vector(2, 1, -1)]]], files: b.files })))
		expect(new THREE.Vector3(5, 5, 5).applyMatrix4(chainMatrix(m.L.instances[0].chain)).toArray()).toEqual([10, 5, -5])
	})

	it('draws a linked part with what is visible in it, even if the part itself is hidden', async () => {
		const b = await box()
		const m = byName(await parseFcstd(await fcstd({
			objects: [['Part', 'App::Part', [placement(0, 30), links('Group', ['Box', 'Other'])]], b.object, ['Other', 'Part::Box', [shape('Box.brp')]],
				['L', 'App::Link', [linked('Part'), placement(0, 100)]]],
			gui: { Part: [bool('Visibility', false)], Box: [bool('Visibility', true)], Other: [bool('Visibility', false)], L: [bool('Visibility', true)] },
			files: b.files,
		})))
		expect(m.L.instances.map((i) => i.name)).toEqual(['Box'])
		expect(origins(m.L)).toEqual([[0, 100, 0]])
	})

	it('survives links that point at each other', async () => {
		const m = byName(await parseFcstd(await fcstd({ objects: [['A', 'App::Link', [linked('B')]], ['B', 'App::Link', [linked('A')]]] })))
		expect(m.A.instances).toEqual([])
	})

	it('applies the material override of the view provider', async () => {
		const b = await box()
		const material = prop('ShapeMaterial', 'App::PropertyMaterial', `<PropertyMaterial diffuseColor="${0xff0000ff}" transparency="0.5"/>`)
		const m = byName(await parseFcstd(await fcstd({
			objects: [b.object, ['On', 'App::Link', [linked('Box')]], ['Off', 'App::Link', [linked('Box')]]],
			gui: { On: [bool('OverrideMaterial', true), material], Off: [bool('OverrideMaterial', false), material] },
			files: b.files,
		})))
		expect(m.On.instances[0].material).toEqual({ color: { r: 255, g: 0, b: 0 }, transparency: 50 })
		expect(m.Off.instances[0].material).toBeNull()
	})
})

describe('arrays and link groups', () => {
	it('leaves out hidden elements and colours single ones', async () => {
		const b = await box()
		const m = byName(await parseFcstd(await fcstd({
			objects: [b.object, ['A', 'App::Link', [linked('Box'), prop('ElementCount', 'App::PropertyIntegerConstraint', '<Integer value="3"/>'), boolList('VisibilityList', '101')]]],
			gui: { A: [boolList('OverrideMaterialList', '100'), prop('MaterialList', 'App::PropertyMaterialList', '<MaterialList file="Mat"/>')] },
			files: { ...b.files, Mat: materialList([[1, 2, 3], [4, 5, 6], [7, 8, 9]]) },
		})))
		// bit strings are written with the first element last: element 1 is hidden, element 2 is coloured
		expect(m.A.instances.map((i) => i.material?.color || null)).toEqual([null, { r: 7, g: 8, b: 9 }])
	})

	it('draws element objects once each, inside the placement of the array', async () => {
		const b = await box()
		const element = (n, x) => [n, 'App::LinkElement', [linked('Box'), placement(x)]]
		const model = await parseFcstd(await fcstd({
			objects: [b.object, ['A', 'App::Link', [linked('Box'), placement(0, 0, 40), links('ElementList', ['A_0', 'A_1']), boolList('VisibilityList', '01')]], element('A_0', 10), element('A_1', 20)],
			files: b.files,
		}))
		const m = byName(model)
		expect(m.A.instances).toEqual([]) // the elements draw, not the array on top of them
		expect(origins(m.A_0)).toEqual([[10, 0, 40]])
		expect(m.A_1.visible).toBe(false)
		expect(buildTree(model).find((n) => n.obj.name === 'A').children.map((n) => n.obj.name)).toEqual(['A_0', 'A_1'])
	})

	it('places the members of a link group', async () => {
		const b = await box()
		const m = byName(await parseFcstd(await fcstd({
			objects: [b.object, ['G', 'App::LinkGroup', [placement(0, 5), links('ElementList', ['Box'])]], ['L', 'App::Link', [linked('G'), placement(1000)]]],
			files: b.files,
		})))
		expect(origins(m.Box)).toEqual([[0, 5, 0]])
		expect(origins(m.L)).toEqual([[1000, 0, 0]])
	})
})

describe('links to other files', () => {
	const main = () => fcstd({ objects: [['L', 'App::Link', [linked('Part', 'parts/sub.FCStd'), placement(100)]]] })
	const sub = () => fcstd({ objects: [['Part', 'App::Part', [links('Group', ['Screw'])]], ['Screw', 'App::Link', [linked('Box', '../lib/box.FCStd'), placement(0, 3)]]] })
	const lib = async () => {
		const b = await box()
		return fcstd({ objects: [b.object], files: b.files })
	}

	it('resolves them relative to the linking file, also from linked files', async () => {
		const files = { 'asm/parts/sub.FCStd': await sub(), 'asm/lib/box.FCStd': await lib() }
		const resolve = vi.fn(async (path) => files[path])
		const m = await parseFcstd(await main(), { path: 'asm/main.FCStd', resolve })
		expect(resolve.mock.calls.map((c) => c[0])).toEqual(['asm/parts/sub.FCStd', 'asm/lib/box.FCStd'])
		expect(m.missing).toEqual([])
		const L = byName(m).L
		expect(origins(L)).toEqual([[100, 3, 0]])
		expect(L.instances[0].doc.path).toBe('asm/lib/box.FCStd')
	})

	it('names the files it could not get', async () => {
		expect((await parseFcstd(await main())).missing).toEqual(['parts/sub.FCStd'])
		const failing = await parseFcstd(await main(), { resolve: () => Promise.reject(new Error('403')) })
		expect(failing.missing).toEqual(['parts/sub.FCStd'])
		expect(byName(failing).L.hasShape).toBe(false)
	})
})

describe('line colour and document name', () => {
	it('are read', async () => {
		const m = await parseFcstd(await fcstd({ label: 'My model', objects: [['S', 'Sketcher::SketchObject']], gui: { S: [color('LineColor', 10, 200, 30)] } }))
		expect(m.label).toBe('My model')
		expect(m.objects[0].lineColor).toEqual({ r: 10, g: 200, b: 30 })
	})
})
