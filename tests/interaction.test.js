// SPDX-License-Identifier: AGPL-3.0-or-later
// The mouse on the 3D view, and the controls of the widget.
import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FcstdScene } from '../src/scene.js'
import { mountViewer } from '../src/ui.js'
import { cube, fcstd, links, shape } from './helpers/fcstd.js'
import { canvas } from './helpers/scene.js'

vi.mock('three', async (original) => ({ ...await original(), WebGLRenderer: (await import('./helpers/scene.js')).FakeRenderer }))
vi.mock('../src/occt.js', async () => ({ loadOcct: (await import('./helpers/scene.js')).loadOcct }))

afterEach(() => document.body.replaceChildren())

const model = async () => fcstd({
	objects: [['Part', 'App::Part', [links('Group', ['Box'])]], ['Box', 'Part::Box', [shape('Box.brp')]]],
	files: { 'Box.brp': await cube() },
})

const pointer = (el, type, x, y, more = {}) => el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y, pageX: x, pageY: y, ...more }))

async function view() {
	const el = canvas()
	el.setPointerCapture = () => {}
	el.releasePointerCapture = () => {}
	const scene = new FcstdScene(el)
	await scene.load(await model())
	scene.fit('front')
	scene.camera.updateMatrixWorld()
	return { el, scene }
}
/** The middle of the box on the canvas */
const middle = [400, 300]
const emissive = (scene) => scene.items.get('Box').group.children.find((o) => o.isMesh).material.emissive.getHex()

describe('mouse', () => {
	it('selects and highlights on a click, and clears on a click beside', async () => {
		const { el, scene } = await view()
		const selected = []
		scene.addEventListener('select', (e) => selected.push(e.detail))
		pointer(el, 'pointerdown', ...middle)
		pointer(el, 'pointerup', ...middle)
		expect(emissive(scene)).not.toBe(0)
		pointer(el, 'pointerdown', 5, 5)
		pointer(el, 'pointerup', 5, 5)
		expect(emissive(scene)).toBe(0)
		expect(selected).toEqual(['Box', null])
		scene.dispose()
	})

	it('turns the view around the point under it when dragged, without selecting', async () => {
		const { el, scene } = await view()
		pointer(el, 'pointerdown', ...middle)
		const pivot = scene._rot.pivot.clone()
		const before = scene.camera.position.clone()
		const distance = before.distanceTo(pivot)
		pointer(el, 'pointermove', middle[0] + 60, middle[1] + 20)
		pointer(el, 'pointerup', middle[0] + 60, middle[1] + 20)
		expect(scene.camera.position.distanceTo(before)).toBeGreaterThan(1)
		expect(scene.camera.position.distanceTo(pivot)).toBeCloseTo(distance, 5)
		expect(scene.selected).toBeNull()
		scene.dispose()
	})

	it('does not turn with a modifier key or after a cancelled touch', async () => {
		const { el, scene } = await view()
		pointer(el, 'pointerdown', ...middle, { shiftKey: true })
		expect(scene._rot).toBeNull()
		pointer(el, 'pointercancel', ...middle)
		pointer(el, 'pointerdown', ...middle)
		pointer(el, 'pointercancel', ...middle)
		expect(scene._rot).toBeNull()
		scene.dispose()
	})
})

