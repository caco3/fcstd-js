# SPDX-License-Identifier: AGPL-3.0-or-later
"""Writes the demo files for links, linked documents and meshes, with FreeCAD itself, and demo/expected.json:
the bounding box FreeCAD gives for every top level object, which tests/demo.test.js compares the viewer with.

Run with the FreeCAD GUI (colours and visibility live there), without a window, from the repository root:

    FREECAD_QT_QPA_PLATFORM=offscreen freecad tools/make-freecad-demos.py       (AppImage)
    QT_QPA_PLATFORM=offscreen freecad tools/make-freecad-demos.py               (other installations)
"""
import json
import os
import shutil
import sys
import traceback

import FreeCAD as App
import FreeCADGui as Gui
import Mesh
import Part

OUT = os.path.abspath(os.path.join(os.getcwd(), 'demo'))
V = App.Vector
RED, GREEN, BLUE, ORANGE, GREY = (0.8, 0.1, 0.1), (0.1, 0.6, 0.1), (0.1, 0.25, 0.8), (1.0, 0.5, 0.0), (0.6, 0.6, 0.6)
expected = {}


def at(x, y=0, z=0, angle=0):
    return App.Placement(V(x, y, z), App.Rotation(V(0, 0, 1), angle))


def material(color, transparency=0.0):
    return App.Material(DiffuseColor=color, Transparency=transparency)


def paint(obj, color):
    obj.ViewObject.ShapeColor = color


def label(doc, type_, name, **props):
    obj = doc.addObject(type_, name)
    for key, value in props.items():
        setattr(obj, key, value)
    return obj


def bracket(doc):
    """An L shaped solid, so that a wrong rotation or mirroring can be seen."""
    shape = Part.makeBox(20, 6, 4).fuse(Part.makeBox(6, 6, 16)).removeSplitter()
    obj = label(doc, 'Part::Feature', 'Bracket', Shape=shape)
    paint(obj, BLUE)
    return obj


def link(doc, name, target, placement, **props):
    obj = label(doc, 'App::Link', name, LinkedObject=target, **props)
    obj.LinkPlacement = placement
    return obj


def finish(doc, path):
    doc.recompute()
    view = Gui.getDocument(doc.Name).activeView()
    view.viewIsometric()
    view.fitAll()
    boxes = {}
    for obj in doc.RootObjects:
        if not obj.ViewObject.Visibility:
            continue
        if obj.isDerivedFrom('Mesh::Feature'):
            b = obj.Mesh.BoundBox
        else:
            shape = Part.getShape(obj)
            if shape.isNull():
                continue
            b = shape.BoundBox
        boxes[obj.Name] = [round(v, 4) for v in (b.XMin, b.YMin, b.ZMin, b.XMax, b.YMax, b.ZMax)]
    expected[os.path.relpath(path, OUT)] = boxes
    doc.saveAs(path)


def backups():
    return {os.path.join(folder, name) for folder, _, files in os.walk(OUT) for name in files if name.endswith('.FCBak')}


