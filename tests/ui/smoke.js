// SPDX-License-Identifier: AGPL-3.0-or-later
// Browser test: builds a page with the widget, opens every file of demo/ twice in headless Chrome (real worker,
// WebGL, IndexedDB) and checks that something is drawn. Screenshots go to the directory named in SCREENSHOTS.
// With --pictures it writes the pictures of the models shown in demo/README.md to demo/screenshots instead.
// Needs Chrome or Chromium; set CHROME to its path if it is not found.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '../..')
const work = mkdtempSync(join(tmpdir(), 'fcstd-ui-'))
const chrome = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p))
if (!chrome) throw new Error('No Chrome found: set the CHROME environment variable')

await build({ root: import.meta.dirname, logLevel: 'error', worker: { format: 'es' }, build: { outDir: join(work, 'site'), emptyOutDir: true, chunkSizeWarningLimit: 2000 } })

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' }
const server = createServer((req, res) => {
	const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
	const demo = path.startsWith('/demo/')
	const base = demo ? join(root, 'demo') : join(work, 'site')
	const file = join(base, demo ? path.slice(6) : path === '/' ? 'index.html' : path)
	if (!file.startsWith(base) || !existsSync(file)) return res.writeHead(404).end()
	res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' }).end(readFileSync(file))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))

const browser = spawn(chrome, ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-first-run',
	'--window-size=1200,800', '--remote-debugging-port=0', `--user-data-dir=${join(work, 'profile')}`,
	...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })

// Where FreeCAD looked from in the pictures of demo/ (direction to the camera, measured on the slopes of their edges)
const VIEWS = {
	'Kids Play Room': [0.61, -0.69, 0.39],
	'Brick Steam Engine': [-0.83, -0.42, 0.37],
	Safe: [0.68, -0.61, 0.4],
	// a print file: it lies face down on the bed, the coloured side is underneath
	'Taube 3MF': [0.45, -0.67, -0.59],
}

let failed = false
try {
	const port = await new Promise((r, reject) => {
		const timer = setTimeout(() => reject(new Error('Chrome did not start')), 30000)
		let log = ''
		browser.stderr.on('data', (d) => {
			log += d
			const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(log)
			if (m) {
				clearTimeout(timer)
				r(m[1])
			}
		})
	})
	const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
	const socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
	await new Promise((r) => socket.addEventListener('open', r))
	let id = 0
	const pending = new Map()
	const errors = []
	socket.addEventListener('message', (e) => {
		const msg = JSON.parse(e.data)
		if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text)
		if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
			const text = msg.params.args.map((a) => a.value ?? a.description).join(' ')
			if (text.includes('fcstd-js')) errors.push(text)
		}
		pending.get(msg.id)?.(msg)
		pending.delete(msg.id)
	})
	const send = (method, params = {}) => new Promise((r) => {
		pending.set(++id, r)
		socket.send(JSON.stringify({ id, method, params }))
	})
	const evaluate = async (expression) => {
		const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
		if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
		return result.result.value
	}
	await send('Runtime.enable')
	await send('Page.enable')
	await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` })
	for (let i = 0; await evaluate('typeof window.open_') !== 'function'; i++) {
		if (i > 100) throw new Error('the test page did not load: ' + errors.join('\n'))
		await new Promise((r) => setTimeout(r, 100))
	}

	const files = readdirSync(join(root, 'demo')).filter((f) => /\.(FCStd|step|stl|3mf)$/.test(f))
	const all = [...files, 'Linked Assembly/Wagon.FCStd', 'Workbench Assembly/Box Assembly.FCStd']
	const pictures = process.argv.includes('--pictures')
	// for tools/make-freecad-screenshots.py, so that FreeCAD looks from the same place
	const cameras = []
	for (const name of pictures ? all : []) {
		// the other formats of a model have its name: their pictures say which they are
		const title = basename(name).replace(/\.FCStd$/, '').replace(/\.(\w+)$/, (all, type) => ' ' + type.toUpperCase())
		// the same size as FreeCAD's picture, where there is one
		const reference = join(root, 'demo', title + '.png')
		const png = existsSync(reference) && readFileSync(reference)
		const [width, height] = png ? [png.readUInt32BE(16), png.readUInt32BE(20)] : [900, 600]
		await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
		await evaluate(`window.open_(${JSON.stringify(name)})`)
		const camera = await evaluate(`window.picture_(${JSON.stringify(VIEWS[title] || 'iso')})`)
		// FreeCAD's picture script opens documents: it takes none of the other formats
		if (name.endsWith('.FCStd')) cameras.push({ file: name, picture: title + '.png', width, height, ...camera })
		const shot = await send('Page.captureScreenshot')
		mkdirSync(join(root, 'demo/screenshots'), { recursive: true })
		writeFileSync(join(root, 'demo/screenshots', title + '.png'), Buffer.from(shot.result.data, 'base64'))
		console.log('pictured', name)
	}
	if (pictures) writeFileSync(join(root, 'demo/screenshots/cameras.json'), JSON.stringify(cameras, null, '\t') + '\n')
	for (const name of pictures ? [] : all) {
		const first = await evaluate(`window.open_(${JSON.stringify(name)})`)
		const again = await evaluate(`window.open_(${JSON.stringify(name)})`)
		console.log(`${name}: ${first.seconds.toFixed(1)} s, again ${again.seconds.toFixed(1)} s, ${first.calls} draw calls, ${first.triangles} triangles, ${first.rows} tree rows`)
		// the second time everything has to come from IndexedDB
		if (!first.triangles || !first.rows || first.problems.length || again.problems.length || again.conversions) {
			console.log('FAILED', first.problems, `converted again: ${again.conversions}`)
			failed = true
		}
		if (process.env.SCREENSHOTS) {
			mkdirSync(process.env.SCREENSHOTS, { recursive: true })
			const shot = await send('Page.captureScreenshot')
			writeFileSync(join(process.env.SCREENSHOTS, basename(name).replace(/\.FCStd$/, '') + '.png'), Buffer.from(shot.result.data, 'base64'))
		}
	}
	if (!pictures && !await evaluate('window.cached_()')) {
		console.log('FAILED: nothing was kept in IndexedDB')
		failed = true
	}
	if (errors.length) {
		console.log(errors.join('\n'))
		failed = true
	}
	socket.close()
} finally {
	const gone = new Promise((r) => browser.once('exit', r))
	browser.kill()
	await gone
	server.close()
	try {
		rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
	} catch {
		console.warn('could not remove', work) // Chrome's helpers may still be writing
	}
}
console.log(failed ? 'browser test failed' : 'browser test passed')
process.exitCode = failed ? 1 : 0
