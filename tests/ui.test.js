// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountViewer } from '../src/ui.js'

afterEach(() => {
	vi.restoreAllMocks()
	document.body.replaceChildren()
})

describe('mountViewer without WebGL', () => {
	it('says so instead of showing an empty view', async () => {
		// jsdom has no WebGL: the canvas gives no context, as in a browser with graphics acceleration switched off
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
		vi.spyOn(console, 'error').mockImplementation(() => {})
		const container = document.createElement('div')
		document.body.append(container)
		const ui = mountViewer(container, { labels: { noWebgl: 'No WebGL here' } })
		const note = container.querySelector('.fcstd-note')
		expect(note.hidden).toBe(false)
		expect(note.textContent).toBe('No WebGL here')
		expect(note.classList.contains('error')).toBe(true)
		expect(container.querySelector('.fcstd-toolbar')).toBeNull()
		await expect(ui.load(new ArrayBuffer(0))).rejects.toThrow('No WebGL here')
		ui.dispose()
		expect(container.querySelector('.fcstd-ui')).toBeNull()
	})
})
