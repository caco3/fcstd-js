// SPDX-License-Identifier: AGPL-3.0-or-later
// The box in the object tree: shown, see-through, hidden.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountViewer } from '../src/ui.js'
import { canvas } from './helpers/scene.js'

vi.mock('three', async (original) => ({ ...await original(), WebGLRenderer: (await import('./helpers/scene.js')).FakeRenderer }))
vi.mock('../src/occt.js', async () => ({ loadOcct: (await import('./helpers/scene.js')).loadOcct }))

afterEach(() => document.body.replaceChildren())

async function mount() {
	canvas() // prepares what jsdom lacks
	const container = document.body.appendChild(document.createElement('div'))
	const ui = mountViewer(container)
	await ui.load(readFileSync('tests/fixtures/assembly.step'), { path: 'assembly.step' })
	const boxes = [...container.querySelectorAll('.fcstd-row input')]
	const look = (cb) => cb.indeterminate ? 'mixed' : !cb.checked ? 'off' : cb.classList.contains('fcstd-see') ? 'see' : 'on'
	const materials = () => {
		const out = []
		ui.scene.root.traverse((o) => o.isMesh && out.push(...[].concat(o.material)))
		return out
	}
	return { ui, boxes, look, materials }
}

describe('the box of an object', () => {
	it('goes from solid to see-through to hidden and back', async () => {
		const { boxes, look, materials } = await mount()
		const [document_] = boxes
		expect(look(document_)).toBe('on')
		document_.click()
		await vi.waitFor(() => expect(boxes.map(look)).toEqual(boxes.map(() => 'see')))
		expect(materials().every((m) => m.transparent && m.opacity === 0.25 && !m.depthWrite)).toBe(true)
		document_.click()
		await vi.waitFor(() => expect(look(document_)).toBe('off'))
		document_.click()
		await vi.waitFor(() => expect(boxes.map(look)).toEqual(boxes.map(() => 'on')))
		expect(materials().every((m) => !m.transparent && m.opacity === 1 && m.depthWrite)).toBe(true)
	})

	it('has no see-through state where there are no surfaces', async () => {
		const { ui, boxes, look } = await mount()
		const meshes = []
		ui.scene.root.traverse((o) => o.isMesh && meshes.push(o))
		for (const o of meshes) o.removeFromParent()
		boxes[0].click()
		await vi.waitFor(() => expect(look(boxes[0])).toBe('off'))
	})

	it('starts see-through where the file says so, and is solid when shown as such', async () => {
		const { ui, boxes, look, materials } = await mount()
		// as a file with a transparency of 60 % would be
		for (const m of materials()) Object.assign(m, { transparent: true, opacity: 0.4 })
		ui.scene.dispatchEvent(new CustomEvent('progress', { detail: { done: 1, total: 1, label: '' } }))
		expect(look(boxes[0])).toBe('see')
		boxes[0].click()
		await vi.waitFor(() => expect(look(boxes[0])).toBe('off'))
		boxes[0].click()
		await vi.waitFor(() => expect(look(boxes[0])).toBe('on'))
		expect(materials().every((m) => !m.transparent && m.opacity === 1 && m.depthWrite)).toBe(true)
		boxes[0].click()
		await vi.waitFor(() => expect(look(boxes[0])).toBe('see'))
		// the file's own transparency, not more
		expect(materials().every((m) => m.transparent && m.opacity === 0.4)).toBe(true)
	})

	it('shows a container as mixed where its objects differ, and then shows all solid', async () => {
		const { boxes, look, materials } = await mount()
		const leaf = boxes.at(-1)
		leaf.click()
		await vi.waitFor(() => expect(look(leaf)).toBe('see'))
		expect(look(boxes[0])).toBe('mixed')
		boxes[0].click()
		await vi.waitFor(() => expect(boxes.map(look)).toEqual(boxes.map(() => 'on')))
		expect(materials().some((m) => m.transparent)).toBe(false)
	})
})
