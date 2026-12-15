import json
import math
from pathlib import Path

BG = "#070914"
DOT = "#16204A"
INK = "#F8FAFC"
SUB = "#A8B6DC"
FAINT = "#7C89AD"
MUTED = "#8FA0BD"
BODY = "#B6C2D4"
FOOTL = "#A5B3C9"
FOOTR = "#98A2B3"
BORDER = "#2A3850"
PANEL = "#0C1122"
FOOTLINE = "#1A2438"
LABELBG = "#0B1322"
LABELBORDER = "#26324A"
LABELTEXT = "#CBD6E6"
GREEN = "#6EE7AA"
RED = "#F87171"
AMBER = "#FBBF24"
W = 1440
H = 920
CW = 260

n = 0


def nid(prefix):
    global n
    n += 1
    return f"{prefix}-{n}"


def solid(color):
    return [{"type": "solid", "color": color}]


def est(content, size):
    return int(len(content) * size * 0.58) + 6


def text(content, x, y, size, color, weight=400, w=None, name="label", align=None):
    node = {
        "type": "text",
        "id": nid("t"),
        "name": name,
        "x": x,
        "y": y,
        "width": w if w is not None else est(content, size) + 8,
        "height": int(size * 1.7) + 4,
        "content": content,
        "fontFamily": "Inter",
        "fontSize": size,
        "fontWeight": weight,
        "fill": solid(color),
    }
    if align is not None:
        node["textAlign"] = align
    return node


def ellipse(x, y, d, color, name="dot"):
    return {
        "type": "ellipse",
        "id": nid("dot"),
        "name": name,
        "x": x,
        "y": y,
        "width": d,
        "height": d,
        "fill": solid(color),
    }


def frame(cid, x, y, w, h, fill, stroke=None, radius=0, children=None, thick=1):
    node = {
        "type": "frame",
        "id": cid,
        "name": cid,
        "x": x,
        "y": y,
        "width": w,
        "height": h,
        "layout": "none",
        "cornerRadius": radius,
        "fill": solid(fill),
        "children": children or [],
    }
    if stroke is not None:
        node["stroke"] = {"fill": solid(stroke), "thickness": thick}
    return node


def rect(x, y, w, h, color, cid):
    return {
        "type": "rectangle",
        "id": cid,
        "name": cid,
        "x": x,
        "y": y,
        "width": w,
        "height": h,
        "fill": solid(color),
    }


def stroke_path(d, x, y, w, h, color, thick, cid, name):
    return {
        "type": "path",
        "id": cid,
        "name": name,
        "x": x,
        "y": y,
        "width": w,
        "height": h,
        "d": d,
        "stroke": {"fill": solid(color), "thickness": thick},
    }


