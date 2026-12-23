# fcstd-js

Read and render FreeCAD `.FCStd` files in the browser. No FreeCAD, no server: the file is a zip, the shapes in it are OpenCASCADE BREP,
and a WebAssembly build of OpenCASCADE ([occt-import-js](https://github.com/kovacsv/occt-import-js)) turns them into triangles for three.js.

This is the library. Apps built on it:
- `fcstd-viewer-web`: standalone web viewer (static files)
- `FreeCADViewerNC`: viewer integrated in Nextcloud Files

## Use

```js
import { FcstdScene } from 'fcstd-js'
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url' // how you get the URL depends on your bundler

const scene = new FcstdScene(canvas, { wasmUrl, background: '#1b1e26' })
scene.addEventListener('progress', (e) => console.log(e.detail))   // {done, total, label}
scene.addEventListener('tree', (e) => drawTree(e.detail))          // [{obj, children}]
scene.addEventListener('select', (e) => console.log(e.detail))     // object name or null
await scene.load(await (await fetch(url)).arrayBuffer())

scene.state(name)               // true | false | 'mixed'
await scene.setVisible(name, true)
scene.fit('front')              // iso front back top bottom left right; no argument: keep direction
scene.setEdges(false); scene.setWireframe(true)
scene.dispose()
```

`parseFcstd(buffer)` and `buildTree(model)` work without rendering (they need a `DOMParser`; pass `{ DOMParser }` outside a browser).

## What it shows

The saved result of every object (the model is not recomputed), with FreeCAD's colour, transparency and visibility, nested like the FreeCAD tree. Left-drag rotates around the point under the cursor (option `rotateAroundCursor`, default on), the wheel zooms towards the cursor.
PartDesign bodies show their tip only. Files saved without GUI (no `GuiDocument.xml`) show objects that no other object uses as input.

Links (`App::Link`, link groups, Draft link arrays) are drawn as instances of their target. Per-face colours are read from FreeCAD 1.0 material lists (`ShapeAppearance`) and older `DiffuseColor` lists. Not yet: sketches and other wires (see the to do list below).

## To do

- [x] Links: `App::Link`, `App::LinkGroup` and Draft link arrays are drawn by instancing the target's meshes with each placement (tested on arrays; plain `App::Link` and link groups only on a synthetic file so far, please try real ones).
- [ ] Link details: per-element visibility and colour overrides, `ScaleVector`, links to other documents.
- [ ] Performance of loading: shapes are converted in parallel by a worker pool (done, Raumgestaltung 11.5 s sequential, 9 s with software GL); next cache tessellations, skip the parse of unused files, compute edges off the main thread.
- [ ] Performance of rotating and zooming: heavy models are drawn at lower resolution while moving (done); next fewer draw calls (merge static meshes and edges), lower pixel ratio while dragging, frustum and size culling for small parts.
- [ ] Sketches, wires and other non-solid shapes.
- [ ] Show the document name as the tree root, like FreeCAD.
- [ ] Assemblies with links to external documents.
- [ ] First release: CHANGELOG section and tag, then pin `FCSTD_JS_REF` in the other two repos to it.

## Licence

AGPL-3.0-or-later. Bundles/depends on three.js (MIT), JSZip (MIT or GPL-3.0), occt-import-js (LGPL-2.1, built from OpenCASCADE, LGPL-2.1 with exception).
