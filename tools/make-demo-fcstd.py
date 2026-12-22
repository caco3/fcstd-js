#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Writes tests/fixtures/demo.FCStd, an invented FreeCAD file for the tests (no FreeCAD needed).

It mimics what FreeCAD 1.0 stores: Document.xml, GuiDocument.xml, one OpenCASCADE BREP file per shape
and a thumbnail. Content: an App::Part "Assembly" with a PartDesign body (box with a hole, features hidden),
an orange transparent cylinder and a hidden box.

Needs the OpenCASCADE bindings:  python3 -m venv v && v/bin/pip install cadquery-ocp && v/bin/python tools/make-demo-fcstd.py
"""
import os
import struct
import tempfile
import zipfile
import zlib

from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
from OCP.BRepTools import BRepTools
from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt

OUT = os.path.join(os.path.dirname(__file__), '..', 'tests', 'fixtures', 'demo.FCStd')


def brep(shape):
    with tempfile.NamedTemporaryFile(suffix='.brp', delete=False) as f:
        name = f.name
    BRepTools.Write_s(shape, name)
    data = open(name, 'rb').read()
    os.unlink(name)
    return data


def png(w, h, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * w for _ in range(h))
    def chunk(t, d):
        c = struct.pack('>I', len(d)) + t + d
        return c + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')


box = BRepPrimAPI_MakeBox(40, 20, 10).Shape()
hole = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(20, 10, -1), gp_Dir(0, 0, 1)), 5, 12).Shape()
body = BRepAlgoAPI_Cut(box, hole).Shape()
cyl = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(60, 10, 0), gp_Dir(0, 0, 1)), 8, 25).Shape()
hidden = BRepPrimAPI_MakeBox(5, 5, 5).Shape()

shapes = {'Pad.Shape.brp': body, 'Body.Shape.brp': body, 'Cylinder.Shape.brp': cyl, 'HiddenBox.Shape.brp': hidden}


def prop(name, typ, inner):
    return f'<Property name="{name}" type="{typ}">{inner}</Property>'


def obj(name, props):
    return f'<Object name="{name}"><Properties Count="{len(props)}">{"".join(props)}</Properties></Object>'


def link_list(names):
    return f'<LinkList count="{len(names)}">' + ''.join(f'<Link value="{n}"/>' for n in names) + '</LinkList>'


def label(text):
    return prop('Label', 'App::PropertyString', f'<String value="{text}"/>')


def shape(file):
    return prop('Shape', 'Part::PropertyPartShape', f'<Part file="{file}"/>')


objects = [('Assembly', 'App::Part'), ('Body', 'PartDesign::Body'), ('Sketch', 'Sketcher::SketchObject'),
           ('Pad', 'PartDesign::Pad'), ('Cylinder', 'Part::Cylinder'), ('HiddenBox', 'Part::Box')]
document = ('<?xml version=\'1.0\' encoding=\'utf-8\'?>\n<Document SchemaVersion="4" ProgramVersion="1.0.0">'
            f'<Objects Count="{len(objects)}">' + ''.join(f'<Object type="{t}" name="{n}" id="{i + 1}"/>' for i, (n, t) in enumerate(objects)) + '</Objects>'
            f'<ObjectData Count="{len(objects)}">'
            + obj('Assembly', [label('Demo assembly'), prop('Group', 'App::PropertyLinkList', link_list(['Body', 'Cylinder', 'HiddenBox']))])
            + obj('Body', [label('Plate'), shape('Body.Shape.brp'), prop('Group', 'App::PropertyLinkList', link_list(['Sketch', 'Pad'])), prop('Tip', 'App::PropertyLink', '<Link value="Pad"/>')])
            + obj('Sketch', [label('Sketch')])
            + obj('Pad', [label('Pad'), shape('Pad.Shape.brp'), prop('Profile', 'App::PropertyLinkSub', '<LinkSub value="Sketch" count="0"/>')])
            + obj('Cylinder', [label('Pin'), shape('Cylinder.Shape.brp')])
            + obj('HiddenBox', [label('Hidden cube'), shape('HiddenBox.Shape.brp')])
            + '</ObjectData></Document>\n')


def color(r, g, b):
    return (r << 24) | (g << 16) | (b << 8) | 255


def vp(name, visible, extra=''):
    return (f'<ViewProvider name="{name}"><Properties Count="2">{prop("Visibility", "App::PropertyBool", f"<Bool value={chr(34)}{str(visible).lower()}{chr(34)}/>")}{extra}</Properties></ViewProvider>')


gui = ('<?xml version=\'1.0\' encoding=\'utf-8\'?>\n<Document SchemaVersion="1"><ViewProviderData Count="6">'
       + vp('Assembly', True) + vp('Body', True, prop('ShapeColor', 'App::PropertyColor', f'<PropertyColor value="{color(110, 150, 200)}"/>'))
       + vp('Sketch', False) + vp('Pad', False)
       + vp('Cylinder', True, prop('ShapeColor', 'App::PropertyColor', f'<PropertyColor value="{color(255, 128, 0)}"/>') + prop('Transparency', 'App::PropertyPercent', '<Integer value="30"/>'))
       + vp('HiddenBox', False)
       + '</ViewProviderData></Document>\n')

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as z:
    def add(name, data):
        info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, data)
    add('Document.xml', document)
    add('GuiDocument.xml', gui)
    for n, s in shapes.items():
        add(n, brep(s))
    add('thumbnails/Thumbnail.png', png(64, 64, (110, 150, 200)))
print('written', os.path.abspath(OUT), os.path.getsize(OUT), 'bytes')