def pill(cid, label, x, y, tcolor, fill, stroke, size=11, h=28, weight=600):
    w = est(label, size) + 22
    kids = [text(label, 11, (h - int(size * 1.7) - 4) // 2 + 1, size, tcolor, weight, w=w - 22, name=cid + "-label")]
    return frame(cid, x, y, w, h, fill, stroke, radius=999, children=kids), w


def diamond(cx, cy, color, cid):
    r = 6.5
    d = f"M {r} 0 L {r * 2} {r} L {r} {r * 2} L 0 {r} Z"
    node = stroke_path(d, cx - r, cy - r, r * 2, r * 2, color, 1.5, cid, "handle")
    node["fill"] = solid("#0B0F1E")
    return node


def cubic(p0, c1, c2, p1, t):
    u = 1 - t
    return (
        u ** 3 * p0[0] + 3 * u ** 2 * t * c1[0] + 3 * u * t ** 2 * c2[0] + t ** 3 * p1[0],
        u ** 3 * p0[1] + 3 * u ** 2 * t * c1[1] + 3 * u * t ** 2 * c2[1] + t ** 3 * p1[1],
    )


def dashed(p0, c1, c2, p1, color, cid):
    pts = [cubic(p0, c1, c2, p1, i / 240) for i in range(241)]
    segs = []
    cum = [0.0]
    for i in range(1, len(pts)):
        cum.append(cum[-1] + math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    total = cum[-1]
    start = 0.0
    while start < total:
        end = min(start + 6, total)
        chunk = [pts[i] for i in range(len(pts)) if start - 0.01 <= cum[i] <= end + 0.01]
        if len(chunk) >= 2:
            minx = min(p[0] for p in chunk)
            miny = min(p[1] for p in chunk)
            maxx = max(p[0] for p in chunk)
            maxy = max(p[1] for p in chunk)
            d = "M " + " L ".join(f"{p[0] - minx:.1f} {p[1] - miny:.1f}" for p in chunk)
            segs.append(stroke_path(d, round(minx), round(miny), round(maxx - minx) + 2, round(maxy - miny) + 2, color, 1.75, f"{cid}-{len(segs)}", "reject-dash"))
        start += 10
    return segs


def edge_path(p0, c1, c2, p1, color, cid):
    minx = min(p0[0], p1[0], c1[0], c2[0])
    miny = min(p0[1], p1[1], c1[1], c2[1])
    maxx = max(p0[0], p1[0], c1[0], c2[0])
    maxy = max(p0[1], p1[1], c1[1], c2[1])
    ox = minx - 4
    oy = miny - 4
    d = f"M {p0[0] - ox:.1f} {p0[1] - oy:.1f} C {c1[0] - ox:.1f} {c1[1] - oy:.1f}, {c2[0] - ox:.1f} {c2[1] - oy:.1f}, {p1[0] - ox:.1f} {p1[1] - oy:.1f}"
    return stroke_path(d, round(ox), round(oy), round(maxx - minx) + 8, round(maxy - miny) + 8, color, 1.75, cid, "edge")


def card(nd):
    kids = [ellipse(16, 19, 10, nd["hex"])]
    if nd["gate"]:
        kids.append(text("gate", 34, 13, 14, AMBER, 600, w=120, name=nd["id"] + "-title"))
        pw = est(nd["pill"], 9.5) + 14
        pk = [text(nd["pill"], 7, 1, 9.5, "#F5D489", 600, w=pw - 14, name=nd["id"] + "-pill-label")]
        kids.append(frame(nd["id"] + "-pill", CW - 16 - pw, 12, pw, 19, "#2A2110", "#5F4907", radius=999, children=pk))
        kids.append(text("Aprovação humana", 16, 36, 11, MUTED, 400, w=180, name=nd["id"] + "-subtitle"))
        kids.append(text(nd["summary"], 16, 62, 11, "#DBE4F6", 400, w=210, name=nd["id"] + "-summary"))
        yy = 82
        for mark, line in nd["lines"]:
            mc = GREEN if mark == "✓" else RED
            kids.append(text(mark, 16, yy, 11.5, mc, 600, w=16, name=nd["id"] + "-mark"))
            kids.append(text(line, 34, yy, 11.5, "#DBE4F6", 400, w=210, name=nd["id"] + "-line"))
            yy += 20
        kids.append(text("✓ segue · ✕ apaga", 16, yy + 4, 11, AMBER, 500, w=160, name=nd["id"] + "-hint"))
    else:
        kids.append(text(nd["title"], 34, 13, 14, INK, 600, w=200, name=nd["id"] + "-title"))
        yy = 42
        for line in nd["instructions"]:
            kids.append(text(line, 16, yy, 12, BODY, 400, w=228, name=nd["id"] + "-instructions"))
            yy += 19
    kids.append(rect(0, nd["h"] - 37, CW, 1, FOOTLINE, nd["id"] + "-footline"))
    fy = nd["h"] - 29
    if nd["routine"]:
        kids.append(text(nd["routine"], 16, fy, 12, FOOTL, 400, w=80, name=nd["id"] + "-routine"))
    ready = f'{nd["ready"]} prontos'
    rw = est(ready, 12) + 2
    kids.append(text(ready, CW - 16 - rw, fy, 12, FOOTR, 400, w=rw, name=nd["id"] + "-ready"))
    bw = est(nd["role"], 12) + 2
    bx = CW - 16 - rw - 6 - bw
    kids.append(text(nd["role"], bx, fy, 12, nd["hex"], 600, w=bw, name=nd["id"] + "-role"))
    if nd["claimed"] > 0:
        cl = f'{nd["claimed"]} em uso'
        cw2 = est(cl, 11) + 14
        cx = bx - 6 - cw2
        pk = [text(cl, 7, 2, 11, "#F2C04D", 400, w=cw2 - 14, name=nd["id"] + "-claimed-label")]
        kids.append(frame(nd["id"] + "-claimed", cx, fy - 2, cw2, 21, "#3A2D0A", "#3A2D0A", radius=999, children=pk))
    node = frame(nd["id"], nd["x"], nd["y"], CW, nd["h"], nd["fill"], nd["border"], radius=16, children=kids, thick=1)
    node["name"] = "node-" + nd["id"]
    return node


NODES = [
    {"id": "ideas", "x": 90, "y": 190, "h": 150, "hex": "#60A5FA", "border": "#2F4F78", "fill": "#0A1420", "title": "Ideias", "role": "Ideador", "ready": 8, "claimed": 1, "routine": None, "gate": False, "instructions": ["Gera ângulos de pauta a partir", "da personalidade e dos temas."]},
    {"id": "approve-idea", "x": 550, "y": 190, "h": 190, "hex": "#EAB308", "border": "#6E5A14", "fill": "#241B07", "gate": True, "pill": "aprovar", "role": "Humano", "ready": 5, "claimed": 0, "routine": None, "summary": "2 aguardando decisão", "lines": [("✓", "Bastidores do ateliê — vídeo"), ("✓", "Rotina da manhã — post")]},
    {"id": "generate", "x": 1010, "y": 190, "h": 150, "hex": "#A78BFA", "border": "#4C3A75", "fill": "#100D1C", "title": "Geração de vídeo", "role": "Gerador", "ready": 3, "claimed": 1, "routine": None, "gate": False, "instructions": ["Gera o vídeo a partir do roteiro", "aprovado e das legendas."]},
    {"id": "edit", "x": 1010, "y": 500, "h": 150, "hex": "#FB923C", "border": "#995B2A", "fill": "#1F1207", "title": "Edição", "role": "Editor", "ready": 3, "claimed": 0, "routine": None, "gate": False, "instructions": ["Corta, legenda e ajusta o ritmo", "final do vídeo gerado."]},
    {"id": "approve-cut", "x": 550, "y": 500, "h": 190, "hex": "#EAB308", "border": "#6E5A14", "fill": "#241B07", "gate": True, "pill": "aprovar · agendar", "role": "Humano", "ready": 2, "claimed": 0, "routine": None, "summary": "2 aguardando decisão", "lines": [("✓", "Corte final do Drive"), ("✓", "Legendas conferidas")]},
    {"id": "schedule", "x": 90, "y": 500, "h": 150, "hex": "#F472B6", "border": "#6D3355", "fill": "#170C12", "title": "Publicar", "role": "Publicador", "ready": 0, "claimed": 0, "routine": None, "gate": False, "instructions": ["Publica o vídeo aprovado em", "cada rede ligada à persona."]},
]

by_id = {nd["id"]: nd for nd in NODES}


def mid(nd):
    return nd["y"] + nd["h"] // 2


def edge_label(cid, label, cx, cy, reject=False):
    size = 10.5
    w = est(label, size) + 18
    h = 22
    tcolor = RED if reject else LABELTEXT
    stroke = "#5B2A2A" if reject else LABELBORDER
    kids = [text(label, 9, 2, size, tcolor, 600, w=w - 18, name=cid + "-label")]
    return frame(cid, round(cx - w / 2), round(cy - h / 2), w, h, LABELBG, stroke, radius=999, children=kids)


def horiz(src, tgt):
    if tgt["x"] > src["x"]:
        p0 = (src["x"] + CW, mid(src))
        p1 = (tgt["x"], mid(tgt))
    else:
        p0 = (src["x"], mid(src))
        p1 = (tgt["x"] + CW, mid(tgt))
    mx = (p0[0] + p1[0]) // 2
    return p0, (mx, p0[1]), (mx, p1[1]), p1


EDGES = []
for cid, s, t, label in [
    ("edge-ideas-approve", "ideas", "approve-idea", "5 de 8"),
    ("edge-approve-generate", "approve-idea", "generate", "5 entram"),
    ("edge-edit-approve-cut", "edit", "approve-cut", "3 entram"),
    ("edge-approve-cut-schedule", "approve-cut", "schedule", "2 entram"),
]:
    p0, c1, c2, p1 = horiz(by_id[s], by_id[t])
    lx, ly = cubic(p0, c1, c2, p1, 0.5)
    EDGES.append((cid, p0, c1, c2, p1, by_id[s]["hex"], label, (lx, ly - 14), False))

gp0 = (by_id["generate"]["x"] + CW // 2, by_id["generate"]["y"] + by_id["generate"]["h"])
gp1 = (by_id["edit"]["x"] + CW // 2, by_id["edit"]["y"])
gmy = (gp0[1] + gp1[1]) // 2
EDGES.append(("edge-generate-edit", gp0, (gp0[0], gmy), (gp1[0], gmy), gp1, by_id["generate"]["hex"], "sobe o vídeo", (gp0[0] + 14, gmy), False))

rp0 = (by_id["approve-cut"]["x"] + CW, mid(by_id["approve-cut"]))
rp1 = (by_id["edit"]["x"], mid(by_id["edit"]))
rspan = rp1[0] - rp0[0]
rc1 = (rp0[0] + int(rspan * 0.35), rp0[1] + 46)
rc2 = (rp1[0] - int(rspan * 0.35), rp1[1] + 46)
rlx, rly = cubic(rp0, rc1, rc2, rp1, 0.5)
EDGES.append(("edge-reject", rp0, rc1, rc2, rp1, RED, "rejeitar", (rlx + int(rspan * 0.16), rly + 18), True))

labels = [edge_label(cid + "-labelbox", label, lx, ly, reject) for cid, _p0, _c1, _c2, _p1, _c, label, (lx, ly), reject in EDGES]

blocked = [(0, 0, W, 104), (260, 880, 900, 34), (1312, 868, 124, 44)]
for nd in NODES:
    blocked.append((nd["x"] - 10, nd["y"] - 10, CW + 20, nd["h"] + 20))
for lb in labels:
    blocked.append((lb["x"] - 8, lb["y"] - 8, lb["width"] + 16, lb["height"] + 16))

dots = []
gy = 9
while gy < H:
    gx = 9
    while gx < W:
        if not any(bx <= gx < bx + bw and by <= gy < by + bh for bx, by, bw, bh in blocked):
            dots.append(ellipse(gx - 1, gy - 1, 2, DOT, name="grid-dot"))
        gx += 18
    gy += 18

edge_nodes = []
for cid, p0, c1, c2, p1, color, _label, _pos, reject in EDGES:
    if reject:
        edge_nodes.extend(dashed(p0, c1, c2, p1, color, cid))
    elif cid == "edge-generate-edit":
        gap_top = gmy - 14
        gap_bot = gmy + 14
        mid_a = (gp0[1] + gap_top) // 2
        mid_b = (gap_bot + gp1[1]) // 2
        edge_nodes.append(edge_path(gp0, (gp0[0], mid_a), (gp0[0], mid_a), (gp0[0], gap_top), color, cid + "-a"))
        edge_nodes.append(edge_path((gp0[0], gap_bot), (gp0[0], mid_b), (gp0[0], mid_b), gp1, color, cid + "-b"))
    else:
        edge_nodes.append(edge_path(p0, c1, c2, p1, color, cid))

handles = []
HANDLE_SIDES = {
    "ideas": ["right"],
    "approve-idea": ["left", "right"],
    "generate": ["left", "bottom"],
    "edit": ["top", "left"],
    "approve-cut": ["left", "right"],
    "schedule": ["right"],
}
for nd in NODES:
    for side in HANDLE_SIDES[nd["id"]]:
        if side == "left":
            handles.append(diamond(nd["x"], mid(nd), nd["hex"], "handle-" + nd["id"] + "-left"))
        elif side == "right":
            handles.append(diamond(nd["x"] + CW, mid(nd), nd["hex"], "handle-" + nd["id"] + "-right"))
        elif side == "bottom":
            handles.append(diamond(nd["x"] + CW // 2, nd["y"] + nd["h"], nd["hex"], "handle-" + nd["id"] + "-bottom"))
        elif side == "top":
            handles.append(diamond(nd["x"] + CW // 2, nd["y"], nd["hex"], "handle-" + nd["id"] + "-top"))

cards = [card(nd) for nd in NODES]

addpill, addw = pill("hdr-add", "+ nova etapa", 558, 12, "#DBE4F6", PANEL, BORDER, size=11, h=32, weight=600)
fw = est("livre", 11) + 20
gw = est("grelha", 11) + 20
tx = 558 + addw + 10
active_seg = frame("hdr-view-grid-seg", 2 + fw, 2, gw, 28, "#26365A", None, radius=999, children=[text("grelha", 10, 3, 11, INK, 600, w=gw - 20, name="hdr-view-grid")])
toggle = frame("hdr-view-toggle", tx, 12, fw + gw + 4, 32, PANEL, BORDER, radius=999, children=[text("livre", 12, 5, 11, MUTED, 600, w=fw - 20, name="hdr-view-free"), active_seg])

fs = frame("hdr-fullscreen", 1388, 12, 32, 32, PANEL, BORDER, radius=999, children=[text("↗", 8, 6, 15, SUB, 600, w=16, name="hdr-fullscreen-icon", align="center")])
savew = est("Salvar", 11) + 22
savepill, _sw = pill("hdr-save", "Salvar", 1380 - savew, 12, "#DBE4F6", "#16203A", "#2C4A86", size=11, h=32, weight=600)
valid = "Válido: 1 início, 1 agendamento, voltas limitadas"
vw = est(valid, 11) + 8
vx = 1380 - savew - 8 - vw
valid_text = text(valid, vx, 18, 11, FAINT, 400, w=vw, name="hdr-validation")
version_dot = ellipse(vx - 36, 22, 6, "#22C55E")
version_text = text("v3", vx - 26, 17, 10, SUB, 400, w=24, name="hdr-version")

persona_kids = [
    ellipse(10, 12, 8, "#60A5FA"),
    text("Aurora", 24, 7, 11, "#DBE4F6", 500, w=60, name="hdr-persona-name"),
    stroke_path("M0 0 L7 7 L14 0", 96, 12, 14, 8, SUB, 1.5, "hdr-persona-chevron", "chevron-down"),
]
persona_chip = frame("hdr-persona", 428, 12, 118, 32, PANEL, BORDER, radius=999, children=persona_kids)
back_btn = frame("hdr-back", 20, 14, 28, 28, PANEL, BORDER, radius=999, children=[text("‹", 7, 2, 19, SUB, 600, w=14, name="hdr-back-chevron", align="center")])

header = [
    back_btn,
    text("Pipeline · Aurora", 60, 13, 15, INK, 600, w=180, name="hdr-title"),
    text("o gate é um nó que colocas entre dois passos", 60, 34, 12, SUB, 400, w=360, name="hdr-subtitle"),
    persona_chip,
    addpill,
    toggle,
    version_dot,
    version_text,
    valid_text,
    savepill,
    fs,
]

leg1 = "Sem gate = flui direto."
leg2 = "O vídeo sobe para o Drive e é aprovado lá antes de publicar."
legw = est(leg1, 11) + est(leg2, 11) + 20 + 16
legx = (W - 176) // 2 - legw // 2
legend = [
    text(leg1, legx, 888, 11, MUTED, 400, w=est(leg1, 11) + 8, name="legend-direct"),
    text(leg2, legx + est(leg1, 11) + 28, 888, 11, MUTED, 400, w=est(leg2, 11) + 8, name="legend-drive"),
]

zoom_kids = [
    rect(28, 0, 1, 32, "#232F47", "zoom-div-1"),
    rect(76, 0, 1, 32, "#232F47", "zoom-div-2"),
    text("−", 2, 7, 11, "#C3CFE2", 400, w=24, name="zoom-out", align="center"),
    text("100%", 28, 7, 11, "#C3CFE2", 600, w=48, name="zoom-readout", align="center"),
    text("+", 78, 7, 11, "#C3CFE2", 400, w=24, name="zoom-in", align="center"),
]
zoom = frame("zoom-controls", 1324, 876, 104, 32, "#0A0F1C", "#232F47", radius=9, children=zoom_kids)

children = dots + edge_nodes + cards + handles + labels + legend + [zoom] + header

doc = {
    "version": "1.1",
    "children": [
        {
            "type": "frame",
            "id": "pipeline-canvas",
            "name": "Pipeline canvas",
            "width": W,
            "height": H,
            "layout": "none",
            "clipContent": True,
            "fill": solid(BG),
            "children": children,
        }
    ],
    "editorMeta": {"activePageIndex": 0, "preserveAuthoredGeometry": True},
}

out_path = Path(__file__).resolve().parents[2] / "design" / "pipeline-canvas.op"
with open(out_path, "w", encoding="utf-8") as fh:
    json.dump(doc, fh, ensure_ascii=False, indent=2)
    fh.write("\n")
print("children:", len(children))
