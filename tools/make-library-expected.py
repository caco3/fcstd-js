# SPDX-License-Identifier: AGPL-3.0-or-later
"""Writes tests/library/expected.json: the extent of what FreeCAD itself shows of the picked files of
FreeCAD-library, which tests/library/check.js compares the viewer with. Run `npm run test:library` first (it downloads
the files), then from the repository root:

    HOME=$(mktemp -d) FREECAD_QT_QPA_PLATFORM=offscreen freecad tools/make-library-expected.py       (AppImage)

The files are copied before they are opened and are not changed. They come from others: use a fresh profile.
"""
import json
import math
import os
import shutil
import sys
import tempfile
import traceback

import FreeCAD as App
import FreeCADGui as Gui
from pivy import coin
from PySide import QtCore, QtWidgets

ROOT = os.getcwd()
REVISION = 'abe9eaf5243196137c68b25dda740b30dae6a423'
CACHE = os.path.join(ROOT, '.cache/freecad-library', REVISION)

def measure(graph):
    """The box around the corners of all triangles and lines that are drawn. (A bounding box action would be wider than
    that wherever something is turned.)"""
    low, high = [math.inf] * 3, [-math.inf] * 3

    def take(action, *vertices):
        matrix = action.getModelMatrix()
        for vertex in vertices:
            point = matrix.multVecMatrix(vertex.getPoint())
            for i in range(3):
                low[i] = min(low[i], point[i])
                high[i] = max(high[i], point[i])

    action = coin.SoCallbackAction()
    shapes = coin.SoShape.getClassTypeId()
    action.addTriangleCallback(shapes, lambda _, a, v1, v2, v3: take(a, v1, v2, v3), None)
    action.addLineSegmentCallback(shapes, lambda _, a, v1, v2: take(a, v1, v2), None)
    action.apply(graph)
    # nothing drawn, or only the point of an empty shape
    return None if low[0] > high[0] or low == high else [round(v, 3) for v in low + high]


def dismiss():
    """Some old files make FreeCAD ask something: without a window nobody can answer."""
    dialog = QtWidgets.QApplication.activeModalWidget()
    if dialog:
        note('dismissed: %s %s' % (dialog.windowTitle(), getattr(dialog, 'text', lambda: '')()))
        dialog.reject()


def note(text):
    sys.__stderr__.write(text + '\n')
    sys.__stderr__.flush()


timer = QtCore.QTimer()
timer.timeout.connect(dismiss)
timer.start(500)
status = 0
work = tempfile.mkdtemp(prefix='fcstd-library-')
try:
    with open(os.path.join(ROOT, 'tests/library/picks.json')) as f:
        picks = json.load(f)
    expected = {}
    for n, path in enumerate(picks):
        # (the mannequins of the library hang FreeCAD when it has no window, so none is picked)
        note('opening ' + path)
        copy = os.path.join(work, '%d.FCStd' % n)
        shutil.copy(os.path.join(CACHE, path), copy)
        doc = App.openDocument(copy)
        Gui.setActiveDocument(doc.Name)
        Gui.updateGui()
        view = Gui.getDocument(doc.Name).mdiViewsOfType('Gui::View3DInventor')[0]
        # the viewer leaves out origin planes and axes, and the markers of assembly joints
        joints = [m for o in doc.Objects if o.TypeId == 'Assembly::JointGroup' for m in o.Group]
        for o in doc.Objects:
            if o.TypeId in ('App::Origin', 'App::Line', 'App::Plane', 'App::Point') or o in joints:
                o.ViewObject.Visibility = False
        Gui.updateGui()
        expected[path] = measure(view.getSceneGraph())
        App.closeDocument(doc.Name)
        note('measured %s %s' % (path, expected[path]))
    with open(os.path.join(ROOT, 'tests/library/expected.json'), 'w') as f:
        json.dump(expected, f, indent='\t')
        f.write('\n')
except Exception:
    traceback.print_exc()
    status = 1
shutil.rmtree(work, ignore_errors=True)
sys.stdout.flush()
sys.stderr.flush()
os._exit(status)
