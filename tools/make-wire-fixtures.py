#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Writes tests/fixtures/wires.json: OpenCASCADE BREP texts without faces (and one with), each with points that the
reader in src/brep.js must find, computed here by OpenCASCADE itself.

Needs the OpenCASCADE bindings:  python3 -m venv v && v/bin/pip install "cadquery-ocp<8" && v/bin/python tools/make-wire-fixtures.py
"""
import json
import math
import os
import tempfile

from OCP.BRep import BRep_Builder, BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Curve
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeFace, BRepBuilderAPI_MakeWire
from OCP.BRepTools import BRepTools
from OCP.Geom import Geom_BezierCurve, Geom_BSplineCurve, Geom_OffsetCurve
from OCP.gp import gp_Ax1, gp_Ax2, gp_Circ, gp_Dir, gp_Elips, gp_Pnt, gp_Trsf, gp_Vec
from OCP.TColgp import TColgp_Array1OfPnt
from OCP.TColStd import TColStd_Array1OfInteger, TColStd_Array1OfReal
from OCP.TopAbs import TopAbs_EDGE
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS, TopoDS_Compound

OUT = os.path.join(os.path.dirname(__file__), '..', 'tests', 'fixtures', 'wires.json')
Z = gp_Dir(0, 0, 1)


def edge(*args):
    return BRepBuilderAPI_MakeEdge(*args).Edge()


def compound(*shapes):
    builder, c = BRep_Builder(), TopoDS_Compound()
    builder.MakeCompound(c)
    for s in shapes:
        builder.Add(c, s)
    return c


def points(values):
    a = TColgp_Array1OfPnt(1, len(values))
    for i, p in enumerate(values):
        a.SetValue(i + 1, gp_Pnt(*p))
    return a


def numbers(cls, values):
    a = cls(1, len(values))
    for i, v in enumerate(values):
        a.SetValue(i + 1, v)
    return a


def bspline(poles, weights, knots, mults, degree, periodic=False):
    reals = numbers(TColStd_Array1OfReal, knots)
    ints = numbers(TColStd_Array1OfInteger, mults)
    if weights:
        return Geom_BSplineCurve(points(poles), numbers(TColStd_Array1OfReal, weights), reals, ints, degree, periodic)
    return Geom_BSplineCurve(points(poles), reals, ints, degree, periodic)


def samples(shape):
    """Points on every edge: ends and inner points, in space."""
    out = []
    ex = TopExp_Explorer(shape, TopAbs_EDGE)
    while ex.More():
        e = TopoDS.Edge_s(ex.Current())
        ex.Next()
        if BRep_Tool.Degenerated_s(e):
            continue
        c = BRepAdaptor_Curve(e)
        f, l = c.FirstParameter(), c.LastParameter()
        for k in range(9):
            p = c.Value(f + (l - f) * k / 8)
            out.append([round(p.X(), 6), round(p.Y(), 6), round(p.Z(), 6)])
    return out


def brep(shape):
    with tempfile.NamedTemporaryFile(suffix='.brp', delete=False) as f:
        name = f.name
    BRepTools.Write_s(shape, name)
    with open(name) as f:
        data = f.read()
    os.unlink(name)
    return data


def moved(shape, dx, angle=0.0):
    t = gp_Trsf()
    t.SetRotation(gp_Ax1(gp_Pnt(0, 0, 0), Z), angle)
    t.SetTranslationPart(gp_Vec(dx, 0, 0))
    return shape.Moved(TopLoc_Location(t))


axes = gp_Ax2(gp_Pnt(1, 2, 3), Z)
line = edge(gp_Pnt(0, 0, 0), gp_Pnt(10, 5, 2))
wave = [(0, 0, 0), (2, 5, 0), (5, -3, 1), (8, 4, 0), (10, 0, 0)]
circle_like = [(5, 0, 0), (5, 5, 0), (-5, 5, 0), (-5, -5, 0), (5, -5, 0)]

shapes = {
    'line': line,
    'circle': edge(gp_Circ(axes, 4)),
    'arc': edge(gp_Circ(axes, 4), 0.3, 2.5),
    'ellipse': edge(gp_Elips(axes, 6, 2)),
    'bezier': edge(Geom_BezierCurve(points(wave[:4]))),
    'bspline': edge(bspline(wave, None, [0, 1, 2], [4, 1, 4], 3)),
    'rational': edge(bspline(wave, [1, 2, 0.5, 3, 1], [0, 1, 2], [4, 1, 4], 3)),
    'periodic': edge(bspline(circle_like, None, [0, 1, 2, 3, 4, 5], [1] * 6, 3, True)),
    'offset': edge(Geom_OffsetCurve(Geom_BezierCurve(points([(0, 0, 0), (5, 8, 0), (10, 0, 0)])), 1.5, Z)),
    'wire': BRepBuilderAPI_MakeWire(line, edge(gp_Pnt(10, 5, 2), gp_Pnt(10, 20, 2))).Wire(),
    # nested locations: a moved part inside a moved and turned compound
    'located': moved(compound(moved(line, 100), moved(moved(line, 0, 1.0), 7, 0.5)), 3, math.pi / 2),
}
square = BRepBuilderAPI_MakeWire(*[edge(gp_Pnt(*a), gp_Pnt(*b)) for a, b in [
    ((0, 0, 0), (1, 0, 0)), ((1, 0, 0), (1, 1, 0)), ((1, 1, 0), (0, 1, 0)), ((0, 1, 0), (0, 0, 0))]]).Wire()
face = BRepBuilderAPI_MakeFace(square).Face()
free = edge(gp_Pnt(5, 5, 5), gp_Pnt(6, 6, 6))

fixtures = {name: {'brep': brep(s), 'points': samples(s)} for name, s in shapes.items()}
fixtures['face and free edge'] = {'brep': brep(compound(face, free)), 'points': samples(free), 'all': samples(compound(face, free))}
with open(OUT, 'w') as f:
    json.dump(fixtures, f, separators=(',', ':'))
print('written', os.path.abspath(OUT), os.path.getsize(OUT), 'bytes')
