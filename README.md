# fcstd-js

Read and render FreeCAD `.FCStd`, STEP, STL and 3MF files in the browser. No FreeCAD needed, no server needed!

This is the library. Apps built on it:
- [CAD Viewer 3D (web)](https://github.com/caco3/CADViewer3D-web): standalone web viewer (static files)
- [CAD Viewer 3D](https://github.com/caco3/CADViewer3D): viewer integrated in Nextcloud Files

<img src="demo/screenshots/Kids%20Play%20Room.png" width="49%" alt="A play room with furniture and a slide, rendered by fcstd-js"> <img src="demo/screenshots/Brick%20Steam%20Engine.png" width="49%" alt="A brick-built steam engine with transparent parts, rendered by fcstd-js">

Both pictures are rendered by this library. [demo/](demo/README.md) has these and more FreeCAD files to try, from real
models to small ones for single features (links, arrays, assemblies, meshes, image planes, texts and dimensions), each
pictured next to FreeCAD's own view of it.

## Use

```js
import { FcstdScene } from 'fcstd-js'
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url' // how you get the URL depends on your bundler

const scene = new FcstdScene(canvas, { wasmUrl, background: '#1b1e26' })
scene.addEventListener('progress', (e) => console.log(e.detail))   // {done, total, label}
scene.addEventListener('tree', (e) => drawTree(e.detail))          // [{obj, children}]
scene.addEventListener('select', (e) => console.log(e.detail))     // object name or null
scene.addEventListener('problem', (e) => console.log(e.detail))    // {name, label, message}: a shape could not be converted
scene.addEventListener('missing', (e) => console.log(e.detail))    // {files}: linked documents that could not be read
await scene.load(await (await fetch(url)).arrayBuffer())

scene.state(name)               // true | false | 'mixed'
await scene.setVisible(name, true)
scene.fit('front')              // iso front back top bottom left right; no argument: keep direction
scene.setEdges(false); scene.setWireframe(true)
scene.setTransparent(name, true) // see-through, only in the view; scene.transparency(name): true | false | 'mixed' | null
scene.dispose()
```

Options of `FcstdScene` and `mountViewer` beyond the obvious:

- `resolve(path)`: returns the content of a document that the file links to (`App::Link` into another file), or `null`.
  Pass where the main file is with `load(buffer, { path })`; linked paths are relative to it. **The path comes from the
  file and is not to be trusted**: check that it stays where the user is allowed to read.
- `persistentCache: true`: keeps converted shapes, and converted STEP and STL files, in IndexedDB (at most 512 MB), so a file opens much faster the next time. The geometry
  stays in the browser until site data is cleared, so it is off by default (in memory only).
- `cache`: your own `{ get(key), set(key, value) }` instead.
- `limits: { instances, files, bytes }`: how many shapes are drawn, counting every copy of a link or array (default
  50000), how many linked documents are asked for (default 100), and how large the files may be together when unpacked
  (default 1 GiB; a larger file is refused). Objects beyond the first two are reported as a `problem`.

`parseFcstd(buffer)` and `buildTree(model)` work without rendering (they need a `DOMParser`; pass `{ DOMParser }` outside a browser).

## STEP, STL and 3MF

`load()` also takes STEP (`.step`, `.stp`), STL and 3MF files. The kind is told by the content; give `load(buffer, { path })`
so that the name can decide where it does not.

- STEP: the assembly structure, names and colours of the file. It is converted in one piece, so a large file takes a
  while before anything shows; a conversion is given up after ten minutes.
- STL (binary or text): one mesh without colour or units.
- 3MF: the objects of the build list in their places, with names, units, base materials and colour groups. Of Bambu Studio and
  OrcaSlicer files also the filament colour of each part. Textures, other extensions and painted triangles are not read.
- STL and 3MF meshes have lines where the surface folds by more than 30 degrees, up to a million triangles per file.

## What it shows

The saved result of every object (the model is not recomputed), with FreeCAD's colour, transparency and visibility, nested
like the FreeCAD tree under the document's name. Left-drag rotates around the point under the cursor (option
`rotateAroundCursor`, default on), the wheel zooms towards the cursor. In the widget's tree a click on an
object's box goes from solid to see-through to hidden (`scene.setTransparent(name, on)`). PartDesign bodies show their tip only. Files saved
without GUI (no `GuiDocument.xml`) show objects that no other object uses as input.

- Parts (`App::Part`) and assemblies place and hide their content.
- Sketches, wires and other edges without faces are drawn as lines.
- Meshes (`Mesh::Feature`), flat shaded; with edges in FreeCAD's "Flat Lines" display mode.
- Links (`App::Link`, link groups, Draft link arrays) are drawn as instances of their target, with scale, hidden elements,
  material overrides, colours of single faces and links into other documents (option `resolve`).
- Assemblies of the Assembly workbench, as they were saved (joints are not solved).
- Image planes, texts and annotations, and Draft dimensions (length, radius, diameter, angle). Texts are drawn with the
  browser's font, so they are not quite as wide as in FreeCAD. TechDraw pages are not shown.
- Per-face colours are read from FreeCAD 1.0 material lists (`ShapeAppearance`) and older `DiffuseColor` lists.

## Development

This library is developed with AI assistance (Claude), reviewed and tested by the author.

```sh
npm ci
npm run lint
npm test                 # parser, scene and widget with the real OpenCASCADE module; the files in demo/
npm run test:browser     # builds the widget and opens the demo files in headless Chrome (set CHROME if not found)
npm run test:library     # a sample of FreeCAD-library, about 80 MB downloaded into .cache/ on the first run
```

[tests/](tests/README.md) says what each test covers.

## Tested against FreeCAD-library

`npm run test:library` opens a fixed random sample of 120 of the 2891 `.FCStd` files of
[FreeCAD-library](https://github.com/FreeCAD/FreeCAD-library) (revision `abe9eaf`,
[list](tests/library/files.txt)): every file must open and every shape must convert. It runs in CI on every push.

On 2026-12-25, with `v0.2.0`, 116 of the files showed all their objects; the other 4 hold only an empty body, so there is
nothing to show. Ten of the files, picked for things that are easy to break (old file versions, face colours, glass, a
mesh, mirrored parts, an assembly, an empty body), are also compared with the size FreeCAD gives. The test does not
check that each picture looks as it does in FreeCAD. Details are in [tests/](tests/README.md).

## To do

- [ ] Faster first load of large files. Measured: reading the file takes 0.1 to 1.5 s, the rest is OpenCASCADE
      converting the shapes (75 to 90 % of the work). Converting the biggest shapes first gave no clear gain. Coarser
      tessellation would be faster, at the cost of round shapes looking round.

Done:

- [x] Links: `App::Link`, `App::LinkGroup` and Draft link arrays, with per-element visibility and material overrides,
      `ScaleVector` and links to other documents. Placement is checked against FreeCAD 27.1 (see [demo/](demo/README.md)).
- [x] Colours of single faces on links (`ColoredElements`).
- [x] Speed of loading: parallel conversion, edges computed in the workers, converted shapes cached, unused files of the
      zip not read.
- [x] Speed of rotating and zooming: one draw call per object and material, lower resolution and no tiny objects while a
      heavy model moves.
- [x] Sketches, wires and other non-solid shapes.
- [x] Meshes (`Mesh::Feature`).
- [x] Image planes, texts and dimensions.
- [x] A limit on the unpacked size of a file.
- [x] An assembly made with the Assembly workbench opens with its parts where FreeCAD has them.
- [x] The document name as the tree root, like FreeCAD.
- [x] Limits for hostile files: link and array counts, nesting depth, linked documents, conversion time.
- [x] Both viewers pass a `resolve` function, so linked documents show.
- [x] CI uses GitHub actions that run on Node.js 24.

## Licence

AGPL-3.0-or-later, except the third party models in [demo/](demo/README.md#models-from-freecad-library) and the pictures of
them, which keep their authors' licences. Bundles/depends on three.js (MIT), JSZip (MIT or GPL-3.0), occt-import-js (LGPL-2.1, built from OpenCASCADE, LGPL-2.1 with exception).
