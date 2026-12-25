// SPDX-License-Identifier: AGPL-3.0-or-later
// The object tree of the widget.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountViewer } from '../src/ui.js'
import { cube, fcstd, linked, links, shape } from './helpers/fcstd.js'
import { canvas } from './helpers/scene.js'

vi.mock('three', async (original) => ({ ...await original(), WebGLRenderer: (await import('./helpers/scene.js')).FakeRenderer }))
vi.mock('../src/occt.js', async () => ({ loadOcct: (await import('./helpers/scene.js')).loadOcct }))

afterEach(() => document.body.replaceChildren())

describe('object tree', () => {
	it('has the document as its root, which switches everything', async () => {
		canvas() // provides ResizeObserver
		Element.prototype.scrollIntoView = () => {}
		const container = document.createElement('div')
		document.body.append(container)
		const ui = mountViewer(container, { showTree: true })
		await ui.load(await fcstd({
			label: 'My model',
			objects: [['Part', 'App::Part', [links('Group', ['Box'])]], ['Box', 'Part::Box', [shape('Box.brp')]], ['L', 'App::Link', [linked('X', 'gone.FCStd')]]],
			files: { 'Box.brp': await cube() },
		}))
		const root = container.querySelector('.fcstd-document')
		expect(root.textContent).toBe('My model')
		expect(container.querySelector('.fcstd-note').textContent).toContain('gone.FCStd')
		const cb = root.querySelector('input')
		cb.click() // see-through
		await vi.waitFor(() => expect(cb.classList.contains('fcstd-see')).toBe(true))
		cb.click()
		await vi.waitFor(() => expect(ui.scene.items.get('Box').group.visible).toBe(false))
		cb.click()
		await vi.waitFor(() => expect(ui.scene.items.get('Box').group.visible).toBe(true))
		ui.scene.select('Box')
		expect(container.querySelector('.fcstd-row.sel').textContent).toBe('Box')
		ui.dispose()
	})
})
