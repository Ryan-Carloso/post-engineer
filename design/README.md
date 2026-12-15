# Design files

Design sources live in this folder as plain JSON, so anyone can read the
diff in Git and open the file without an account anywhere.

| File | What it is |
|---|---|
| `pipeline-canvas.op` | OpenPencil design source (JSON, format version 1.1) |
| `pipeline-canvas.png` | Exported preview of the same frame (renders on GitHub, no login) |
| `../scripts/design/generate-pipeline-op.py` | Generator that rebuilds the `.op` from scratch, deterministically |

The pipeline canvas frame was created from scratch for this folder. It is
not an export of any Penpot file: no Penpot account, token or service is
involved in producing or viewing it.

## Open and edit

Install OpenPencil 0.9.3 (desktop for Linux, macOS or Windows from the
project releases page) and open `pipeline-canvas.op`. Editing is local:
no account and no server are required. Pin the app version when editing
shared files, because the format is still pre-1.0 and may change between
releases.

## View without login

- `pipeline-canvas.png` in this folder is the rendered frame. GitHub
  shows it inline, and any browser can open it.
- `pipeline-canvas.op` is readable JSON if you want the raw structure:
  nodes, positions, colours and text, with a normal Git diff per change.

## Regenerate

```bash
python3 scripts/design/generate-pipeline-op.py
```

The generator is deterministic: running it on a clean checkout rewrites
`pipeline-canvas.op` byte for byte.

## Re-export the preview

With the OpenPencil CLI (`op`, same 0.9.3 release) next to the desktop
binary:

```bash
op --port 3107 start --headless --file design/pipeline-canvas.op
op --port 3107 export --item pipeline-canvas --output design/pipeline-canvas.png --format png --scale 2
op --port 3107 stop
```

The CLI looks for the desktop binary at `OPENPENCIL_DESKTOP_BIN` when it
is not installed system-wide.

## Format findings (0.9.3)

- Text nodes with `fit_content` size and auto growth inside auto-layout
  frames did not render in the headless export. This file therefore uses
  absolute positioning (`layout: "none"`) with numeric boxes everywhere,
  which renders exactly as authored.
- Leaf shapes (rectangles, ellipses) can paint over sibling frames
  regardless of sibling order. Keep decorative shapes out of card areas.
- `op design:lint` reports warnings only for this file: explicit text
  heights, sibling height heuristics, and the absolute-positioning info
  note. None of them change the render.
- Sizes map 1:1 to app pixels at scale 1: the frame is 1440x920 logical
  px (a `--scale 2` export is 2880x1840), and each card is 260px wide,
  the app default (`w-65`; saved sizes stay within 200-560 x 90-720).
  Card `x`/`y` in the frame are canvas px, so a card box can be copied
  into the app's `size` as-is.
- Keep photos out of `.op` files when possible. Images are embedded in
  the JSON, so a single large image dominates the file and wrecks the
  diff. This frame has no images.
- The canvas dot grid (gap 18, as in the app) is drawn as individual
  ellipse nodes, which is most of this file's weight (about 0.85 MB).
  That buys a faithful preview; if size ever matters more, drop the
  grid dots below the legend area instead of changing the cards.
