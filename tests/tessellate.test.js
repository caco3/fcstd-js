// SPDX-License-Identifier: AGPL-3.0-or-later
// The demo file (tools/make-demo-fcstd.py): parse it and tessellate its shapes with the real OpenCASCADE module.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { buildTree, parseFcstd, readShape } from '../src/parse.js'

const require = createRequire(process.cwd() + '/package.json')
const demo = readFileSync('tests/fixtures/demo.FCStd')

describe('demo.FCStd', () => {
	it('has the expected tree and default visibility', async () => {
		const m = await parseFcstd(demo)
		const by = Object.fromEntries(m.objects.map((o) => [o.name, o]))
		expect(buildTree(m).map((n) => n.obj.label)).toEqual(['Demo assembly'])
		expect(by.Body.visible).toBe(true)
		expect(by.Pad.visible).toBe(false)
		expect(by.HiddenBox.visible).toBe(false)
		expect(by.Cylinder.color).toEqual({ r: 255, g: 128, b: 0 })
		expect(by.Cylinder.transparency).toBe(30)
		expect(m.thumbnail).toBeTruthy()
	})

	it('tessellates a box with a hole', async () => {
		const m = await parseFcstd(demo)
		const occt = await require('occt-import-js')()
		const res = occt.ReadBrepFile(await readShape(m, m.objects.find((o) => o.name === 'Body')), null)
		expect(res.success).toBe(true)
		const pos = res.meshes.flatMap((x) => x.attributes.position.array)
		const xs = pos.filter((_, i) => i % 3 === 0)
		const zs = pos.filter((_, i) => i % 3 === 2)
		expect(Math.min(...xs)).toBeCloseTo(0)
		expect(Math.max(...xs)).toBeCloseTo(40)
		expect(Math.max(...zs)).toBeCloseTo(10)
		// 6 faces of the box plus the wall of the hole
		expect(res.meshes.reduce((n, x) => n + x.brep_faces.length, 0)).toBe(7)
	})
})
