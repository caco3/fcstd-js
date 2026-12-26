// SPDX-License-Identifier: AGPL-3.0-or-later
// A ready-made viewer widget on top of FcstdScene: canvas, toolbar (views, fit, edges, wireframe) and
// object tree. Plain DOM, no framework, so any host can mount it (a Vue 2 or 3 component, a static page).
// Colours come from CSS variables of the container, so the host can match its theme (see THEME_VARIABLES).
import { FcstdScene, VIEWS } from './scene.js'

export const THEME_VARIABLES = {
	'--fcstd-bg': 'canvas background and base colour',
	'--fcstd-fg': 'text',
	'--fcstd-muted': 'secondary text, icons',
	'--fcstd-panel': 'toolbar and tree background (the base colour is mixed in, so it can be translucent)',
	'--fcstd-border': 'borders',
	'--fcstd-accent': 'highlight colour',
	'--fcstd-accent-text': 'text on the highlight colour',
	'--fcstd-radius': 'corner radius of panels',
}

const DEFAULT_LABELS = {
	view: 'View', iso: 'Isometric', front: 'Front', back: 'Back', top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right',
	fit: 'Fit', edges: 'Edges', wireframe: 'Wireframe', objects: 'Objects',
	preparing: 'Preparing {label} ({done}/{total})', convertFailed: 'Could not convert {label}: {message}',
	missing: 'Linked files not available: {files}', document: 'Document', transparent: 'Transparent',
	noWebgl: 'WebGL is not available in this browser, so the 3D view cannot be shown. In Chrome, switch on "Use graphics acceleration when available" in the system settings and check chrome://gpu.', failed: 'This file cannot be shown: {message}',
}

const CSS = `
.fcstd-ui { --_bg: var(--fcstd-bg, #ffffff); --_fg: var(--fcstd-fg, #222222); --_muted: var(--fcstd-muted, #6b7280); --_panel: var(--fcstd-panel, #ffffff); --_border: var(--fcstd-border, #d5d9e2); --_accent: var(--fcstd-accent, #2563eb); --_accent-text: var(--fcstd-accent-text, #ffffff); --_radius: var(--fcstd-radius, 10px);
	position: relative; width: 100%; height: 100%; min-height: 0; overflow: hidden; background: var(--_bg); color: var(--_fg); font: 14px/1.4 system-ui, sans-serif; }
.fcstd-ui * { box-sizing: border-box; }
.fcstd-ui canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; outline: none; }
.fcstd-ui .fcstd-panel { background: color-mix(in srgb, var(--_panel) 88%, transparent); border-radius: var(--_radius); box-shadow: 0 0 0 1px var(--_border), 0 2px 10px #0003; backdrop-filter: blur(6px); }
.fcstd-ui .fcstd-toolbar { position: absolute; top: 8px; left: 8px; right: 8px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; width: fit-content; max-width: calc(100% - 16px); padding: 6px 8px; z-index: 2; }
.fcstd-ui .fcstd-toolbar label { display: inline-flex; gap: 4px; align-items: center; cursor: pointer; color: var(--_fg); margin: 0; }
.fcstd-ui button, .fcstd-ui select { font: inherit; color: var(--_fg); background: var(--_bg); border: 1px solid var(--_border); border-radius: calc(var(--_radius) - 2px); min-height: 32px; width: auto; margin: 0; padding: 0 12px; cursor: pointer; }
.fcstd-ui button:hover, .fcstd-ui select:hover { border-color: var(--_accent); }
.fcstd-ui button.active { background: var(--_accent); color: var(--_accent-text); border-color: var(--_accent); }
.fcstd-ui input[type=checkbox] { accent-color: var(--_accent); }
/* A host's styles for text fields must not reach the checkboxes: Nextcloud's make them tall, with a margin, and give a
   focused one the text cursor. All states have the size of a native box, so that the rows do not change height. */
.fcstd-ui input[type=checkbox], .fcstd-ui input[type=checkbox]:focus { box-sizing: border-box !important; flex: none; width: 13px !important; min-width: 0 !important; height: 13px !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; cursor: pointer !important; }
.fcstd-ui input[type=checkbox].fcstd-see { appearance: none !important; border: 1px solid var(--_accent) !important; border-radius: 3px !important; background: linear-gradient(135deg, var(--_accent) 50%, var(--_bg) 50%) !important; }
.fcstd-ui .fcstd-tree { position: absolute; top: 56px; right: 8px; bottom: 8px; width: min(320px, 70%); overflow: auto; padding: 6px; z-index: 1; }
.fcstd-ui .fcstd-tree[hidden] { display: none; }
.fcstd-ui .fcstd-tree ul { list-style: none; margin: 0; padding: 0; }
.fcstd-ui .fcstd-tree ul ul { padding-inline-start: 14px; }
.fcstd-ui .fcstd-row { display: flex; align-items: center; gap: 4px; min-height: 28px; padding: 0 4px; border-radius: 4px; }
.fcstd-ui .fcstd-row.off .fcstd-label { opacity: 0.55; }
.fcstd-ui .fcstd-row.sel { background: color-mix(in srgb, var(--_accent) 25%, transparent); }
.fcstd-ui .fcstd-fold { width: 16px; height: 16px; flex: none; padding: 0; min-height: 0; border: 0; background: none; position: relative; }
.fcstd-ui button.fcstd-fold::before { content: ''; position: absolute; inset: 4px 5px; border-right: 2px solid var(--_muted); border-bottom: 2px solid var(--_muted); transform: rotate(45deg) translate(-1px, -1px); }
.fcstd-ui .fcstd-fold.closed::before { transform: rotate(-45deg); }
.fcstd-ui .fcstd-sw { width: 10px; height: 10px; border-radius: 2px; flex: none; box-shadow: inset 0 0 0 1px var(--_border); }
.fcstd-ui .fcstd-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; flex: 1; }
.fcstd-ui .fcstd-note { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); padding: 6px 14px; max-width: 90%; z-index: 2; }
.fcstd-ui .fcstd-note.error { color: #d33; }
`

