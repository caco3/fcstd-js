// SPDX-License-Identifier: AGPL-3.0-or-later
// The wire reader against BREP files and points written by OpenCASCADE (tools/make-wire-fixtures.py).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseWires } from '../src/brep.js'

const fixtures = JSON.parse(readFileSync('tests/fixtures/wires.json', 'utf8'))

/** Distance of a point from the nearest of the line segments */
function distance(p, seg) {
	let best = Infinity
	for (let i = 0; i < seg.length; i += 6) {
		const a = seg.slice(i, i + 3), b = seg.slice(i + 3, i + 6)
		const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
		const len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2
		const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / len)) : 0
		best = Math.min(best, Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1], p[2] - a[2] - t * d[2]))
	}
	return best
}

const onPath = (points, seg) => Math.max(...points.map((p) => distance(p, seg)))

describe('parseWires', () => {
	for (const name of Object.keys(fixtures).filter((n) => n !== 'face and free edge')) {
		it(`follows the curve: ${name}`, () => {
			const seg = parseWires(fixtures[name].brep)
			expect(seg.length).toBeGreaterThan(0)
			// polylines: allow the sag between two of their points
			expect(onPath(fixtures[name].points, seg)).toBeLessThan(0.05)
		})
	}

	it('returns only the edges that belong to no face, unless asked for all', () => {
		const f = fixtures['face and free edge']
		const free = parseWires(f.brep)
		expect(free.length).toBe(6)
		expect(onPath(f.points, free)).toBeLessThan(1e-5)
		expect(onPath(f.all, parseWires(f.brep, { all: true }))).toBeLessThan(1e-5)
	})

	it('gives nothing for what it cannot read', () => {
		expect(parseWires('').length).toBe(0)
		expect(parseWires('x').length).toBe(0)
	})
})
