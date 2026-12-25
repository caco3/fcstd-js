// SPDX-License-Identifier: AGPL-3.0-or-later
// 3MF files, built here.
import JSZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import { FcstdScene } from '../src/scene.js'
import { formatOf } from '../src/solid.js'
import { convert3mf } from '../src/threemf.js'
import { canvas } from './helpers/scene.js'

vi.mock('three', async (original) => ({ ...await original(), WebGLRenderer: (await import('./helpers/scene.js')).FakeRenderer }))
vi.mock('../src/occt.js', async () => ({ loadOcct: (await import('./helpers/scene.js')).loadOcct }))

const model = (resources, build, unit = 'millimeter') => `<?xml version="1.0"?><!-- <object id="9"/> -->
<model unit="${unit}" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="x" xmlns:p="y">
<resources>${resources}</resources><build>${build}</build></model>`
/** one triangle with legs of 10 and 20 */
const triangle = (attributes = '') => `<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="20" z="0"/></vertices>
<triangles><triangle v1="0" v2="1" v3="2" ${attributes}/></triangles></mesh>`

async function pack(files) {
	const zip = new JSZip()
	for (const [name, content] of Object.entries(files)) zip.file(name, content)
	return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
const one = (resources, build, unit) => pack({ '3D/3dmodel.model': model(resources, build, unit) })
const corners = (mesh) => Array.from(mesh.position, (v) => Math.round(v * 1000) / 1000)

describe('3MF', () => {
	it('is told from a FreeCAD file, both being zips', async () => {
		const data = await one(`<object id="1">${triangle()}</object>`, '<item objectid="1"/>')
		expect(formatOf(data, 'a.3mf')).toBe('3mf')
		expect(formatOf(data)).toBe('3mf')
		expect(formatOf(data, 'a.FCStd')).toBe('fcstd')
		expect(formatOf(await pack({ 'Document.xml': '<x/>' }))).toBe('fcstd')
	})

	it('places the objects, through components and their transforms', async () => {
		const r = await convert3mf(await one(
			`<object id="1" name="Leg &amp; foot">${triangle()}</object>
			<object id="2" name="Pair"><components><component objectid="1"/><component objectid="1" transform="1 0 0 0 1 0 0 0 1 100 0 0"/></components></object>`,
			'<item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 5"/>'))
		expect(r.success).toBe(true)
		const [pair] = r.root.children
		expect(pair.name).toBe('Pair')
		expect(pair.children.map((c) => c.name)).toEqual(['Leg & foot', 'Leg & foot'])
		expect(corners(r.meshes[1])).toEqual([100, 0, 5, 110, 0, 5, 100, 20, 5])
		expect(Array.from(r.meshes[1].normal.subarray(0, 3))).toEqual([0, 0, 1])
	})

	it('has lines along the borders, as far as the budget of the file goes', async () => {
		const data = await one(`<object id="1">${triangle()}</object>`, '<item objectid="1"/><item objectid="1"/>')
		expect((await convert3mf(data)).meshes.map((m) => m.edges.length)).toEqual([18, 18])
		expect((await convert3mf(data, { edgeTriangles: 1 })).meshes.map((m) => m.edges.length)).toEqual([18, 0])
	})

	it('takes the unit, and keeps the front of a mirrored object', async () => {
		const r = await convert3mf(await one(`<object id="1">${triangle()}</object>`, '<item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/>', 'centimeter'))
		expect(corners(r.meshes[0])).toEqual([0, 0, 0, 0, 200, 0, -100, 0, 0])
		expect(r.meshes[0].normal[2]).toBe(1)
	})

	it('colours objects and single triangles', async () => {
		const resources = `<basematerials id="5"><base name="red" displaycolor="#FF0000FF"/></basematerials>
			<m:colorgroup id="6"><m:color color="#00FF00"/></m:colorgroup>
			<object id="1" pid="5" pindex="0">${triangle()}</object>
			<object id="2"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>
			<triangles><triangle v1="0" v2="1" v3="2" pid="5" p1="0"/><triangle v1="0" v2="1" v3="2" pid="6" p1="0"/><triangle v1="0" v2="1" v3="7"/></triangles></mesh></object>`
		const r = await convert3mf(await one(resources, '<item objectid="1"/><item objectid="2"/>'))
		expect(r.meshes[0].color).toEqual({ r: 255, g: 0, b: 0 })
		expect(r.meshes[1].faceColors).toEqual([{ r: 255, g: 0, b: 0 }, { r: 0, g: 255, b: 0 }])
		expect(Array.from(r.meshes[1].faces)).toEqual([0, 0, 1, 1])
		expect(r.meshes[1].index).toHaveLength(6) // the triangle with a corner that does not exist is left out
	})

	it('reads objects from other parts, and the names of Bambu Studio', async () => {
		const r = await convert3mf(await pack({
			'_rels/.rels': '<Relationships><Relationship Target="/3D/main.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
			'3D/main.model': model('<object id="4"><components><component p:path="/3D/Objects/a.model" objectid="1"/></components></object>', '<item objectid="4"/>'),
			'3D/Objects/a.model': model(`<object id="1">${triangle()}</object>`, ''),
			'Metadata/model_settings.config': '<config><object id="4"><metadata key="name" value="Bracket"/><part id="1"><metadata key="name" value="Body"/></part></object></config>',
		}))
		expect(r.root.children[0].name).toBe('Bracket')
		expect(r.root.children[0].children[0].name).toBe('Body')
	})

	it('takes the filament colours of Bambu Studio', async () => {
		const r = await convert3mf(await pack({
			'3D/3dmodel.model': model(`<object id="1">${triangle()}</object><object id="2">${triangle()}</object>
				<object id="3"><components><component objectid="1"/><component objectid="2"/></components></object>`, '<item objectid="3"/>'),
			'Metadata/model_settings.config': '<config><object id="3"><metadata key="extruder" value="1"/><part id="2"><metadata key="extruder" value="2"/></part></object></config>',
			'Metadata/project_settings.config': JSON.stringify({ filament_colour: ['#0000FF', '#FFFFFF'] }),
		}))
		expect(r.meshes.map((m) => m.color)).toEqual([{ r: 0, g: 0, b: 255 }, { r: 255, g: 255, b: 255 }])
	})

	it('stops where components multiply, and refuses parts that are too large', async () => {
		let resources = `<object id="1">${triangle()}</object>`
		for (let i = 2; i <= 12; i++) resources += `<object id="${i}"><components>${`<component objectid="${i - 1}"/>`.repeat(4)}</components></object>`
		const data = await one(resources, '<item objectid="12"/>')
		const r = await convert3mf(data, { triangles: 100 })
		expect(r.meshes).toHaveLength(100)
		expect((await convert3mf(data, { instances: 10 })).meshes.length).toBeLessThanOrEqual(20)
		await expect(convert3mf(data, { bytes: 100 })).rejects.toThrow('too large')
	})

	it('has nothing to show without a model', async () => {
		expect((await convert3mf(await pack({ 'a.txt': '' }))).success).toBe(false)
	})

	it('is shown with its object tree', async () => {
		const s = new FcstdScene(canvas())
		await s.load(await one(`<object id="1" name="Plate">${triangle()}</object>`, '<item objectid="1"/>'), { path: 'dir/box.3mf' })
		expect(s.model.label).toBe('box')
		expect(s.tree.map((n) => n.obj.label)).toEqual(['Plate'])
		expect(s._visibleBox().max.toArray()).toEqual([10, 20, 0])
	})
})
