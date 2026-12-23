// SPDX-License-Identifier: AGPL-3.0-or-later
// Wires from OpenCASCADE's text BREP format. occt-import-js only returns faces, so the edges that belong to no face
// (sketches, Draft wires, helices) are read here: the sections Locations, Curves and TShapes.

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
const STEP = Math.PI / 32
// Bounds, so that a damaged or hostile file cannot keep a worker busy or use up its memory
const MAX_DEGREE = 50
const MAX_SAMPLES = 2000
const MAX_VALUES = 6e6
const MAX_VISITS = 1e6

/** A count from the file: an integer from 0 to max, or the file is not to be believed. */
function size(n, max) {
	if (!Number.isInteger(n) || n < 0 || n > max) throw new Error('implausible number in the shape')
	return n
}

/** a * b for 3x4 row major matrices */
function mul(a, b) {
	const r = new Array(12)
	for (let i = 0; i < 3; i++) {
		for (let j = 0; j < 4; j++) {
			r[i * 4 + j] = a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j] + (j === 3 ? a[i * 4 + 3] : 0)
		}
	}
	return r
}

function invert(m) {
	const [a, b, c, x, d, e, f, y, g, h, i, z] = m
	const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
	const r = [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det, 0, (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det, 0, (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det, 0]
	for (let k = 0; k < 3; k++) r[k * 4 + 3] = -(r[k * 4] * x + r[k * 4 + 1] * y + r[k * 4 + 2] * z)
	return r
}

function reader(text) {
	const tokens = text.split(/\s+/).filter(Boolean)
	let i = 0
	// there cannot be more of anything than there are tokens
	return { next: () => Number(tokens[i++]), count: (n) => size(n, tokens.length) }
}

function locations(text, count) {
	const r = reader(text)
	const out = [IDENTITY]
	for (let n = r.count(count); n > 0; n--) {
		if (r.next() === 1) out.push(Array.from({ length: 12 }, r.next))
		else {
			// a product of earlier locations with powers, ended by 0
			let m = IDENTITY
			for (let idx = r.next(); idx; idx = r.next()) {
				const power = r.next()
				let f = power < 0 ? invert(out[idx]) : out[idx]
				// by squaring: the power is whatever the file says
				for (let k = size(Math.abs(power), Number.MAX_SAFE_INTEGER); k > 0; k = Math.floor(k / 2)) {
					if (k % 2) m = mul(f, m)
					if (k > 1) f = mul(f, f)
				}
			}
			out.push(m)
		}
	}
	return out
}

const vec = (r) => [r.next(), r.next(), r.next()]
const combine = (o, ...terms) => terms.reduce((p, [f, v]) => [p[0] + f * v[0], p[1] + f * v[1], p[2] + f * v[2]], o)
const range = (f, l, n) => {
	const steps = Math.max(1, Math.min(MAX_SAMPLES, Math.ceil(n) || 1))
	return Array.from({ length: steps + 1 }, (_, i) => f + ((l - f) * i) / steps)
}

/** de Boor on homogeneous poles; span is the knot interval that contains u */
function deBoor(poles, knots, degree, u) {
	let span = degree
	while (span < poles.length - 1 && u >= knots[span + 1]) span++
	const d = Array.from({ length: degree + 1 }, (_, j) => poles[span - degree + j].slice())
	for (let k = 1; k <= degree; k++) {
		for (let j = degree; j >= k; j--) {
			const lo = knots[span - degree + j]
			const den = knots[span + 1 + j - k] - lo
			const a = den ? (u - lo) / den : 0
			d[j] = d[j].map((v, c) => (1 - a) * d[j - 1][c] + a * v)
		}
	}
	const [x, y, z, w] = d[degree]
	return [x / w, y / w, z / w]
}

function spline(rational, periodic, degree, nPoles, r, knotList) {
	size(degree, MAX_DEGREE)
	const poles = Array.from({ length: r.count(nPoles) }, () => {
		const p = vec(r)
		const w = rational ? r.next() : 1
		return [p[0] * w, p[1] * w, p[2] * w, w]
	})
	const { knots, mults } = knotList()
	for (const m of mults) size(m, degree + 1)
	let flat = knots.flatMap((k, i) => Array(mults[i]).fill(k))
	let all = poles
	const breaks = knots.slice()
	if (periodic) {
		// unroll: the pole count is the sum of all multiplicities but the last
		const period = knots.at(-1) - knots[0]
		const base = flat.slice(0, flat.length - mults.at(-1))
		const n = base.length
		const at = (i) => base[((i % n) + n) % n] + Math.floor(i / n) * period
		const shift = mults[0] - 1
		flat = Array.from({ length: n + 2 * degree + 1 }, (_, i) => at(i + shift - degree))
		all = Array.from({ length: n + degree }, (_, i) => poles[i % n])
	}
	return (f, l) => {
		const cuts = [f, ...breaks.filter((k) => k > f && k < l), l]
		const per = degree < 2 ? 1 : 12
		return cuts.slice(1).flatMap((b, i) => range(cuts[i], b, per).slice(i ? 1 : 0)).map((u) => {
			const period = knots.at(-1) - knots[0]
			const v = periodic ? knots[0] + ((((u - knots[0]) % period) + period) % period) : u
			return deBoor(all, flat, degree, v)
		})
	}
}

/** Reads one curve; returns a function (first, last) => points */
function curve(r) {
	const type = r.next()
	if (type === 1) {
		const p = vec(r), d = vec(r)
		return (f, l) => [f, l].map((t) => combine(p, [t, d]))
	}
	if (type >= 2 && type <= 5) {
		const c = vec(r)
		vec(r) // axis
		const x = vec(r), y = vec(r)
		const a = r.next()
		const b = type === 3 || type === 5 ? r.next() : a
		const at = {
			2: (t) => combine(c, [a * Math.cos(t), x], [a * Math.sin(t), y]),
			3: (t) => combine(c, [a * Math.cos(t), x], [b * Math.sin(t), y]),
			4: (t) => combine(c, [(t * t) / (4 * a || 1), x], [t, y]),
			5: (t) => combine(c, [a * Math.cosh(t), x], [b * Math.sinh(t), y]),
		}[type]
		return (f, l) => range(f, l, type <= 3 ? Math.max(2, Math.ceil(Math.abs(l - f) / STEP)) : 48).map(at)
	}
	if (type === 6) {
		const rational = r.next(), degree = size(r.next(), MAX_DEGREE)
		return spline(rational, 0, degree, degree + 1, r, () => ({ knots: [0, 1], mults: [degree + 1, degree + 1] }))
	}
	if (type === 7) {
		const rational = r.next(), periodic = r.next(), degree = r.next(), nPoles = r.next(), nKnots = r.next()
		return spline(rational, periodic, degree, nPoles, r, () => {
			const k = Array.from({ length: r.count(nKnots) }, () => [r.next(), r.next()])
			return { knots: k.map((x) => x[0]), mults: k.map((x) => x[1]) }
		})
	}
	if (type === 8) {
		r.next()
		r.next() // the edge has its own range
		return curve(r)
	}
	if (type === 9) {
		const offset = r.next()
		const dir = vec(r)
		const basis = curve(r)
		return (f, l) => {
			const pts = basis(f, l)
			return pts.map((p, i) => {
				const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]
				const t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
				const n = [t[1] * dir[2] - t[2] * dir[1], t[2] * dir[0] - t[0] * dir[2], t[0] * dir[1] - t[1] * dir[0]]
				return combine(p, [offset / (Math.hypot(...n) || 1), n])
			})
		}
	}
	throw new Error('unknown curve type ' + type)
}

const SHAPE_TYPES = new Set(['Ve', 'Ed', 'Wi', 'Fa', 'Sh', 'So', 'CS', 'Co'])

/**
 * The edges of a text BREP that belong to no face, as line segments.
 *
 * @param {string} text the content of a .brp file
 * @param {object} [options]
 * @param {boolean} [options.all] also the edges of faces
 * @return {Float32Array} x y z of the two ends of each segment
 */
export function parseWires(text, options = {}) {
	const head = (name) => {
		const m = new RegExp(`^${name} (\\d+)[ \\t\\r]*$`, 'm').exec(text)
		return m && { count: Number(m[1]), start: m.index, body: m.index + m[0].length }
	}
	const loc = head('Locations'), c2 = head('Curve2ds'), cu = head('Curves'), poly = head('Polygon3D'), ts = head('TShapes')
	if (!loc || !c2 || !cu || !poly || !ts) return new Float32Array()
	const locs = locations(text.slice(loc.body, c2.start), loc.count)

	// --- shapes, in the order of writing: children come before their parents ---
	const shapes = []
	const lines = text.slice(ts.body).split('\n').map((l) => l.trim()).filter(Boolean)
	let i = 0
	const refs = () => {
		const t = []
		for (let end = false; i < lines.length && !end;) {
			for (const token of lines[i++].split(/\s+/)) {
				t.push(token)
				end ||= token === '*'
			}
		}
		const out = []
		for (let k = 0; t[k] !== '*' && k + 1 < t.length; k += 2) out.push([Number(t[k].slice(1)), Number(t[k + 1])])
		return out
	}
	while (i < lines.length && shapes.length < ts.count) {
		const type = lines[i++]
		if (!SHAPE_TYPES.has(type)) continue
		const shape = { type, rep: null, children: [] }
		let first = true
		while (i < lines.length && !/^[01]{7}$/.test(lines[i])) {
			const t = type === 'Ed' && !first && !shape.rep && lines[i].split(/\s+/)
			if (t && t.length === 5 && t[0] === '1') shape.rep = { curve: +t[1], loc: +t[2], first: +t[3], last: +t[4] }
			first = false
			i++
		}
		i++ // flags
		shape.children = refs()
		shapes.push(shape)
	}
	const root = (lines[i] || '').split(/\s+/)
	if (!shapes.length || !/^[+-]/.test(root[0])) return new Float32Array()

	// --- curves ---
	const r = reader(text.slice(cu.body, poly.start))
	const curves = Array.from({ length: r.count(cu.count) }, () => curve(r))

	const out = []
	const seen = new Set()
	let visits = 0
	// a reference counts from the end of the list: +1 is the last shape written
	const walk = (ref, locIndex, matrix) => {
		const index = shapes.length - ref
		const shape = shapes[index]
		if (!shape || (shape.type === 'Fa' && !options.all)) return
		if (++visits > MAX_VISITS) throw new Error('the shape is referenced too often')
		const m = locIndex ? mul(matrix, locs[locIndex]) : matrix
		if (shape.type === 'Ed') {
			const rep = shape.rep
			const key = index + ':' + m.join()
			if (!rep || seen.has(key)) return
			seen.add(key)
			const em = rep.loc ? mul(m, locs[rep.loc]) : m
			const pts = curves[rep.curve - 1](rep.first, rep.last).map((p) => [0, 1, 2].map((k) => em[k * 4] * p[0] + em[k * 4 + 1] * p[1] + em[k * 4 + 2] * p[2] + em[k * 4 + 3]))
			if (out.length + pts.length * 6 > MAX_VALUES) throw new Error('too many wires in the shape')
			for (let k = 1; k < pts.length; k++) out.push(...pts[k - 1], ...pts[k])
			return
		}
		for (const [child, l] of shape.children) walk(child, l, m)
	}
	walk(Number(root[0].slice(1)), Number(root[1]), IDENTITY)
	return new Float32Array(out)
}
