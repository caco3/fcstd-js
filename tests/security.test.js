// SPDX-License-Identifier: AGPL-3.0-or-later
// Files made to harm: each of these froze the viewer, filled its memory or gave wrong results before.
import JSZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import { parseWires } from '../src/brep.js'
import { contentKey, memoryCache } from '../src/cache.js'
import { LIMITS, parseFcstd } from '../src/parse.js'
import { FcstdScene } from '../src/scene.js'
import wires from './fixtures/wires.json'
import { cube, fcstd, linked, links, prop, shape } from './helpers/fcstd.js'
import { canvas } from './helpers/scene.js'

vi.mock('three', async (original) => ({ ...await original(), WebGLRenderer: (await import('./helpers/scene.js')).FakeRenderer }))
vi.mock('../src/occt.js', async () => ({ loadOcct: (await import('./helpers/scene.js')).loadOcct }))

const count = (n) => prop('ElementCount', 'App::PropertyIntegerConstraint', `<Integer value="${n}"/>`)
const box = ['B', 'Part::Box', [shape('B.brp')]]
const parse = async (objects, options, files) => parseFcstd(await fcstd({ objects, files: { 'B.brp': await cube(), ...files } }), options)
const byName = (m) => Object.fromEntries(m.objects.map((o) => [o.name, o]))
const left = (m) => m.problems.map((p) => p.name)

describe('copies made by links', () => {
	it('stops nested arrays from multiplying without end', async () => {
		const objects = [box]
		for (let i = 1; i <= 4; i++) objects.push([`A${i}`, 'App::Link', [linked(i === 1 ? 'B' : `A${i - 1}`), count(100)]])
		const m = await parse(objects)
		expect(byName(m).A2.instances).toHaveLength(10000)
		expect(left(m)).toEqual(['A3', 'A4'])
		expect(m.objects.reduce((n, o) => n + o.instances.length, 0)).toBeLessThanOrEqual(LIMITS.instances)
	})

	it('does not even build an array that is too long', async () => {
		const m = await parse([box, ['A', 'App::Link', [linked('B'), count(1e9)]], ['Fine', 'App::Link', [linked('B')]]])
		expect(left(m)).toEqual(['A'])
		expect(byName(m).Fine.instances).toHaveLength(1)
	})

	it('stops link groups that list each other again and again', async () => {
		// 2^60 paths through 60 groups, none of which ends in a shape
		const objects = Array.from({ length: 60 }, (_, i) => [`G${i}`, 'App::LinkGroup', [links('ElementList', i < 59 ? [`G${i + 1}`, `G${i + 1}`] : [])]])
		const m = await parse([...objects, ['L', 'App::Link', [linked('G0')]]])
		expect(left(m)).toEqual(['L'])
	})

	it('stops chains of links that are too deep', async () => {
		const objects = [box, ...Array.from({ length: 500 }, (_, i) => [`L${i}`, 'App::Link', [linked(i ? `L${i - 1}` : 'B')]])]
		const m = await parse(objects)
		expect(left(m)).toContain('L499')
		expect(left(m)).not.toContain('L10')
	})

	it('takes its bounds from the options, and the scene reports what it left out', async () => {
		const spec = { objects: [box, ['A', 'App::Link', [linked('B'), count(20)]]], files: { 'B.brp': await cube() } }
		const scene = new FcstdScene(canvas(), { limits: { instances: 10 } })
		const problems = []
		scene.addEventListener('problem', (e) => problems.push(e.detail.name))
		await scene.load(await fcstd(spec))
		expect(problems).toEqual(['A'])
		scene.dispose()
	})

	it('can switch groups that contain each other', async () => {
		const scene = new FcstdScene(canvas())
		await scene.load(await fcstd({ objects: [['A', 'App::DocumentObjectGroup', [links('Group', ['B', 'B'])]], ['B', 'App::DocumentObjectGroup', [links('Group', ['A', 'A'])]]] }))
		await scene.setVisible('A', false)
		expect(scene.state('A')).toBe(false)
		scene.dispose()
	})
})

describe('linked files', () => {
	it('are not asked for without end', async () => {
		const resolve = vi.fn(async () => null)
		const objects = Array.from({ length: 1000 }, (_, i) => [`L${i}`, 'App::Link', [linked('X', `f${i}.FCStd`)]])
		const m = await parse(objects, { resolve })
		expect(resolve).toHaveBeenCalledTimes(LIMITS.files)
		expect(m.missing).toHaveLength(1000)
	})
})

