// SPDX-License-Identifier: AGPL-3.0-or-later
// Opens a fixed sample of FreeCAD-library (https://github.com/FreeCAD/FreeCAD-library) and checks that every file opens
// and every shape converts. The files (about 80 MB) are downloaded once into .cache/ and are not part of this
// repository: they are copyrighted by their authors, under CC BY 3.0.
// files.txt is a random sample, weighted towards the smaller categories: 40 of "Mechanical Parts", 5 of each other one
// (or all it has), and the rest from anywhere.
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as THREE from 'three'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { FcstdScene } from '../../src/scene.js'
import { canvas } from '../helpers/scene.js'

vi.mock('three', async (original) => ({ ...await original(), WebGLRenderer: (await import('../helpers/scene.js')).FakeRenderer }))
vi.mock('../../src/occt.js', async () => ({ loadOcct: (await import('../helpers/scene.js')).loadOcct }))

const REVISION = 'abe9eaf5243196137c68b25dda740b30dae6a423'
const CACHE = join('.cache/freecad-library', REVISION)
const files = (await readFile('tests/library/files.txt', 'utf8')).split('\n').filter(Boolean)
const json = async (name) => JSON.parse(await readFile(`tests/library/${name}`, 'utf8'))
// files picked because they use something that is easy to break; expected.json: what FreeCAD shows of them
const picks = await json('picks.json')
const expected = await json('expected.json')

async function download(path) {
	const target = join(CACHE, path)
	if (existsSync(target)) return
	const url = `https://raw.githubusercontent.com/FreeCAD/FreeCAD-library/${REVISION}/${path.split('/').map(encodeURIComponent).join('/')}`
	// one more try: a single failed request should not fail the run
	const response = await fetch(url).then((r) => r.ok ? r : Promise.reject(new Error(r.status))).catch(() => fetch(url))
	if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
	await mkdir(dirname(target), { recursive: true })
	// an interrupted download must not stay as the cached file
	await writeFile(target + '.part', new Uint8Array(await response.arrayBuffer()))
	await rename(target + '.part', target)
}

beforeAll(async () => {
	const queue = [...files]
	const next = async () => {
		// a file that fails here fails its own test below
		for (let path = queue.shift(); path; path = queue.shift()) await download(path).catch((e) => process.stdout.write(`${e.message}\n`))
	}
	await Promise.all(Array.from({ length: 6 }, next))
}, 900000)

describe('FreeCAD-library sample', () => {
	it.each(files)('%s', { timeout: 180000 }, async (path) => {
		const scene = new FcstdScene(canvas())
		const problems = []
		scene.addEventListener('problem', (e) => problems.push(e.detail))
		await scene.load(await readFile(join(CACHE, path)))
		expect(problems).toEqual([])
		// what is shown has something to draw (empty sketches and the like aside; an empty body has no shape at all)
		const empty = [...scene.items.values()].filter((it) => it.group.visible && it.obj.hasShape && !it.group.children.length)
		expect(empty.filter((it) => !/Sketch|Plane|Line/.test(it.obj.type)).map((it) => it.obj.label)).toEqual([])
		scene.dispose()
	})
})

/** What the box does not tell: how many objects are drawn, in how many colours, and whether something is see-through */
const LOOKS = {
	'ramps-1.4.fcstd': [1, 12, false], // saved by FreeCAD 0.14, a colour per face
	'Window fixed double glazed windows with blind.FCStd': [2, 3, true], // saved by 0.16, glass
	'Generic Parametric Cabinet.FCStd': [2, 2, false], // face colours
	'battery-AA.FCStd': [1, 2, false], // face colours, a spreadsheet
	'Circular_duct_reduction.FCStd': [4, 2, true], // groups, a spreadsheet, see-through
	'arrow rest.FCStd': [2, 1, false], // a mesh
	'HC-SR04.FCStd': [1, 5, false], // mirrored parts
	'FCBL_chair.FCStd': [1, 1, false], // saved by FreeCAD 1.1
	'logitech_c920.FCStd': [18, 9, false], // an assembly with joints
	'quad_robot_tibia_left.FCStd': [0, 0, false], // an empty body: nothing to show
}

async function open(path) {
	const scene = new FcstdScene(canvas())
	await scene.load(await readFile(join(CACHE, path)))
	const materials = []
	scene.root.traverse((o) => o.isMesh && materials.push(...[].concat(o.material)))
	const drawn = [...scene.items.values()].filter((it) => it.group.visible && it.group.children.length).length
	const looks = [drawn, new Set(materials.map((m) => m.color.getHexString())).size, materials.some((m) => m.transparent)]
	// around the corners themselves, as expected.json is measured: a box of boxes is wider wherever something is turned
	const box = new THREE.Box3()
	scene.root.updateMatrixWorld()
	for (const o of scene._drawn()) box.expandByObject(o, true)
	return { scene, looks, box }
}

describe('picked models', () => {
	it.each(picks)('%s', { timeout: 180000 }, async (path) => {
		const { scene, looks, box } = await open(path)
		expect(looks).toEqual(LOOKS[path.split('/').at(-1)])
		if (!expected[path]) expect(box.isEmpty()).toBe(true)
		else {
			// the two programs tessellate round shapes differently
			const size = Math.max(...[0, 1, 2].map((i) => expected[path][i + 3] - expected[path][i]))
			const got = [...box.min.toArray(), ...box.max.toArray()]
			got.forEach((v, i) => expect(Math.abs(v - expected[path][i]), `side ${i}: ${v} for ${expected[path][i]}`).toBeLessThan(size * 0.005 + 0.01))
		}
		scene.dispose()
	})
})
