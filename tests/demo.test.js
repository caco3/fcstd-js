// SPDX-License-Identifier: AGPL-3.0-or-later
// The real FreeCAD files in demo/: every object the viewer shows at the start must be converted and drawn.
import { existsSync, readFileSync } from 'node:fs'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { FcstdScene } from '../src/scene.js'
import { canvas } from './helpers/scene.js'

vi.mock('three', async (original) => ({ ...await original(), WebGLRenderer: (await import('./helpers/scene.js')).FakeRenderer }))
vi.mock('../src/occt.js', async () => ({ loadOcct: (await import('./helpers/scene.js')).loadOcct }))

const resolve = async (path) => existsSync(`demo/${path}`) ? readFileSync(`demo/${path}`) : null

async function open(file) {
	const scene = new FcstdScene(canvas(), { resolve })
	const problems = []
	scene.addEventListener('problem', (e) => problems.push(e.detail))
	const model = await scene.load(readFileSync(`demo/${file}.FCStd`), { path: `${file}.FCStd` })
	const items = [...scene.items.values()]
	const drawn = items.filter((it) => it.group.visible && it.group.children.length)
	const count = (test) => items.flatMap((it) => it.group.children).filter(test).length
	return { scene, model, problems, items, drawn, count, size: scene._visibleBox().getSize(scene.camera.position.clone()).toArray() }
}

function check({ model, problems, items }) {
	expect(problems).toEqual([])
	expect(model.missing).toEqual([])
	// what is shown has something to draw, except empty sketches and the like
	const empty = items.filter((it) => it.group.visible && it.obj.hasShape && !it.group.children.length)
	expect(empty.filter((it) => !/Sketch|Plane/.test(it.obj.type)).map((it) => it.obj.label)).toEqual([])
}

describe('demo files', { timeout: 300000 }, () => {
	it('Safe (sketches and Draft objects)', async () => {
		const r = await open('Safe')
		check(r)
		expect(r.model.label).toBe('Safe')
		expect(r.drawn.length).toBeGreaterThan(0)
		// a hidden sketch can be switched on and then shows its wires
		const sketch = r.items.find((it) => it.obj.type === 'Sketcher::SketchObject' && !it.group.visible && it.obj.hasShape)
		await r.scene.setVisible(sketch.obj.name, true)
		expect(sketch.group.children.some((o) => o.userData.isWire)).toBe(true)
		r.scene.dispose()
	})

	it('Kids Play Room (placed parts)', async () => {
		const r = await open('Kids Play Room')
		check(r)
		expect(r.drawn.length).toBeGreaterThan(100)
		expect(r.items.some((it) => it.obj.instances.some((i) => i.chain.length))).toBe(true)
		r.scene.dispose()
	})

	it('Brick Steam Engine (large, nested parts)', async () => {
		const r = await open('Brick Steam Engine')
		check(r)
		expect(r.drawn.length).toBeGreaterThan(50)
		// merged: one mesh and one set of edges per object, however many solids it has
		expect(r.count((o) => o.isMesh)).toBeLessThanOrEqual(r.drawn.length)
		expect(r.count((o) => o.userData.isEdges)).toBeLessThanOrEqual(r.drawn.length)
		r.scene.dispose()
	})

	// from FreeCAD-library, see demo/README.md
	it('EmergencyButton_LAY37 (saved by FreeCAD 0.16)', async () => {
		const r = await open('EmergencyButton_LAY37')
		check(r)
		expect(r.drawn.length).toBeGreaterThan(0)
		r.scene.dispose()
	})

	it('R4 Robot Control Board (many parts)', async () => {
		const r = await open('R4 Robot Control Board')
		check(r)
		expect(r.drawn.length).toBeGreaterThan(0)
		r.scene.dispose()
	})
})

/** What is shown of an object and of everything in it */
function boundsOf(scene, name, box = new THREE.Box3()) {
	const it = scene.items.get(name)
	if (it.group.visible) box.expandByObject(it.group)
	for (const child of it.obj.group) if (scene.items.has(child)) boundsOf(scene, child, box)
	return box
}

