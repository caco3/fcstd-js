// SPDX-License-Identifier: AGPL-3.0-or-later
// The page of the browser test: the widget as a host app uses it.
import { mountViewer } from '../../src/ui.js'
import wasmUrl from '../../src/wasm.js'

let ui = null
const problems = []
// count what is sent to the workers
let conversions = 0
const post = Worker.prototype.postMessage
Worker.prototype.postMessage = function(...args) {
	conversions++
	return post.apply(this, args)
}
const fetchDemo = async (path) => {
	const res = await fetch('/demo/' + encodeURIComponent(path))
	return res.ok ? res.arrayBuffer() : null
}
const resolve = fetchDemo

/** Only the model, seen from a direction, for the pictures in demo/screenshots */
window.picture_ = async (direction) => {
	for (const e of document.querySelectorAll('.fcstd-toolbar, .fcstd-tree, .fcstd-note')) e.style.display = 'none'
	ui.scene.axes.visible = false
	ui.scene.setInsetRight(0)
	ui.scene.resize()
	ui.scene.fit(direction)
	await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
	const { camera, controls } = ui.scene
	return { position: camera.position.toArray(), target: controls.target.toArray(), fov: camera.fov }
}

/** How many shapes are kept in IndexedDB */
window.cached_ = () => new Promise((resolve, reject) => {
	const open = indexedDB.open('fcstd-js')
	open.onerror = () => reject(open.error)
	open.onsuccess = () => {
		const count = open.result.transaction('shapes').objectStore('shapes').count()
		count.onsuccess = () => resolve(count.result)
		count.onerror = () => reject(count.error)
	}
})

/** Loads one of the demo files into a fresh viewer and reports what is on screen. */
window.open_ = async (name) => {
	ui?.dispose()
	problems.length = 0
	conversions = 0
	ui = mountViewer(document.getElementById('view'), { wasmUrl, persistentCache: true, showTree: true, resolve })
	ui.scene.addEventListener('problem', (e) => problems.push(e.detail))
	const buffer = await fetchDemo(name)
	const start = performance.now()
	await ui.load(buffer, { path: name })
	const seconds = (performance.now() - start) / 1000
	await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
	const { calls, triangles } = ui.scene.renderer.info.render
	return { seconds, calls, triangles, problems, conversions, rows: document.querySelectorAll('.fcstd-row').length }
}
