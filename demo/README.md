# Demo files

Models to try the viewer with. The automated tests open all of them: `tests/demo.test.js` (every shape that is
visible at the start must convert) and `tests/ui/smoke.js` (the same in headless Chrome, with the widget).

Each FreeCAD file is pictured twice from the same camera: by FreeCAD (left) and by fcstd-js (right).

## Real models

Saved with FreeCAD 27.1 (development).

| File | Content |
| --- | --- |
| `Kids Play Room.FCStd`<br>5.0 MB | A room with furniture, a loft bed and a play tower with a slide. 30 parts, 22 bodies, 109 sketches, a TechDraw page.<br>Good for checking: placed and nested `App::Part`s, hidden parts, transparency, a mixed object tree.<br><br><img src="Kids%20Play%20Room.png" width="360" alt="Kids Play Room in FreeCAD"> <img src="screenshots/Kids%20Play%20Room.png" width="360" alt="Kids Play Room in fcstd-js"> |
| `Brick Steam Engine.FCStd`<br>11.4 MB | A brick-built locomotive with its electronics. 45 parts, 24 bodies, 152 sketches, imported electronic components.<br>Good for checking: speed (the heaviest file), nested parts, transparency, hidden bodies, loose edges in imported shapes.<br><br><img src="Brick%20Steam%20Engine.png" width="360" alt="Brick Steam Engine in FreeCAD"> <img src="screenshots/Brick%20Steam%20Engine.png" width="360" alt="Brick Steam Engine in fcstd-js"> |
| `Safe.FCStd`<br>1.5 MB | A safe with two combination dials and a drawer.<br>Good for checking: sketches (switch one on), Draft text, extrusions, fusions and cuts.<br><br><img src="Safe.png" width="360" alt="Safe in FreeCAD"> <img src="screenshots/Safe.png" width="360" alt="Safe in fcstd-js"> |

## One model, four formats

A dove with an olive branch on a shield, to print in several colours.

| File | Content |
| --- | --- |
| `Taube.FCStd`<br>0.4 MB | Sketches and extrusions, with their colours.<br><br><img src="Taube.png" width="360" alt="Taube in FreeCAD"> <img src="screenshots/Taube.png" width="360" alt="Taube FCStd in fcstd-js"> |
| `Taube.3mf`<br>2.0 MB | A Bambu Studio project: parts in other files of the package, filament colours per part. It lies face down, as it is printed, so the picture is taken from below.<br>Good for checking: the production extension and the slicer's colours.<br><br><img src="screenshots/Taube%203MF.png" width="360" alt="Taube 3MF in fcstd-js"> |
| `Taube.step`<br>4.8 MB | Exported from FreeCAD, without colours.<br><br><img src="screenshots/Taube%20STEP.png" width="360" alt="Taube STEP in fcstd-js"> |
| `Taube.stl`<br>13.2 MB | The mesh only: no colours, no edges.<br><br><img src="screenshots/Taube%20STL.png" width="360" alt="Taube STL in fcstd-js"> |

The last three have one picture, by fcstd-js.

## Models from FreeCAD-library