describe('meshes and coloured faces', () => {
	it('draws meshes flat shaded, with their edges', async () => {
		const r = await open('Meshes')
		const [mesh, edges] = r.scene.items.get('MeshBox').group.children
		expect(mesh.geometry.index.count).toBe(12 * 3)
		expect(edges.geometry.attributes.position.count).toBe(12 * 2) // the edges of a cube, without the diagonals
		// in FreeCAD's default mode "Shaded" a mesh has no edges
		expect(r.scene.items.get('MeshSphere').group.children.map((o) => o.isMesh)).toEqual([true])
		r.scene.dispose()
	})

	it('colours single faces of links', async () => {
		const r = await open('Link Face Colours')
		/** triangles per colour */
		const colours = (name) => {
			const mesh = r.scene.items.get(name).group.children.find((o) => o.isMesh)
			const materials = [].concat(mesh.material)
			return Object.fromEntries(mesh.geometry.groups.map((g) => [materials[g.materialIndex].color.getHexString(), g.count / 3]))
		}
		const [grey, red, green, blue] = ['999999', 'cc1a1a', '1a991a', '1a40cc']
		expect(colours('RedTopLink')).toEqual({ [grey]: 8, [red]: 2, [green]: 2 })
		// three cubes: each with a blue face, one of them with a red one too
		expect(colours('Array')).toEqual({ [grey]: 36 - 8, [blue]: 6, [red]: 2 })
		const inPart = colours('LinkToPart')
		expect(Object.keys(inPart).sort()).toEqual([grey, red].sort())
		r.scene.dispose()
	})
})

// The files written by tools/make-freecad-demos.py, with what FreeCAD itself says about each top level object
const expected = JSON.parse(readFileSync('demo/expected.json', 'utf8'))

describe('placement as FreeCAD computes it', { timeout: 100000 }, () => {
	for (const [file, objects] of Object.entries(expected)) {
		it(file, async () => {
			const r = await open(file.replace(/\.FCStd$/, ''))
			check(r)
			r.scene.root.updateMatrixWorld()
			const wrong = {}
			for (const [name, want] of Object.entries(objects)) {
				const box = boundsOf(r.scene, name)
				const got = [...box.min.toArray(), ...box.max.toArray()]
				// round surfaces are tessellated, so the triangles may stay a little inside
				if (box.isEmpty() || got.some((v, i) => Math.abs(v - want[i]) > 0.2)) wrong[name] = { got: got.map((v) => +v.toFixed(2)), want }
			}
			expect(wrong).toEqual({})
			r.scene.dispose()
		})
	}
})

describe('link appearance', () => {
	it('takes the colours of the target unless the link overrides them', async () => {
		const r = await open('Links')
		const colours = (name) => [].concat(r.scene.items.get(name).group.children.find((o) => o.isMesh).material)
		const hex = (name) => colours(name).map((m) => m.color.getHexString())
		expect(hex('Plain')).toEqual(['1a40cc']) // the blue of the bracket, not the link's own default grey
		expect(hex('Recoloured')).toEqual(['cc1a1a'])
		expect(colours('Recoloured')[0].opacity).toBeCloseTo(0.6)
		// one element of the array has its own colour
		expect(colours('Array')).toHaveLength(2)
		r.scene.dispose()
	})
})

describe('one model in four formats', () => {
	it.each(['Taube.FCStd', 'Taube.3mf', 'Taube.step', 'Taube.stl'])('draws %s', async (file) => {
		const scene = new FcstdScene(canvas(), { resolve })
		const problems = []
		scene.addEventListener('problem', (e) => problems.push(e.detail))
		await scene.load(readFileSync(`demo/${file}`), { path: file })
		expect(problems).toEqual([])
		expect(scene._visibleBox().isEmpty()).toBe(false)
	}, 120000)
})
