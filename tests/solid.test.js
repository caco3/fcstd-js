// SPDX-License-Identifier: AGPL-3.0-or-later
// STEP and STL files, with the real OpenCASCADE module.
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { memoryCache } from '../src/cache.js'
import { convertStl } from '../src/convert.js'
import { FcstdScene } from '../src/scene.js'
import { formatOf, solidModel } from '../src/solid.js'
import { canvas } from './helpers/scene.js'

vi.mock('three', async (original) => ({ ...await original(), WebGLRenderer: (await import('./helpers/scene.js')).FakeRenderer }))
vi.mock('../src/occt.js', async () => ({ loadOcct: (await import('./helpers/scene.js')).loadOcct }))

const step = readFileSync('tests/fixtures/assembly.step')
const text = (s) => new TextEncoder().encode(s)
const ascii = text('solid t\n facet normal 0 0 0\n  outer loop\n   vertex 0 0 0\n   vertex 10 0 0\n   vertex 0 20 0\n  endloop\n endfacet\nendsolid t\n')
function binary(header = '', count = 1) {
	const data = new Uint8Array(84 + 50)
	data.set(text(header))
	const dv = new DataView(data.buffer)
	dv.setUint32(80, count, true)
	;[0, 0, 0, 10, 0, 0, 0, 20, 0].forEach((v, i) => dv.setFloat32(96 + i * 4, v, true))
	return data
}
const bounds = (s) => {
	const b = s._visibleBox()
	return [b.min, b.max].map((v) => v.toArray().map((x) => Math.round(x) + 0))
}

async function open(data, path, options) {
	const scene = new FcstdScene(canvas(), options)
	await scene.load(data, { path })
	return scene
}

describe('kind of a file', () => {
	it('is told by the content, else by the name', () => {
		expect(formatOf(text('PK\u0003\u0004'), 'a.stl')).toBe('fcstd')
		expect(formatOf(step, 'a.FCStd')).toBe('step')
		expect(formatOf(ascii)).toBe('stl')
		expect(formatOf(binary())).toBe('stl')
		expect(formatOf(text('junk'), 'dir/a.STL')).toBe('stl')
		expect(formatOf(text('junk'), 'a.stp')).toBe('step')
		expect(formatOf(text('junk'), 'a.FCStd')).toBe('fcstd')
	})
})

describe('STEP', () => {
	it('is converted once: the next time it comes from the cache', async () => {
		const cache = memoryCache()
		const first = await open(step, 'stool.step', { cache })
		const second = new FcstdScene(canvas(), { cache })
		const convert = vi.fn()
		second._occt = async () => ({ size: 1, convert })
		await second.load(step, { path: 'stool.step' })
		expect(convert).not.toHaveBeenCalled()
		expect(bounds(second)).toEqual(bounds(first))
	})

	it('shows the assembly with its names, places and colours', async () => {
		const s = await open(step, 'CAD/stool.step')
		expect(s.model.label).toBe('stool')
		const [stool] = s.tree
		expect(stool.obj.label).toBe('Stool')
		expect(stool.children.map((c) => c.obj.label)).toEqual(['Seat', 'Leg', 'Leg'])
		expect(stool.children[0].obj.color).toEqual({ r: 204, g: 51, b: 51 })
		expect(bounds(s)).toEqual([[0, 0, 0], [60, 40, 35]])
	})

	it('hides parts, alone and with the assembly', async () => {
		const s = await open(step, 'stool.step')
		const [stool] = s.tree
		await s.setVisible(stool.children[0].obj.name, false)
		expect(bounds(s)[1][2]).toBe(30)
		expect(s.state(stool.obj.name)).toBe('mixed')
		await s.setVisible(stool.obj.name, false)
		expect(s._drawn()).toHaveLength(0)
	})

	it('draws no more shapes than the limit', async () => {
		const s = await open(step, 'stool.step', { limits: { instances: 2 } })
		expect(s.tree[0].children).toHaveLength(2)
		expect(s.model.problems).toHaveLength(1)
	})

	it('says so for a damaged file', async () => {
		await expect(open(text('ISO-10303-21;\nnothing'), 'a.step')).rejects.toThrow('STEP file could not be read')
	})
})

describe('STL', () => {
	it.each([['text', ascii], ['binary', binary()], ['binary that starts like a text file', binary('solid x')]])('shows a %s file', async (_, data) => {
		const s = await open(data, 'CAD/plate.stl')
		expect(s.tree.map((n) => n.obj.label)).toEqual(['plate'])
		expect(bounds(s)).toEqual([[0, 0, 0], [10, 20, 0]])
		const mesh = s._drawn()[0]
		expect(mesh).toBeInstanceOf(THREE.Mesh)
		expect([...mesh.geometry.getAttribute('normal').array.slice(0, 3)]).toEqual([0, 0, 1])
	})

	it('refuses a count of triangles that the file does not hold', async () => {
		expect(convertStl(binary('', 0xffffffff)).success).toBe(false)
		await expect(open(binary('', 1000), 'a.stl')).rejects.toThrow('STL file could not be read')
	})

	it('refuses numbers that are none', () => {
		expect(convertStl(text('solid\nvertex a 0 0\nvertex 1 0 0\nvertex 0 1 0\n')).success).toBe(false)
	})

	it('has lines along its folds and open borders, unless it is too large', () => {
		expect(convertStl(ascii).meshes[0].edges).toHaveLength(3 * 6)
		expect(convertStl(ascii, { edgeTriangles: 0 }).meshes[0].edges).toHaveLength(0)
	})

	it('has no structure of its own', () => {
		const model = solidModel(convertStl(ascii), 'a/b.stl', 10)
		expect(model.objects.map((o) => o.label)).toEqual(['b'])
	})
})