def links():
    doc = App.newDocument('Links')
    base = bracket(doc)
    link(doc, 'Plain', base, at(30))
    link(doc, 'Turned', base, at(70, 0, 0, 90))
    link(doc, 'Scaled', base, at(90), ScaleVector=V(1.5, 1, 2))
    link(doc, 'Mirrored', base, at(150), ScaleVector=V(-1, 1, 1))
    red = link(doc, 'Recoloured', base, at(180))
    red.ViewObject.OverrideMaterial = True
    red.ViewObject.ShapeAppearance = [material(RED, 0.4)]

    offset = label(doc, 'Part::Box', 'Offset', Length=8, Width=8, Height=8)
    offset.Placement = at(0, 30)
    paint(offset, ORANGE)
    link(doc, 'ReplacesPlacement', offset, at(30, 30))
    link(doc, 'AddsPlacement', offset, at(50, 30), LinkTransform=True)

    # an array without element objects: one element hidden, one in its own colour
    array = link(doc, 'Array', base, at(0, 60))
    array.ShowElement = False
    array.ElementCount = 4
    array.PlacementList = [at(30 * i) for i in range(4)]
    array.ScaleList = [V(1, 1, 1), V(1, 1, 1), V(1, 1, 1), V(1, 1, 1.5)]
    array.setElementVisible('1', False)
    array.ViewObject.MaterialList = [material(GREY), material(GREY), material(GREEN), material(GREY)]
    array.ViewObject.OverrideMaterialList = [False, False, True, False]

    # an array whose elements are objects, moved as a whole
    elements = link(doc, 'ElementArray', base, at(0, 90))
    elements.ShowElement = True
    elements.ElementCount = 3
    doc.recompute()
    for i, element in enumerate(elements.ElementList):
        element.LinkPlacement = at(30 * i, 0, 0, 30 * i)

    # an App::Part with a placement, and a link to it
    part = label(doc, 'App::Part', 'Part', Placement=at(0, 130))
    pin = label(doc, 'Part::Cylinder', 'Pin', Radius=4, Height=20)
    plate = label(doc, 'Part::Box', 'Plate', Length=20, Width=12, Height=3)
    plate.Placement = at(-10, -6)
    paint(pin, GREEN)
    part.addObject(pin)
    part.addObject(plate)
    link(doc, 'LinkToPart', part, at(50, 130, 0, 45))

    one = label(doc, 'Part::Sphere', 'Ball', Radius=5)
    two = label(doc, 'Part::Cone', 'Cone', Radius1=5, Radius2=1, Height=10)
    two.Placement = at(15)
    group = label(doc, 'App::LinkGroup', 'LinkGroup')
    group.ElementList = [one, two]
    group.Placement = at(90, 130)

    hidden = label(doc, 'App::Part', 'HiddenPart', Placement=at(150, 130))
    inner = label(doc, 'Part::Box', 'InHidden')
    hidden.addObject(inner)
    link(doc, 'LinkToHidden', hidden, at(150, 160))
    doc.recompute()
    hidden.ViewObject.Visibility = False
    finish(doc, os.path.join(OUT, 'Links.FCStd'))


def draft_arrays():
    import Draft
    doc = App.newDocument('Draft Arrays')
    box = label(doc, 'Part::Box', 'Brick', Length=16, Width=8, Height=6)
    paint(box, RED)
    doc.recompute()
    ortho = Draft.make_ortho_array(box, V(20, 0, 0), V(0, 12, 0), V(0, 0, 10), 3, 2, 2, use_link=True)
    ortho.Label = 'Ortho link array'
    box.ViewObject.Visibility = False
    peg = label(doc, 'Part::Cylinder', 'Peg', Radius=3, Height=12)
    peg.Placement = at(100, 0)
    doc.recompute()
    polar = Draft.make_polar_array(peg, 6, 360, V(80, 0, 0), use_link=True)
    polar.Label = 'Polar link array'
    finish(doc, os.path.join(OUT, 'Draft Arrays.FCStd'))


def linked_documents():
    base = os.path.join(OUT, 'Linked Assembly')
    shutil.rmtree(base, ignore_errors=True)
    os.makedirs(os.path.join(base, 'parts'))
    os.makedirs(os.path.join(base, 'library'))

    lib = App.newDocument('Axle')
    axle = label(lib, 'Part::Cylinder', 'Axle', Radius=2, Height=40)
    axle.Placement = App.Placement(V(0, -20, 0), App.Rotation(V(1, 0, 0), -90))
    paint(axle, GREY)
    finish(lib, os.path.join(base, 'library', 'Axle.FCStd'))

    wheels = App.newDocument('WheelSet')
    wheelset = label(wheels, 'App::Part', 'WheelSet')
    for name, y in (('Left', -20), ('Right', 16)):
        wheel = label(wheels, 'Part::Cylinder', name, Radius=10, Height=4)
        wheel.Placement = App.Placement(V(0, y, 0), App.Rotation(V(1, 0, 0), -90))
        paint(wheel, RED)
        wheelset.addObject(wheel)
    wheels.saveAs(os.path.join(base, 'parts', 'Wheel Set.FCStd'))
    screw = label(wheels, 'App::Link', 'AxleLink', LinkedObject=axle)
    screw.LinkTransform = True
    wheelset.addObject(screw)
    finish(wheels, os.path.join(base, 'parts', 'Wheel Set.FCStd'))

    main = App.newDocument('Wagon')
    chassis = label(main, 'Part::Box', 'Chassis', Length=80, Width=26, Height=6)
    chassis.Placement = at(-10, -13, 6)
    paint(chassis, GREEN)
    main.saveAs(os.path.join(base, 'Wagon.FCStd'))
    link(main, 'Front', wheelset, at(0))
    link(main, 'Rear', wheelset, at(60))
    finish(main, os.path.join(base, 'Wagon.FCStd'))