describe('damaged data', () => {
	it('does not stop the rest of the file from loading', async () => {
		const list = (name, type, tag) => prop(name, type, `<${tag} file="Short"/>`)
		const m = await parse([box, ['A', 'App::Link', [linked('B'), list('PlacementList', 'App::PropertyPlacementList', 'PlacementList'), list('ScaleList', 'App::PropertyVectorList', 'VectorList')]]], {}, { Short: 'x' })
		expect(byName(m).A.instances).toHaveLength(1)
		expect(byName(m).B.instances).toHaveLength(1)
	})

	/** How long the wire reader takes; it may throw, it must not hang */
	const read = (brep) => {
		const start = performance.now()
		try {
			parseWires(brep)
		} catch {
			// an error is fine: the shape is then drawn without wires
		}
		return performance.now() - start
	}
	const patched = (name, from, to) => {
		const out = wires[name].brep.replace(from, to)
		expect(out).not.toBe(wires[name].brep)
		return out
	}

	it('does not loop as often as a location power says', () => {
		expect(read(patched('located', /\n2 +(\d+) 1 /, '\n2 $1 3000000000 '))).toBeLessThan(500)
	})

	it.each([['locations', 'located', /Locations \d+/, 'Locations 999999999999'], ['curves', 'line', /Curves \d+/, 'Curves 999999999999']])('rejects an impossible number of %s', (_, name, from, to) => {
		expect(() => parseWires(patched(name, from, to))).toThrow(/implausible/)
	})

	it('rejects an impossible spline', () => {
		// 7 rational periodic degree poles knots
		expect(() => parseWires(patched('bspline', /\n7 0 0 +3 5 3 /, '\n7 0 0 3 999999999 3 '))).toThrow(/implausible/)
		expect(() => parseWires(patched('bspline', /\n7 0 0 +3 /, '\n7 0 0 999999999 '))).toThrow(/implausible/)
	})

	it('samples a huge arc only so finely', () => {
		const brep = patched('circle', /(\n1 +1 0 \S+) \S+\n/, '$1 1e15\n')
		expect(parseWires(brep).length).toBeLessThanOrEqual(2000 * 6)
	})
})

describe('the shape cache', () => {
	it('names shapes by their content', async () => {
		const a = await contentKey('1-brep', new TextEncoder().encode('one'))
		expect(a).toMatch(/^1-brep-[0-9a-f]{64}$/)
		expect(await contentKey('1-brep', new TextEncoder().encode('two'))).not.toBe(a)
	})

	it('is not fooled by a zip that claims the checksum and size of another shape', async () => {
		const real = await cube()
		const victim = await fcstd({ objects: [box], files: { 'B.brp': real } })
		const { crc32 } = (await JSZip.loadAsync(victim)).file('B.brp')._data
		// a line, padded to the size of the cube, stored with the cube's CRC32 in both zip headers
		const zip = await JSZip.loadAsync(await fcstd({ objects: [box], files: { 'B.brp': wires.line.brep.padEnd(real.length, '\n') } }))
		const bytes = Buffer.from(await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }))
		for (let i = bytes.indexOf('B.brp'); i >= 0; i = bytes.indexOf('B.brp', i + 1)) {
			if (i >= 30 && bytes.readUInt32LE(i - 30) === 0x04034b50) bytes.writeUInt32LE(crc32 >>> 0, i - 16)
			if (i >= 46 && bytes.readUInt32LE(i - 46) === 0x02014b50) bytes.writeUInt32LE(crc32 >>> 0, i - 30)
		}
		expect((await JSZip.loadAsync(bytes)).file('B.brp')._data.crc32 >>> 0).toBe(crc32 >>> 0)

		const cache = memoryCache()
		const extent = async (file) => {
			const scene = new FcstdScene(canvas(), { cache })
			await scene.load(file)
			const max = scene._visibleBox().max.toArray()
			scene.dispose()
			return max
		}
		expect(await extent(bytes)).toEqual([10, 5, 2])
		expect(await extent(victim)).toEqual([5, 5, 5])
	})
})
