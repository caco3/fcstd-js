#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Writes tests/fixtures/assembly.step, an invented STEP file for the tests: an assembly "Stool" with a red seat
and a blue leg that is used twice.

Needs the OpenCASCADE bindings:  python3 -m venv v && v/bin/pip install cadquery-ocp && v/bin/python tools/make-step-fixture.py
"""
import os

from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
from OCP.gp import gp_Trsf, gp_Vec
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopLoc import TopLoc_Location
from OCP.XCAFDoc import XCAFDoc_ColorType, XCAFDoc_DocumentTool

OUT = os.path.join(os.path.dirname(__file__), '..', 'tests', 'fixtures', 'assembly.step')

doc = TDocStd_Document(TCollection_ExtendedString('doc'))
shapes = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
colors = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())


def name(label, text):
    TDataStd_Name.Set_s(label, TCollection_ExtendedString(text))


def part(text, shape, rgb):
    label = shapes.AddShape(shape, False)
    name(label, text)
    colors.SetColor(label, Quantity_Color(*rgb, Quantity_TOC_sRGB), XCAFDoc_ColorType.XCAFDoc_ColorSurf)
    return label


def at(x, y, z):
    t = gp_Trsf()
    t.SetTranslation(gp_Vec(x, y, z))
    return TopLoc_Location(t)


seat = part('Seat', BRepPrimAPI_MakeBox(60, 40, 5).Shape(), (0.8, 0.2, 0.2))
leg = part('Leg', BRepPrimAPI_MakeCylinder(4, 30).Shape(), (0.2, 0.4, 0.8))
stool = shapes.NewShape()
name(stool, 'Stool')
for component, location in ((seat, at(0, 0, 30)), (leg, at(10, 20, 0)), (leg, at(50, 20, 0))):
    shapes.AddComponent(stool, component, location)
shapes.UpdateAssemblies()

writer = STEPCAFControl_Writer()
writer.Transfer(doc)
writer.Write(OUT)
