# Changelog

## 0.5.4 – 2026-12-26

### Fixed

- Objects that are transparent in the file start as see-through in the tree, keep that transparency in this state, and are
  solid when shown as solid.

## 0.5.3 – 2026-12-25

### Fixed

- In Nextcloud a row of the object tree changed its height when its object was made see-through.

## 0.5.2 – 2026-12-25

### Fixed

- In Nextcloud the pointer over a clicked checkbox turned into the text cursor.

## 0.5.1 – 2026-12-25

### Fixed

- The box of a see-through object was stretched by the input styles of a host page such as Nextcloud.

## 0.5.0 – 2026-12-25

### Added

- Objects can be made see-through: a click on their box in the tree goes from shown to see-through to hidden.
- STL and 3MF files are drawn with edge lines, which shows shapes that are flush with their surroundings (up to a million
  triangles per file).

## 0.4.1 – 2026-12-25

### Added

- 3MF files of Bambu Studio and OrcaSlicer show the filament colour of each part.
- Demo: one model as FCStd, 3MF, STEP and STL.

## 0.4.0 – 2026-12-25

### Added

- 3MF files are shown, with their parts, names and colours.

## 0.3.1 – 2026-12-25

### Added

- Converted STEP and STL files are kept in the cache like the shapes of FCStd files, so they open faster the next time.

### Changed

- `persistentCache` also empties itself above 512 MB of geometry, and when the browser says the storage is full.

## 0.3.0 – 2026-12-25

### Added

- STEP files (assembly structure, names, colours) and STL files (binary and text) are shown.

### Changed

- A conversion is given up after ten minutes instead of two, for large STEP files.

## 0.2.1 – 2026-12-25

### Added

- `npm run test:library`: opens a fixed sample of 120 files of FreeCAD-library, and compares ten picked ones with what
  FreeCAD shows. It runs in CI as its own job; `tests/README.md` describes all tests.

## 0.2.0 – 2026-12-25

### Added

- Image planes, texts, annotations and Draft dimensions are shown.
- Option `limits.bytes`: how large a file may be when unpacked (default 1 GiB).
- Demo files: annotations, an Assembly workbench assembly, and two models from FreeCAD-library (emergency button, robot
  control board), see `demo/README.md`.

### Security

- A small file that unpacks to gigabytes is refused; an entry that is larger than the zip says is not unpacked further.

### Fixed

- A folder (group) inside a part keeps its objects in the tree, so the joints of an assembly show under "Joints".
- `tools/make-freecad-screenshots.py` no longer depends on the first file loading FreeCAD's `pivy`.

## 0.1.2 – 2026-12-24

### Fixed

- Loading a second file (or calling `clear()`) before the first was done mixed the two models in one scene. The earlier load is now abandoned.

### Changed

- The demo model of the steam engine is called "Brick Steam Engine".

## 0.1.1 – 2026-12-23

### Security

- A small file could freeze the viewer or fill its memory through nested link arrays, huge element counts or absurd
  numbers in a shape. Copies, nesting depth, linked files and the wire reader now have limits (option `limits`), and a
  conversion that hangs is given up after two minutes.
- A file could make the shape cache give its geometry for that of another file by claiming the other's CRC32. Shapes are
  now identified by a SHA-256 of their content; without `crypto.subtle` (plain http) nothing is cached between loads.

### Fixed

- A hidden PartDesign body stays hidden, also when its tip feature is visible (as in FreeCAD).
- A damaged placement or colour list stopped the whole file from loading.
- Groups that contain each other recursed without end.

### Added

- `tools/make-freecad-screenshots.py`: pictures of the demo files by FreeCAD, from the same camera as the library's.
- `npm run screenshots`, and pictures of the viewer next to FreeCAD's in `demo/README.md`.

## 0.1.0 – 2026-12-23

### Added

- Reading of `.FCStd` files, a three.js scene and a viewer widget with toolbar and object tree.
- Links: `App::Link`, link groups and link arrays, including scale, hidden elements, material overrides and links to other
  documents (option `resolve`).
- Sketches, wires and other edges without faces.
- Meshes.
- Colours of single faces on links.
- The document name as the root of the object tree.
- Caching of converted shapes, optionally in IndexedDB (option `persistentCache`).
- Browser test, and tests with the files in `demo/`.

### Fixed

- The placement of `App::Part` containers and assemblies was ignored.
- Objects in a hidden part were shown.
- Colours were drawn lighter than in FreeCAD.
- Tree rows without children had a fold arrow; `App::MeasureDistance` objects were listed.

### Changed

- One mesh and one set of edges per object, instead of one per solid and link element.
- Edges are computed in the worker.
- API: `loadOcct()` returns a pool with `convert(data)` instead of `ReadBrepFile(data)`; a parsed link has `instances`
  instead of `link.leaves`.
