import JSZip from 'jszip'
// SPDX-License-Identifier: AGPL-3.0-or-later
// Image planes, texts and dimensions of demo/Annotations.FCStd, and the limit on the unpacked size.
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { buildTree, parseFcstd } from '../src/parse.js'
import { FcstdScene } from '../src/scene.js'
import { unpack } from '../src/unpack.js'
import { canvas } from './helpers/scene.js'

vi.mock('three', async (original) => ({ ...await original(), WebGLRenderer: (await import('./helpers/scene.js')).FakeRenderer }))
vi.mock('../src/occt.js', async () => ({ loadOcct: (await import('./helpers/scene.js')).loadOcct }))

async function open() {
	const scene = new FcstdScene(canvas())
	const problems = []
	scene.addEventListener('problem', (e) => problems.push(e.detail))
	await scene.load(readFileSync('demo/Annotations.FCStd'))
	scene.root.updateMatrixWorld(true)
	const drawn = (name) => {
		const out = []
		scene.items.get(name).group.traverse((o) => o.geometry && out.push(o))
		return out
	}
	const box = (name) => new THREE.Box3().expandByObject(scene.items.get(name).group)
	const written = (name) => drawn(name).flatMap((o) => o.material.map?.image.written || [])
	return { scene, problems, drawn, box, written }
}
const near = (v, expected) => v.toArray().forEach((x, i) => expect(x).toBeCloseTo(expected[i], 3))

describe('image planes', () => {
	it('shows the picture at its size and place', async () => {
		const r = await open()
		expect(r.problems).toEqual([])
		const b = r.box('Picture')
		near(b.min, [5, 15, 5.2])
		near(b.max, [45, 35, 5.2])
		expect(r.drawn('Picture')[0].material.map).toBeTruthy()
		// wireframe is about shapes
		r.scene.setWireframe(true)
		expect(r.drawn('Picture')[0].material.wireframe).toBe(false)
		r.scene.dispose()
	})
})

describe('texts', () => {
	it('writes the lines at the place of the object', async () => {
		const r = await open()
		expect(r.written('Text')).toEqual(['Lying in the plane', 'second line'])
		const b = r.box('Text')
		expect(b.min.x).toBeCloseTo(0, 3)
		expect(b.max.y).toBeGreaterThan(-20)
		expect(b.min.y).toBeLessThan(-26)
		// facing the viewer: a sprite
		expect(r.scene.items.get('Text001').group.children[0].children[0].isSprite).toBe(true)
		expect(r.written('Note')).toEqual(['An annotation'])
		r.scene.dispose()
	})
})

describe('dimensions', () => {
	it('draws the lines of a length between the measured points', async () => {
		const r = await open()
		expect(r.written('Dimension')).toEqual(['80.00 mm'])
		const b = r.box('Dimension')
		expect(b.min.x).toBeCloseTo(-2, 0)
		expect(b.max.x).toBeCloseTo(82, 0)
		expect(b.min.y).toBeLessThan(-8)
		expect(r.written('Dimension001')).toEqual(['R 10.00 mm'])
		expect(r.written('Dimension002')).toEqual(['90.00°'])
		r.scene.dispose()
	})
})

describe('tree of an assembly', () => {
	it('keeps the joints in their folder', async () => {
		const model = await parseFcstd(readFileSync('demo/Workbench Assembly/Box Assembly.FCStd'))
		const names = (nodes) => nodes.map((n) => [n.obj.name, names(n.children)])
		expect(names(buildTree(model))).toEqual([['Assembly', [['Joints', [['GroundedJoint', []]]], ['Bottom', []], ['Lid', []], ['KnobLink', []]]]])
	})
})

describe('unpacked size', () => {
	it('refuses a file that unpacks to more than the limit', async () => {
		const file = readFileSync('demo/Annotations.FCStd')
		await expect(parseFcstd(file, { limits: { bytes: 1000 } })).rejects.toThrow('too large')
	})

	it('counts linked documents too', async () => {
		const read = (name) => readFileSync(`demo/Workbench Assembly/${name}`)
		const unpacked = async (name) => Object.values((await JSZip.loadAsync(read(name))).files).reduce((n, f) => n + f._data.uncompressedSize, 0)
		const main = await unpacked('Box Assembly.FCStd')
		const model = await parseFcstd(read('Box Assembly.FCStd'), { resolve: async (p) => read(p), limits: { bytes: main + 100 } })
		expect(model.missing).toEqual(['Knob.FCStd'])
	})

	it('stops an entry that is larger than the zip says', async () => {
		const zip = new JSZip()
		zip.file('bomb', new Uint8Array(100000), { compression: 'DEFLATE' })
		const loaded = await JSZip.loadAsync(await zip.generateAsync({ type: 'uint8array' }))
		loaded.file('bomb')._data.uncompressedSize = 10
		await expect(unpack(loaded.file('bomb'))).rejects.toThrow('larger than it says')
	})
})
