# SPDX-License-Identifier: AGPL-3.0-or-later
"""Writes demo/<name>.png: FreeCAD's own picture of each demo file, from the camera the library used for its picture in
demo/screenshots (run `npm run screenshots` first, it writes demo/screenshots/cameras.json).

Needs a display with OpenGL: a FreeCAD window appears for a moment. From the repository root:

    HOME=$(mktemp -d) freecad tools/make-freecad-screenshots.py     (a fresh profile, so that your settings do not count)

The files are copied before they are opened and are not changed.
"""
import json
import math
import os
import shutil
import sys
import tempfile
import time
import traceback

import FreeCAD as App
import FreeCADGui as Gui
from pivy import coin  # noqa: F401 - without it view.getCameraNode() fails

DEMO = os.path.abspath(os.path.join(os.getcwd(), 'demo'))


def shoot(folder, shot):
    doc = App.openDocument(os.path.join(folder, shot['file']))
    Gui.setActiveDocument(doc.Name)
    Gui.updateGui()
    gui = Gui.getDocument(doc.Name)
    # a file with a drawing may come up with the page in front: take a 3D view
    view = next(v for v in gui.mdiViewsOfType('Gui::View3DInventor'))
    # the picture depends on the size of the view: wait until the window is done with laying itself out
    for _ in range(40):
        Gui.updateGui()
        time.sleep(0.05)
    view.setCameraType('Perspective')
    position, target = App.Vector(*shot['position']), App.Vector(*shot['target'])
    # a camera looks along its negative Z axis; Z of the model stays up
    back = (position - target).normalize()
    right = App.Vector(0, 0, 1).cross(back).normalize()
    rotation = App.Rotation(right, back.cross(right), back, 'ZXY')
    camera = view.getCameraNode()
    camera.position.setValue(position.x, position.y, position.z)
    camera.orientation.setValue(*rotation.Q)
    camera.focalDistance.setValue((position - target).Length)
    camera.heightAngle.setValue(math.radians(shot['fov']))
    # saveImage takes the clipping planes as they are: those of the file's own camera can hide the whole model
    distance = (position - target).Length
    camera.nearDistance.setValue(distance / 100)
    camera.farDistance.setValue(distance * 10)
    for setting in (lambda: view.setAxisCross(False), lambda: view.setCornerCrossVisible(False)):
        try:
            setting()
        except Exception:
            pass
    Gui.updateGui()
    view.saveImage(os.path.join(DEMO, shot['picture']), shot['width'], shot['height'], 'Current')
    App.closeDocument(doc.Name)


# no navigation cube in the corner; read when a 3D view is made
settings = App.ParamGet('User parameter:BaseApp/Preferences/View')
cube = settings.GetBool('ShowNaviCube', True)
settings.SetBool('ShowNaviCube', False)
status = 0
work = tempfile.mkdtemp(prefix='fcstd-shots-')
try:
    folder = os.path.join(work, 'demo')
    shutil.copytree(DEMO, folder)
    with open(os.path.join(DEMO, 'screenshots', 'cameras.json')) as f:
        for entry in json.load(f):
            shoot(folder, entry)
            print('pictured', entry['file'], flush=True)
except Exception:
    traceback.print_exc()
    status = 1
shutil.rmtree(work, ignore_errors=True)
settings.SetBool('ShowNaviCube', cube)
sys.stdout.flush()
sys.stderr.flush()
os._exit(status)
