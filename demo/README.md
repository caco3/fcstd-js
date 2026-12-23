# Demo files

FreeCAD models to try the viewer with. The automated tests open all of them: `tests/demo.test.js` (every shape that is
visible at the start must convert) and `tests/ui/smoke.js` (the same in headless Chrome, with the widget).

## Real models

The `.png` next to a model is how FreeCAD itself shows it, to compare the viewer with.

| File | Saved with | Size | Content | Good for checking |
| --- | --- | --- | --- | --- |
| `Kids Play Room.FCStd` | FreeCAD 27.1 (development) | 5.0 MB | A room with furniture, a loft bed and a play tower with a slide. 30 parts, 22 bodies, 109 sketches, a TechDraw page | Placed and nested `App::Part`s, hidden parts, transparency, a mixed object tree |
| `Lego Steam Engine.FCStd` | FreeCAD 27.1 (development) | 11.4 MB | A brick-built locomotive with its electronics. 45 parts, 24 bodies, 152 sketches, imported electronic components | Speed (the heaviest file), nested parts, transparency, loose edges in imported shapes |
| `Safe.FCStd` | FreeCAD 27.1 (development) | 1.5 MB | A safe with two combination dials and a drawer | Sketches (switch one on), Draft text, extrusions, fusions and cuts |

## Feature files

Written by FreeCAD with [tools/make-freecad-demos.py](../tools/make-freecad-demos.py) (run it again after changing it).
`expected.json` holds the bounding box FreeCAD computes for each top level object; the tests compare the viewer with it.

| File | Content |
| --- | --- |
| `Links.FCStd` | `App::Link`: plain, turned, scaled, mirrored, recoloured, with and without `LinkTransform`; an array with a hidden and a coloured element; an array of element objects; links to a part and to a hidden part; a link group |
| `Draft Arrays.FCStd` | A rectangular and a circular Draft link array |
| `Linked Assembly/Wagon.FCStd` | Links into `parts/Wheel Set.FCStd`, which links on into `library/Axle.FCStd` |
| `Meshes.FCStd` | Meshes: shaded and with edges, turned, in a placed part, linked |
| `Link Face Colours.FCStd` | Single faces coloured on a link, on one element of an array and on an object inside a linked part |

`Kids Play Room` has a mesh too: the children's table with its blue chairs.

## Try them

`npm run test:browser` opens each file and, with `SCREENSHOTS=some/folder`, saves a picture of it. To look around yourself,
open a file in [fcstd-viewer-web](https://github.com/caco3/fcstd-viewer-web) (for the linked assembly it needs to pass a
`resolve` function first).
