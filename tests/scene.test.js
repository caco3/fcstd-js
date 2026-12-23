// SPDX-License-Identifier: AGPL-3.0-or-later
// FcstdScene without WebGL and workers, but with the real geometry.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { memoryCache } from '../src/cache.js'
import { FcstdScene } from '../src/scene.js'
import wires from './fixtures/wires.json'
import { bool, color, cube, fcstd, linked, links, placement, prop, shape } from './helpers/fcstd.js'
import { canvas, conversions } from './helpers/scene.js'

vi.mock('three', async (original) => ({ ...await original(), WebGLRenderer: (await import('./helpers/scene.js')).FakeRenderer }))
vi.mock('../src/occt.js', async () => ({ loadOcct: (await import('./helpers/scene.js')).loadOcct }))

const bounds = (s) => {
	const b = s._visibleBox()
	return [b.min, b.max].map((v) => v.toArray().map((x) => +x.toFixed(3) + 0))
}
const meshes = (s, name) => s.items.get(name).group.children.filter((o) => o.isMesh)

async function open(spec, options) {
	const scene = new FcstdScene(canvas(), options)
	const events = []
	for (const type of ['progress', 'problem', 'missing']) scene.addEventListener(type, (e) => events.push([type, e.detail]))
	await scene.load(await fcstd(spec))
	return { scene, events }
}

const assembly = async () => ({
	objects: [['Part', 'App::Part', [placement(100), links('Group', ['A', 'B'])]],
		['A', 'Part::Box', [shape('Box.brp')]], ['B', 'Part::Box', [shape('Box.brp')]]],
	gui: { Part: [bool('Visibility', false)], A: [bool('Visibility', true)], B: [bool('Visibility', false)] },
	files: { 'Box.brp': await cube() },
})

describe('FcstdScene', () => {
	it('draws a hidden part as hidden, and shows what was visible in it', async () => {
		const { scene } = await open(await assembly())
		expect(scene._visibleBox().isEmpty()).toBe(true)
		expect(scene.state('Part')).toBe(false)
		await scene.setVisible('Part', true)
		expect(bounds(scene)).toEqual([[100, 0, 0], [105, 5, 5]])
		expect(scene.items.get('B').group.visible).toBe(false)
		expect(scene.state('Part')).toBe('mixed')
		await scene.setVisible('Part', false)
		expect(scene.items.get('A').group.visible).toBe(false)
		scene.dispose()
	})

	it('shows the part around an object that is switched on', async () => {
		const { scene } = await open(await assembly())
		await scene.setVisible('B', true)
		expect(scene.items.get('B').group.visible).toBe(true)
		expect(scene.state('Part')).toBe(true)
		scene.dispose()
	})

	it('draws an array as one mesh and one set of edges, converting the shape once', async () => {
		const before = conversions.count
		const { scene } = await open({
			objects: [['Box', 'Part::Box', [shape('Box.brp')]], ['A', 'App::Link', [linked('Box'), prop('ElementCount', 'App::PropertyIntegerConstraint', '<Integer value="50"/>')]]],
			files: { 'Box.brp': await cube() },
		})
		expect(conversions.count - before).toBe(1)
		expect(meshes(scene, 'A')).toHaveLength(1)
		expect(scene.items.get('A').group.children).toHaveLength(2)
		expect(meshes(scene, 'A')[0].geometry.index.count).toBe(50 * 36)
		scene.dispose()
	})

	it('groups the triangles of per-face colours by colour', async () => {
		const list = new DataView(new ArrayBuffer(4 + 6 * 4))
		list.setUint32(0, 6, true)
		for (let i = 0; i < 6; i++) list.setUint32(4 + i * 4, i < 3 ? 0xff0000ff : 0x0000ffff, true)
		const { scene } = await open({
			objects: [['Box', 'Part::Box', [shape('Box.brp')]]],
			gui: { Box: [bool('Visibility', true), prop('DiffuseColor', 'App::PropertyColorList', '<ColorList file="C"/>')] },
			files: { 'Box.brp': await cube(), C: new Uint8Array(list.buffer) },
		})
		const [mesh] = meshes(scene, 'Box')
		expect(mesh.material.map((m) => m.color.getHexString())).toEqual(['ff0000', '0000ff'])
		expect(mesh.geometry.groups.map((g) => g.count)).toEqual([18, 18])
		scene.dispose()
	})

	it('draws wires, keeps them when edges are off, and picks them', async () => {
		const { scene, events } = await open({
			objects: [['Sketch', 'Sketcher::SketchObject', [shape('S.brp')]]],
			gui: { Sketch: [bool('Visibility', true), color('LineColor', 0, 200, 0)] },
			files: { 'S.brp': wires.line.brep },
		})
		expect(events.filter((e) => e[0] === 'problem')).toEqual([])
		const [lines] = scene.items.get('Sketch').group.children
		expect(lines.userData.isWire).toBe(true)
		expect(lines.material.color.getHexString()).toBe('00c800')
		scene.setEdges(false)
		expect(lines.visible).toBe(true)
		expect(bounds(scene)).toEqual([[0, 0, 0], [10, 5, 2]])
		scene.fit('top')
		scene.camera.updateMatrixWorld()
		const p = new THREE.Vector3(5, 2.5, 1).project(scene.camera)
		expect(scene._pick({ clientX: ((p.x + 1) / 2) * 800, clientY: ((1 - p.y) / 2) * 600 })?.object).toBe(lines)
		scene.dispose()
	})

	it('takes shapes from the cache when a file is opened again', async () => {
		const cache = memoryCache()
		const spec = await assembly()
		const before = conversions.count
		for (let i = 0; i < 2; i++) {
			const { scene } = await open(spec, { cache })
			await scene.setVisible('Part', true)
			expect(bounds(scene)).toEqual([[100, 0, 0], [105, 5, 5]])
			scene.dispose()
		}
		expect(conversions.count - before).toBe(1)
	})

	it('reports linked files and shapes that are not there', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		const { scene, events } = await open({
			objects: [['L', 'App::Link', [linked('X', 'gone.FCStd')]], ['Bad', 'Part::Box', [shape('Bad.brp')]]],
			files: { 'Bad.brp': 'garbage' },
		})
		expect(events.find((e) => e[0] === 'missing')[1]).toEqual({ files: ['gone.FCStd'] })
		expect(events.find((e) => e[0] === 'problem')[1].name).toBe('Bad')
		warn.mockRestore()
		scene.dispose()
	})

	it('leaves tiny objects out while a heavy model moves', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		try {
			const scene = new FcstdScene(canvas())
			const add = (name, size) => {
				const group = new THREE.Group()
				const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size))
				group.add(mesh)
				scene.root.add(group)
				scene.items.set(name, { obj: {}, group })
				return mesh
			}
			const big = add('big', 100)
			const small = add('small', 0.1)
			scene.camera.position.set(0, -500, 0)
			scene._triangles = 200000
			scene._moving()
			expect([big.layers.mask, small.layers.mask]).toEqual([1, 2])
			vi.advanceTimersByTime(300)
			expect(small.layers.mask).toBe(1)
			scene.dispose()
		} finally {
			vi.useRealTimers()
		}
	})
})
