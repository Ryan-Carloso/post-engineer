"""Regeneration contract for the OpenPencil pipeline canvas design source."""

from __future__ import annotations

import copy
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
GENERATOR = ROOT / "scripts" / "design" / "generate-pipeline-op.py"
COMMITTED = ROOT / "design" / "pipeline-canvas.op"


def load_generator():
    spec = importlib.util.spec_from_file_location("generate_pipeline_op", GENERATOR)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def walk(node):
    yield node
    for child in node.get("children", []):
        yield from walk(child)


def by_id(doc):
    return {n["id"]: n for n in walk(doc["children"][0])}


def label_text(doc, label_id):
    return by_id(doc)[label_id]["children"][0]["content"]


def test_regeneration_matches_committed_file():
    gen = load_generator()
    rendered = json.dumps(gen.build_doc(), ensure_ascii=False, indent=2) + "\n"
    assert rendered == COMMITTED.read_bytes().decode("utf-8")


def test_node_ids_unique():
    gen = load_generator()
    ids = [n["id"] for n in walk(gen.build_doc()["children"][0])]
    assert len(ids) == len(set(ids))


def test_edge_labels_derive_from_counts(monkeypatch):
    gen = load_generator()
    doc = gen.build_doc()
    assert label_text(doc, "edge-ideas-approve-labelbox") == "5 de 8"
    assert label_text(doc, "edge-approve-generate-labelbox") == "5 entram"
    assert label_text(doc, "edge-edit-approve-cut-labelbox") == "3 entram"
    assert label_text(doc, "edge-approve-cut-schedule-labelbox") == "2 entram"
    assert label_text(doc, "edge-generate-edit-labelbox") == "sobe o vídeo"
    nodes = copy.deepcopy(gen.NODES)
    next(n for n in nodes if n["id"] == "ideas")["ready"] = 9
    monkeypatch.setattr(gen, "NODES", nodes)
    assert label_text(gen.build_doc(), "edge-ideas-approve-labelbox") == "5 de 9"


def test_gate_summary_derives_from_lines(monkeypatch):
    gen = load_generator()
    nodes = copy.deepcopy(gen.NODES)
    gate = next(n for n in nodes if n["id"] == "approve-cut")
    gate["lines"] = gate["lines"][:1]
    monkeypatch.setattr(gen, "NODES", nodes)
    card_node = by_id(gen.build_doc())["approve-cut"]
    summary = next(c for c in card_node["children"] if c.get("name") == "approve-cut-summary")
    assert summary["content"] == "1 aguardando decisão"


def test_handles_match_routed_sides():
    gen = load_generator()
    doc = gen.build_doc()
    found = set()
    for node in doc["children"][0]["children"]:
        if not str(node.get("name", "")).startswith("node-"):
            continue
        for child in node["children"]:
            if child["id"].startswith("handle-"):
                found.add(child["id"])
    assert found == {
        "handle-ideas-right",
        "handle-approve-idea-left",
        "handle-approve-idea-right",
        "handle-generate-left",
        "handle-generate-bottom",
        "handle-edit-left",
        "handle-edit-top",
        "handle-approve-cut-left",
        "handle-approve-cut-right",
        "handle-schedule-right",
    }
