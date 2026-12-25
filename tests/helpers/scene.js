// SPDX-License-Identifier: AGPL-3.0-or-later
// What FcstdScene needs outside a browser. The test file mocks WebGLRenderer and the worker pool with these.
import { createRequire } from 'node:module'
import { convertBrep, convertMesh, convertStep, convertStl } from '../../src/convert.js'
import { convert3mf } from '../../src/threemf.js'

export class FakeRenderer {
	setPixelRatio() {}
	setSize() {}
	setClearColor() {}
	render() {}
	dispose() {}
}

let occt
export const conversions = { count: 0 }
/** The worker pool without workers: the real OpenCASCADE module in this thread */
export function loadOcct() {
	return {
		size: 2,
		async convert(data, kind, limits) {
			conversions.count++
			if (kind === 'mesh') return convertMesh(data)
			if (kind === 'stl') return convertStl(data)
			if (kind === '3mf') return convert3mf(data, limits)
			occt ??= createRequire(process.cwd() + '/package.json')('occt-import-js')()
			return kind === 'step' ? convertStep(await occt, data) : convertBrep(await occt, data)
		},
	}
}

/** jsdom decodes no pictures and draws no text: enough of both for the code that uses them */
function drawing() {
	globalThis.createImageBitmap ??= async () => ({ width: 200, height: 100, close() {} })
	HTMLCanvasElement.prototype.getContext = function() {
		return { measureText: (t) => ({ width: t.length * 30 }), fillText: (text) => (this.written ??= []).push(text) }
	}
}

export function canvas(width = 800, height = 600) {
	drawing()
	globalThis.ResizeObserver ??= class {
		observe() {}
		disconnect() {}
	}
	const el = document.createElement('canvas')
	const box = document.createElement('div')
	box.append(el)
	for (const e of [el, box]) {
		Object.defineProperty(e, 'clientWidth', { value: width })
		Object.defineProperty(e, 'clientHeight', { value: height })
	}
	el.getBoundingClientRect = () => ({ left: 0, top: 0, width, height })
	return el
}