let cssAdded = false
function addCss() {
	if (cssAdded) return
	cssAdded = true
	const style = document.createElement('style')
	style.textContent = CSS
	document.head.append(style)
}

function el(tag, props = {}, ...children) {
	const e = Object.assign(document.createElement(tag), props)
	e.append(...children)
	return e
}

const fmt = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k])

/**
 * Mounts the viewer widget into a container (which needs a size).
 *
 * @param {HTMLElement} container
 * @param {object} [options] background, edges, wireframe, resolve, cache, persistentCache, limits and wasmUrl as for FcstdScene; labels: translated texts (see DEFAULT_LABELS)
 * @param {boolean} [options.showTree] show the object tree at start (default: when the container is wider than 700px)
 * @return {{scene: FcstdScene, load: (buffer: ArrayBuffer, options?: {path?: string}) => Promise<void>, refreshTheme: () => void, dispose: () => void}}
 */
export function mountViewer(container, options = {}) {
	addCss()
	const L = { ...DEFAULT_LABELS, ...options.labels }
	const root = el('div', { className: 'fcstd-ui' })
	container.append(root)
	const canvas = el('canvas')
	const viewSelect = el('select', { ariaLabel: L.view },
		el('option', { value: '', textContent: L.view, selected: true, disabled: true }),
		...Object.keys(VIEWS).map((v) => el('option', { value: v, textContent: L[v] })))
	const fitBtn = el('button', { type: 'button', textContent: L.fit })
	const edges = el('input', { type: 'checkbox', checked: options.edges !== false })
	const wire = el('input', { type: 'checkbox', checked: !!options.wireframe })
	const treeBtn = el('button', { type: 'button', textContent: L.objects })
	const toolbar = el('div', { className: 'fcstd-toolbar fcstd-panel' }, viewSelect, fitBtn,
		el('label', {}, edges, L.edges), el('label', {}, wire, L.wireframe), treeBtn)
	const treeEl = el('aside', { className: 'fcstd-tree fcstd-panel', hidden: true })
	const note = el('div', { className: 'fcstd-note fcstd-panel', hidden: true })
	root.append(canvas, toolbar, treeEl, note)
	// The scene sizes itself to the canvas's parent
	// The variable may be defined as var(--something-else): let the browser resolve it through a real property.
	const probe = el('div', { hidden: true })
	probe.style.backgroundColor = 'var(--_bg)'
	root.append(probe)
	const bg = () => getComputedStyle(probe).backgroundColor || '#ffffff'
	let scene
	try {
		const { wasmUrl, resolve, cache, persistentCache, limits } = options
		scene = new FcstdScene(canvas, { wasmUrl, resolve, cache, persistentCache, limits, background: bg(), edges: edges.checked, wireframe: wire.checked })
	} catch (e) {
		// No WebGL (graphics acceleration switched off, blocklisted GPU, remote desktop): say so instead of showing an empty view
		console.error('fcstd-js: no WebGL', e)
		toolbar.remove()
		note.hidden = false
		note.textContent = L.noWebgl
		note.classList.add('error')
		note.style.whiteSpace = 'normal'
		return {
			scene: null,
			load: () => Promise.reject(new Error(L.noWebgl)),
			refreshTheme() {},
			dispose: () => root.remove(),
		}
	}

	let treeShown = options.showTree ?? root.clientWidth > 700
	let rows = new Map()
	let docRow = null
	let roots = []
	let problem = ''
	const showNote = (text, error) => {
		note.hidden = !text
		note.textContent = text || ''
		note.classList.toggle('error', !!error)
	}
	// a box has four states: shown, see-through, hidden, and mixed where the objects in it differ
	const combined = (values) => values.every((v) => v === true) || (values.every((v) => v === false) ? false : 'mixed')
	const lookOf = (names) => {
		const shown = combined(names.map((n) => scene.state(n)))
		if (shown !== true) return shown === false ? 'off' : 'mixed'
		const see = combined(names.map((n) => scene.transparency(n)).filter((v) => v !== null))
		// nothing that could be see-through: no surfaces at all
		if (names.every((n) => scene.transparency(n) === null)) return 'on'
		return see === false ? 'on' : see === true ? 'see' : 'mixed'
	}
	const paint = ({ cb, row }, look) => {
		cb.checked = look === 'on' || look === 'see'
		cb.indeterminate = look === 'mixed'
		cb.classList.toggle('fcstd-see', look === 'see')
		cb.title = look === 'see' ? L.transparent : ''
		row.classList.toggle('off', look === 'off')
	}
	const refreshChecks = () => {
		for (const [name, entry] of rows) paint(entry, lookOf([name]))
		if (docRow) paint(docRow, lookOf(roots))
	}
	// a click goes from solid to see-through to hidden; from anything else back to solid
	const nextLook = async (names) => {
		const look = lookOf(names)
		if (look === 'on' && names.some((n) => scene.transparency(n) !== null)) {
			// also brings it into view where a part around it is hidden
			for (const n of names) await scene.setVisible(n, true)
			for (const n of names) scene.setTransparent(n, true)
		} else if (look === 'see' || look === 'on') {
			for (const n of names) await scene.setVisible(n, false)
		} else {
			for (const n of names) scene.setTransparent(n, false)
			for (const n of names) await scene.setVisible(n, true)
		}
		refreshChecks()
	}
	const updateTree = () => {
		treeEl.hidden = !(treeShown && rows.size)
		treeBtn.classList.toggle('active', treeShown)
		scene.setInsetRight(treeEl.hidden ? 0 : treeEl.offsetWidth + 16)
	}
	const drawTree = (nodes) => {
		rows = new Map()
		treeEl.replaceChildren()
		const draw = (list, parent) => {
			const ul = el('ul')
			parent.append(ul)
			for (const { obj, children } of list) {
				const cb = el('input', { type: 'checkbox' })
				const sw = el('span', { className: 'fcstd-sw' })
				// a link has no colour of its own: show that of what it draws
				const first = obj.instances?.[0]
				const color = obj.color || first?.material?.color || first?.doc.byName.get(first.name).color
				if (obj.hasShape) sw.style.background = color ? `rgb(${color.r},${color.g},${color.b})` : '#c8ccd2'
				const label = el('span', { className: 'fcstd-label', textContent: obj.label, title: `${obj.label} (${obj.type})` })
				const fold = children.length ? el('button', { type: 'button', className: 'fcstd-fold' }) : el('span', { className: 'fcstd-fold' })
				// sketches, pages and the like have nothing to switch on
				if (!obj.hasShape && !obj.group.length) cb.style.visibility = 'hidden'
				const row = el('div', { className: 'fcstd-row' }, fold, cb, sw, label)
				const li = el('li', {}, row)
				ul.append(li)
				rows.set(obj.name, { cb, row })
				cb.addEventListener('change', () => nextLook([obj.name]))
				label.addEventListener('click', () => scene.select(obj.name))
				if (children.length) {
					draw(children, li)
					const sub = li.lastElementChild
					// folded at the start; the roots show their children's names only after opening
					sub.hidden = true
					fold.classList.add('closed')
					fold.addEventListener('click', () => {
						sub.hidden = !sub.hidden
						fold.classList.toggle('closed', sub.hidden)
					})
				}
			}
		}
		// like FreeCAD, the document is the root of the tree
		const cb = el('input', { type: 'checkbox' })
		const fold = el('button', { type: 'button', className: 'fcstd-fold' })
		const name = scene.model?.label || L.document
		const row = el('div', { className: 'fcstd-row fcstd-document' }, fold, cb, el('span', { className: 'fcstd-label', textContent: name, title: name }))
		const li = el('li', {}, row)
		treeEl.append(el('ul', {}, li))
		draw(nodes, li)
		const sub = li.lastElementChild
		fold.addEventListener('click', () => {
			sub.hidden = !sub.hidden
			fold.classList.toggle('closed', sub.hidden)
		})
		cb.addEventListener('change', () => nextLook(roots))
		docRow = { cb, row }
		roots = nodes.map((n) => n.obj.name)
		refreshChecks()
		updateTree()
	}

	scene.addEventListener('tree', (e) => {
		problem = ''
		drawTree(e.detail)
	})
	scene.addEventListener('visibility', refreshChecks)
	scene.addEventListener('progress', (e) => {
		const { done, total, label } = e.detail
		// a conversion problem stays visible after the progress note ends
		if (label) showNote(fmt(L.preparing, { label, done: done + 1, total }))
		else {
			showNote(problem, !!problem)
			// what the file has see-through is known once it is converted
			refreshChecks()
		}
	})
	scene.addEventListener('problem', (e) => {
		problem = fmt(L.convertFailed, e.detail)
		showNote(problem, true)
	})
	scene.addEventListener('missing', (e) => {
		problem = fmt(L.missing, { files: e.detail.files.join(', ') })
		showNote(problem, true)
	})
	scene.addEventListener('select', (e) => {
		for (const { row } of rows.values()) row.classList.remove('sel')
		const r = rows.get(e.detail)
		r?.row.classList.add('sel')
		// open the branches above a selected object
		for (let ul = r?.row.parentElement.parentElement; ul && ul !== treeEl; ul = ul.parentElement.parentElement) {
			if (ul.tagName !== 'UL') break
			if (ul.hidden) {
				ul.hidden = false
				ul.parentElement.querySelector(':scope > .fcstd-row .fcstd-fold')?.classList.remove('closed')
			}
		}
		r?.row.scrollIntoView({ block: 'nearest' })
	})

	viewSelect.addEventListener('change', () => {
		scene.fit(viewSelect.value)
		viewSelect.value = ''
	})
	fitBtn.addEventListener('click', () => scene.fit())
	edges.addEventListener('change', () => scene.setEdges(edges.checked))
	wire.addEventListener('change', () => scene.setWireframe(wire.checked))
	treeBtn.addEventListener('click', () => {
		treeShown = !treeShown
		updateTree()
	})
	updateTree()

	let loads = 0
	return {
		scene,
		async load(buffer, loadOptions) {
			const nr = ++loads
			try {
				await scene.load(buffer, loadOptions)
				refreshChecks()
			} catch (e) {
				console.error('fcstd-js', e)
				// not over a file that was opened after this one
				if (nr === loads) showNote(fmt(L.failed, { message: e.message }), true)
				throw e
			}
		},
		refreshTheme() {
			scene.setBackground(bg())
		},
		dispose() {
			scene.dispose()
			root.remove()
		},
	}
}
