// SPDX-License-Identifier: AGPL-3.0-or-later
// The page of the browser test: the widget as a host app uses it.
import { mountViewer } from '../../src/ui.js'
import wasmUrl from '../../src/wasm.js'

let ui = null
const problems = []
const fetchDemo = async (path) => {
	const res = await fetch('/demo/' + encodeURIComponent(path))
	return res.ok ? res.arrayBuffer() : null
}
const resolve = fetchDemo

/** Loads one of the demo files into a fresh viewer and reports what is on screen. */
window.open_ = async (name) => {
	ui?.dispose()
	problems.length = 0
	ui = mountViewer(document.getElementById('view'), { wasmUrl, persistentCache: true, showTree: true, resolve })
	ui.scene.addEventListener('problem', (e) => problems.push(e.detail))
	const buffer = await fetchDemo(name)
	const start = performance.now()
	await ui.load(buffer, { path: name })
	const seconds = (performance.now() - start) / 1000
	await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
	const { calls, triangles } = ui.scene.renderer.info.render
	return { seconds, calls, triangles, problems, rows: document.querySelectorAll('.fcstd-row').length }
}