def meshes():
    doc = App.newDocument('Meshes')
    box = label(doc, 'Mesh::Feature', 'MeshBox', Mesh=Mesh.createBox(20, 20, 20))
    paint(box, ORANGE)
    box.ViewObject.DisplayMode = 'Flat Lines'  # the default, Shaded, has no edges
    ball = label(doc, 'Mesh::Feature', 'MeshSphere', Mesh=Mesh.createSphere(12, 30))
    ball.Placement = at(40)
    paint(ball, BLUE)
    wedge = label(doc, 'Mesh::Feature', 'TurnedMesh', Mesh=Mesh.createBox(20, 8, 4))
    wedge.Placement = at(0, 40, 5, 30)
    paint(wedge, GREEN)
    # a mesh in a placed part, and links to a mesh with and without its placement
    part = label(doc, 'App::Part', 'Part', Placement=at(40, 40, 0, 90))
    part.addObject(label(doc, 'Mesh::Feature', 'InPart', Mesh=Mesh.createBox(20, 8, 4), Placement=at(10)))
    link(doc, 'LinkToMesh', wedge, at(70, 40))
    link(doc, 'LinkKeepsPlacement', wedge, at(100, 40), LinkTransform=True)
    solid = label(doc, 'Part::Box', 'SolidForComparison', Length=10, Width=10, Height=10)
    solid.Placement = at(65, -5, -5)
    finish(doc, os.path.join(OUT, 'Meshes.FCStd'))


def face_colours():
    """Colours of single faces on links: of a link, of one array element and of an object inside a linked part."""
    doc = App.newDocument('Face Colours')
    cube = label(doc, 'Part::Box', 'Cube')
    paint(cube, GREY)
    part = label(doc, 'App::Part', 'Part', Placement=at(0, 40))
    pin = label(doc, 'Part::Cylinder', 'Pin', Radius=5, Height=10)
    paint(pin, GREY)
    part.addObject(pin)
    doc.recompute()
    copy = link(doc, 'RedTopLink', cube, at(20))
    array = link(doc, 'Array', cube, at(40))
    array.ShowElement = False
    array.ElementCount = 3
    array.PlacementList = [at(15 * i) for i in range(3)]
    inside = link(doc, 'LinkToPart', part, at(20, 40))
    doc.recompute()
    red, green, blue = RED + (1.0,), GREEN + (1.0,), BLUE + (1.0,)
    copy.ViewObject.setElementColors({'Face6': red, 'Face2': green})
    # all elements get a blue side, only the middle one a red top
    array.ViewObject.setElementColors({'Face1': blue, '1.Face6': red})
    inside.ViewObject.setElementColors({'Pin.Face3': red})
    finish(doc, os.path.join(OUT, 'Link Face Colours.FCStd'))


status = 0
try:
    os.makedirs(OUT, exist_ok=True)
    kept = backups()
    for make in (links, draft_arrays, linked_documents, meshes, face_colours):
        make()
        print('made', make.__name__, flush=True)
    with open(os.path.join(OUT, 'expected.json'), 'w') as f:
        json.dump(expected, f, indent='\t')
        f.write('\n')
    # FreeCAD keeps a backup of each file it saves again: drop the ones made now
    for backup in backups() - kept:
        os.remove(backup)
except Exception:
    traceback.print_exc()
    status = 1
sys.stdout.flush()
sys.stderr.flush()
os._exit(status)