describe('widget controls', () => {
	async function widget() {
		canvas() // provides ResizeObserver
		const container = document.createElement('div')
		document.body.append(container)
		const ui = mountViewer(container, { showTree: true })
		await ui.load(await model())
		const button = (text) => [...container.querySelectorAll('button')].find((b) => b.textContent === text)
		const check = (text) => [...container.querySelectorAll('.fcstd-toolbar label')].find((l) => l.textContent === text).querySelector('input')
		const set = (input, value) => {
			input.checked = value
			input.dispatchEvent(new Event('change'))
		}
		return { ui, container, button, check, set }
	}
	const parts = (ui) => ui.scene.items.get('Box').group.children

	it('switches edges and wireframe', async () => {
		const { ui, check, set } = await widget()
		const [mesh, edges] = parts(ui)
		set(check('Edges'), false)
		expect(edges.visible).toBe(false)
		set(check('Edges'), true)
		set(check('Wireframe'), true)
		expect(mesh.material.wireframe).toBe(true)
		expect(edges.visible).toBe(false)
		ui.dispose()
	})

	it('sets the standard views and fits', async () => {
		const { ui, container, button } = await widget()
		const direction = () => ui.scene.camera.position.clone().sub(ui.scene.controls.target).normalize().toArray().map((v) => Math.round(v) + 0)
		const select = container.querySelector('select')
		select.value = 'right'
		select.dispatchEvent(new Event('change'))
		expect(direction()).toEqual([1, 0, 0])
		expect(select.value).toBe('')
		ui.scene.controls.target.add(new THREE.Vector3(500, 0, 0))
		ui.scene.camera.position.add(new THREE.Vector3(500, 0, 0))
		button('Fit').click()
		expect(ui.scene.controls.target.toArray().map(Math.round)).toEqual([3, 3, 3])
		ui.dispose()
	})

	it('hides the tree and folds its branches', async () => {
		const { ui, container, button } = await widget()
		const tree = container.querySelector('.fcstd-tree')
		button('Objects').click()
		expect(tree.hidden).toBe(true)
		button('Objects').click()
		expect(tree.hidden).toBe(false)
		const [root, part] = tree.querySelectorAll('button.fcstd-fold')
		const branch = (fold) => fold.closest('li').querySelector(':scope > ul')
		expect(branch(part).hidden).toBe(true)
		part.click()
		expect(branch(part).hidden).toBe(false)
		root.click()
		expect(branch(root).hidden).toBe(true)
		ui.dispose()
	})
})

describe('loading a second file before the first is done', () => {
	const boxes = async (names) => {
		const file = await cube()
		return fcstd({ objects: names.map((n) => [n, 'Part::Box', [shape('Box.brp')]]), files: { 'Box.brp': file } })
	}
	const first = () => boxes(['A', 'B', 'C', 'D'])
	const second = () => boxes(['Other'])
	const onlySecond = (scene) => {
		expect([...scene.items.keys()]).toEqual(['Other'])
		expect(scene.model.objects.map((o) => o.name)).toEqual(['Other'])
		expect(scene.root.children.map((g) => g.name)).toEqual(['Other'])
		expect(scene.items.get('Other').group.children.length).toBeGreaterThan(0)
	}

	it('keeps only the second one, started while the first is read', async () => {
		const scene = new FcstdScene(canvas())
		const [a, b] = [await first(), await second()]
		await Promise.all([scene.load(a), scene.load(b)])
		onlySecond(scene)
		scene.dispose()
	})

	it('keeps only the second one, started while the first is converted', async () => {
		const scene = new FcstdScene(canvas())
		const [a, b] = [await first(), await second()]
		let next
		const shown = []
		scene.addEventListener('progress', (e) => {
			shown.push(e.detail.label)
			if (e.detail.label === 'A') next = scene.load(b)
		})
		await scene.load(a)
		await next
		onlySecond(scene)
		// nothing more is reported for the abandoned file
		expect(shown.slice(shown.indexOf('Other'))).toEqual(['Other', ''])
		scene.dispose()
	})

	it('adds nothing after clear()', async () => {
		const scene = new FcstdScene(canvas())
		const loading = scene.load(await first())
		scene.clear()
		await loading
		expect(scene.items.size).toBe(0)
		expect(scene.root.children).toEqual([])
		expect(scene.model).toBeNull()
		scene.dispose()
	})

	it('does not report the failure of the abandoned one over the second file', async () => {
		canvas() // provides ResizeObserver
		vi.spyOn(console, 'error').mockImplementation(() => {})
		const container = document.createElement('div')
		document.body.append(container)
		const ui = mountViewer(container)
		// the first file fails only after the second one is shown
		let fail
		vi.spyOn(ui.scene, 'load').mockImplementationOnce(() => new Promise((_, reject) => {
			fail = reject
		}))
		const broken = ui.load(new Uint8Array())
		await ui.load(await second())
		fail(new Error('damaged'))
		await expect(broken).rejects.toThrow('damaged')
		expect(container.querySelector('.fcstd-note').hidden).toBe(true)
		onlySecond(ui.scene)
		ui.dispose()
		vi.restoreAllMocks()
	})
})