Third party models from [FreeCAD-library](https://github.com/FreeCAD/FreeCAD-library).

| File | Content |
| --- | --- |
| `EmergencyButton_LAY37.FCStd`<br>9.7 MB | An emergency stop button (LAY37), saved by FreeCAD 0.16: an old file format.<br><br>© AngelLM, [source](https://github.com/FreeCAD/FreeCAD-library/blob/abe9eaf5243196137c68b25dda740b30dae6a423/Electrical%20Parts/Electrical%20Switches/EmergencyButton_LAY37.fcstd). [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).<br><br><img src="EmergencyButton_LAY37.png" width="360" alt="Emergency button in FreeCAD"> <img src="screenshots/EmergencyButton_LAY37.png" width="360" alt="Emergency button in fcstd-js"> |
| `R4 Robot Control Board.FCStd`<br>2.7 MB | A robotics control board, generated from a KiCad PCB: many small parts.<br><br>© Charles Fox, [source](https://github.com/FreeCAD/FreeCAD-library/blob/abe9eaf5243196137c68b25dda740b30dae6a423/Robots/R4%20Robot%20Control%20Board/R4%20Robot%20Control%20Board.FCStd). [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). From: Waltham, Perrett, Soni and Fox (2025), "R4: rapid reproducible robotics research open hardware control system", Journal of Open Hardware 9, [doi:10.5206/joh.v9i1.22878](https://doi.org/10.5206/joh.v9i1.22878).<br><br><img src="R4%20Robot%20Control%20Board.png" width="360" alt="R4 robot control board in FreeCAD"> <img src="screenshots/R4%20Robot%20Control%20Board.png" width="360" alt="R4 robot control board in fcstd-js"> |

## Feature files

Written by FreeCAD with [tools/make-freecad-demos.py](../tools/make-freecad-demos.py) (run it again after changing it).
`expected.json` holds the bounding box FreeCAD computes for each top level object; the tests compare the viewer with it.

| File | Content |
| --- | --- |
| `Links.FCStd` | `App::Link`: plain, turned, scaled, mirrored, recoloured, with and without `LinkTransform`; an array with a hidden and a coloured element; an array of element objects; links to a part and to a hidden part; a link group<br><br><img src="Links.png" width="360" alt="Links in FreeCAD"> <img src="screenshots/Links.png" width="360" alt="Links in fcstd-js"> |
| `Draft Arrays.FCStd` | A rectangular and a circular Draft link array<br><br><img src="Draft%20Arrays.png" width="360" alt="Draft Arrays in FreeCAD"> <img src="screenshots/Draft%20Arrays.png" width="360" alt="Draft Arrays in fcstd-js"> |
| `Linked Assembly/Wagon.FCStd` | Links into `parts/Wheel Set.FCStd`, which links on into `library/Axle.FCStd`<br><br><img src="Wagon.png" width="360" alt="Linked Assembly in FreeCAD"> <img src="screenshots/Wagon.png" width="360" alt="Linked Assembly in fcstd-js"> |
| `Meshes.FCStd` | Meshes: shaded and with edges, turned, in a placed part, linked<br><br><img src="Meshes.png" width="360" alt="Meshes in FreeCAD"> <img src="screenshots/Meshes.png" width="360" alt="Meshes in fcstd-js"> |
| `Link Face Colours.FCStd` | Single faces coloured on a link, on one element of an array and on an object inside a linked part<br><br><img src="Link%20Face%20Colours.png" width="360" alt="Link Face Colours in FreeCAD"> <img src="screenshots/Link%20Face%20Colours.png" width="360" alt="Link Face Colours in fcstd-js"> |
| `Annotations.FCStd` | An image plane, texts, an annotation, and length, radius and angle dimensions<br><br><img src="Annotations.png" width="360" alt="Annotations in FreeCAD"> <img src="screenshots/Annotations.png" width="360" alt="Annotations in fcstd-js"> |
| `Workbench Assembly/Box Assembly.FCStd` | An assembly of the Assembly workbench, turned as a whole, with a grounded joint and a link to `Knob.FCStd`<br><br><img src="Box%20Assembly.png" width="360" alt="Box Assembly in FreeCAD"> <img src="screenshots/Box%20Assembly.png" width="360" alt="Box Assembly in fcstd-js"> |

`Kids Play Room` has a mesh too: the children's table with its blue chairs.

## Try them

`npm run screenshots` renders the pictures of the viewer into `screenshots/` again (needs Chrome) and notes the cameras in
`screenshots/cameras.json`. FreeCAD then takes its pictures from the same places with
[tools/make-freecad-screenshots.py](../tools/make-freecad-screenshots.py); the command is at the top of the script. The
viewing directions are set in [tests/ui/smoke.js](../tests/ui/smoke.js). Lighting, edge lines and the background differ
between the two programs.

To look around yourself, open a file in [CAD Viewer 3D (web)](https://github.com/caco3/CADViewer3D-web) (the linked assembly
needs a `resolve` function there first).
