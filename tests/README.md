# Tests

| Command | What runs | Needs | In CI |
| --- | --- | --- | --- |
| `npm run lint` | ESLint with the Nextcloud rules | | yes |
| `npm test` | the `*.test.js` files here, in jsdom, with the real OpenCASCADE module | | yes |
| `npm run test:browser` | builds the widget and opens the demo files in headless Chrome | Chrome (set `CHROME` if not found) | yes |
| `npm run test:library` | opens a sample of FreeCAD-library | a network for the first run | yes, as its own job |

## `npm test`

There is no WebGL and there are no workers in jsdom: the tests that need a scene replace the renderer and the worker pool
with the stand-ins in [helpers/scene.js](helpers/scene.js), which also stubs picture decoding and canvas text. How
things look is therefore only checked by the browser test and by eye.

| File | Covers |
| --- | --- |
| `parse.test.js` | reading the XML: objects, visibility, colours, the object tree |
| `links.test.js` | where containers, links, arrays and linked files put things |
| `brep.test.js` | wires and edges read from BREP files, against points computed by OpenCASCADE |
| `tessellate.test.js` | converting the shapes of the small test file |
| `scene.test.js` | loading and showing, without WebGL |
| `solid.test.js` | STEP and STL files |
| `threemf.test.js` | 3MF files |
| `seethrough.test.js` | the box of an object: shown, see-through, hidden |
| `annotate.test.js` | image planes, texts, dimensions; the limit on the unpacked size |
| `demo.test.js` | the files in [demo/](../demo/README.md), with placements compared with FreeCAD's |
| `security.test.js` | files made to harm |
| `cache.test.js` | the caches of converted shapes |
| `occt.test.js` | the worker pool, with stand-in workers |
| `ui.test.js`, `tree.test.js`, `interaction.test.js` | the widget, its tree, the mouse, loading a second file |
| `orbit.test.js` | rotating around the cursor |

## `npm run test:browser`

[ui/smoke.js](ui/smoke.js) builds [ui/main.js](ui/main.js), serves it with the demo files and drives Chrome. Each file
is opened twice: something must be drawn, without errors, and the second time all shapes must come from IndexedDB. Set
`SCREENSHOTS=<folder>` to get pictures of what it saw. `npm run screenshots` uses the same page to make the pictures of
`demo/`.

## `npm run test:library`

[library/check.js](library/check.js) opens the 120 files of [FreeCAD-library](https://github.com/FreeCAD/FreeCAD-library)
listed in [library/files.txt](library/files.txt), at a fixed revision. Each must open, and every shape must convert.

The files are downloaded once into `.cache/` (about 80 MB) and are not part of this repository: each is copyrighted by
its author, under CC BY 3.0. The sample is random, weighted towards the smaller categories: 40 of "Mechanical Parts",
5 of each other one (or all it has), and the rest from anywhere.

### Picked models

Ten of the files ([library/picks.json](library/picks.json)) use something that is easy to break:

| Model | Guards |
| --- | --- |
| RAMPS 1.4 board | a file of FreeCAD 0.14, a colour per face |
| Double glazed window | a file of 0.16, see-through glass |
| Parametric cabinet, AA battery | face colours |
| Circular duct reduction | groups, transparency |
| Arrow rest | a mesh |
| HC-SR04 sensor | mirrored parts |
| FCBL chair | a file of FreeCAD 1.1 |
| Logitech C920 webcam | an assembly with tilted joints |
| Robot tibia | an empty body: nothing to show |

For each, `LOOKS` in `check.js` holds the number of drawn objects, the number of colours and whether something is
see-through. These are what the library showed when they were added: a difference means something changed, to be looked
at, not necessarily an error.

Their extent is compared with [library/expected.json](library/expected.json), which FreeCAD itself wrote: the box around
everything it draws (origin planes, axes and joint markers left out). After picking other files, run the test once to
download them, then from the repository root (with the AppImage of FreeCAD):

```sh
HOME=$(mktemp -d) FREECAD_QT_QPA_PLATFORM=offscreen freecad tools/make-library-expected.py
```

Some files hang FreeCAD when it has no window (the mannequins do): pick another one then. The files come from others, so
use a fresh profile, as above.

## Files the tests use

- `fixtures/demo.FCStd`: a small invented file, written by `tools/make-demo-fcstd.py`.
- `fixtures/wires.json`: BREP texts with points to find, written by `tools/make-wire-fixtures.py`.
- `demo/`: real models and files written by FreeCAD with `tools/make-freecad-demos.py`, which also writes
  `demo/expected.json`.
