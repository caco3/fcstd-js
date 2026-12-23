# Changelog

## 0.1.0 (not released yet)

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
