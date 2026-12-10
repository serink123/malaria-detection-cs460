# Malaria Parasite Detection (Uganda Thin Smears)

A YOLO model that finds malaria-related objects in microscope photos of thin blood smears.

> This is a research experiment, not a medical tool. Its predictions must be checked by a person.

## See it in action

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/serink123/malaria-detection-cs460/blob/main/colab_demo.ipynb)

The notebook loads the trained model, shows the test-set scores and draws its predictions on 6 sample photos,
next to the microscopists' labels. In Colab, choose **Runtime → Run all** (about 2 minutes, no GPU needed, no retraining).

## MALIS annotation tool (Phase 2)

A web app where a researcher opens microscope photos, sees the model's boxes, corrects them and exports
the result as YOLO TXT or JSON. Needs Python (set up as in "Train it yourself", step 1) and Node.js 20 or newer.

```bash
source .venv/bin/activate
pip install -r requirements.txt
cd app/frontend && npm install && npm run build && cd ../..   # once, builds the web page
uvicorn app.backend.main:app --port 8000
```

Then open <http://localhost:8000> and drop one or more photos onto the page.

- **Boxes:** the model's boxes appear with class names and confidence. Each class has a confidence cutoff slider;
  boxes below it are hidden (press `H` to show all). Defaults favour recall, so expect extra Trophozoite and Artifact boxes to delete.
- **Editing:** click a box to select it, drag to move, drag a handle to resize, `1`–`4` to change class, `Del` to delete.
  `N` draws a new box, `V` goes back to selecting. `⌘Z` / `⇧⌘Z` undo and redo. Scroll to zoom; drag empty space or hold `Space` to pan.
  Boxes you add or change are always kept, whatever the cutoff.
- **Export:** *Export YOLO TXT* saves `<photo name>.txt` with the class IDs below, the same format as `dataset/labels/`.
  *Export JSON* also stores the file name, image size, class names, pixel boxes and confidences.
  Exports contain exactly the boxes on screen.
- **Reopening:** *Import labels…* loads a TXT or JSON export back onto a photo. Edits are also autosaved in the browser,
  so reopening the same photo later restores them (*Re-run model* starts again from fresh predictions).

- **Display (screen only, exports unchanged):** brightness, contrast, gamma, saturation; *Stain* view (`S`)
  that keeps only the purple stain of parasite chromatin; contrast-limited histogram equalization; sharpening;
  cell-edge overlay (`E`); and a heatmap of where the model sees objects, including predictions below the cutoff (`M`).
  Clicking a box in the list flies the camera to it.

### Computer graphics in the viewer

The viewer is drawn with Three.js and custom GLSL shaders ([app/frontend/src/gl/](app/frontend/src/gl/)).

| Concept | Where |
|---|---|
| Scene, orthographic camera, rendering on demand | `GLViewer.js`: one world unit = one image pixel; zoom and pan move the camera |
| Transformations | screen ↔ image through the camera matrices (`unproject` / `project`); zoom about the cursor |
| Textures | photo as a mipmapped texture; nearest-neighbour sampling in the shader above 200 % zoom to show true pixels |
| Shaders | `shaders.js`: brightness/contrast/gamma, grayscale, colour deconvolution, colour map, edge and heat overlays |
| Geometry, instancing | every box outline is one instance of a ring mesh, drawn in one call; the vertex shader keeps lines a constant width on screen |
| Multi-pass rendering | render-to-texture: separable Gaussian blur (horizontal, then vertical) → unsharp mask, and Sobel edges |
| Picking | colour-ID picking: boxes and handles drawn with their ID as colour into a 1×1 render target under the cursor |
| Colour | optical density and Beer–Lambert stain separation with per-photo stain colours (`imageAnalysis.js`); contrast-limited histogram equalization; Okabe–Ito colour-blind-safe class colours; *inferno* colour map |
| Information visualization | heatmap: one Gaussian per prediction, weighted by confidence, summed with additive blending into a half-float target |
| Animation | eased camera fly-to (centre linear, zoom geometric) |

For development, run `npm run dev` in `app/frontend` (page on port 5173, with hot reload) next to the uvicorn server.
Tests: `npm test` in `app/frontend` (export/import conversions, equalization and stain estimation), and
`python scripts/test_annotation_tool.py --n 20` (checks the server's boxes on 20 test photos; needs `dataset/`).

## Data used

The model was trained on the **Uganda thin-smear images** (`Thin_Uganda`) from the
[Lacuna Malaria Datasets](https://dataverse.harvard.edu/dataset.xhtml?persistentId=doi:10.7910/DVN/VEADSE)
by the Makerere AI Lab (Makerere University), published on Harvard Dataverse under CC BY 4.0
(DOI [10.7910/DVN/VEADSE](https://doi.org/10.7910/DVN/VEADSE)). The 1,003 photos were taken with smartphones
on a microscope at Kiruddu National Referral Hospital and labelled by the hospital's microscopists.
See `DATASHEET_FOR_MALARIA_DATASETS-UGANDA.pdf`.

The Lacuna collection has four parts. Only the first one is used:

| Part | Smear | Used? |
|---|---|---|
| `Thin_Uganda` | thin | **Yes** |
| `Thick_Ghana` | thick | No |
| `Thin_Images_Ghana` | thin | No |

There are no thick-smear images from Uganda. The other two parts were left out for these reasons:

- **Thick smears (Ghana) are a different kind of slide.** A thick smear is a thick drop of blood in which
  the red cells are destroyed (lysed) on purpose, so parasites and white cells lie on an open background.
  There are no intact red cells, so the main class here, *Parasitized cell* (a red cell with a parasite inside),
  cannot exist in those images. Mixing the two would teach the model two incompatible pictures of
  "what a parasite looks like". Thick smears would need their own model.
- **Thin smears (Ghana) are labelled differently.** Their boxes go around the parasite only, not around the
  whole infected cell as in the Uganda labels, so the two sets of labels disagree. Their gametocyte labels
  also looked unreliable.

## What the model detects

| ID | Class |
|---|---|
| 0 | Trophozoite |
| 1 | WBC (white blood cell) |
| 2 | Parasitized cell |
| 3 | Artifact |

Test-set result: **mAP50 0.494**. It works well on Parasitized cell and reasonably on WBC, but it often misses Trophozoite and Artifact. Per-class scores are in `runs/baseline_test/eval_test.md`.

## Use the trained model

The final model is `runs/baseline/weights/best.pt`.

```python
from ultralytics import YOLO

model = YOLO("runs/baseline/weights/best.pt")
results = model.predict("my_photo.jpg", imgsz=1024, conf=0.25)
```

Always use `imgsz=1024` (the size it was trained at) and pass the whole photo, without cutting it into tiles.

## Folder guide

```
Uganda/Thin_Uganda/       original data
  images/                   1,003 photos
  Labels-CSV.csv            original boxes (pixel coordinates)
  labels_fixed/             corrected labels, original 5 class IDs (made by rebuild_labels.py)
  label_check/              about 20 photos with boxes drawn on (made by check_labels.py)
splits/                   which photos are in train / val / test (made by split_dataset.py)
dataset/                  the YOLO-ready dataset used for training, 4 class IDs (made by build_dataset.py)
scripts/                  all code (see "Train it yourself" for the order)
samples/                  6 test photos with labels, used by colab_demo.ipynb
colab_demo.ipynb          shows the results and predictions in Google Colab, without retraining
app/backend/main.py       annotation tool server (FastAPI, runs the model)
app/frontend/             annotation tool web page (React + Three.js)
runs/
  baseline/weights/best.pt  the final model
  baseline_test/            final test-set report (eval_test.md)
```

`Uganda/` and `dataset/` are not in the repo. You create them in "Train it yourself" below.

## Train it yourself

### 1. Set up Python

Python 3.13 was used. Other recent versions should work.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Get the data

Download `Thin_Uganda.rar` (about 730 MB) from the
[Lacuna Malaria Datasets page](https://dataverse.harvard.edu/dataset.xhtml?persistentId=doi:10.7910/DVN/VEADSE)
and extract it into `Uganda/`. The photos are too large for this repository. They must end up here:

```
Uganda/Thin_Uganda/images/*.jpg
Uganda/Thin_Uganda/Labels-CSV.csv
```

### 3. Prepare the dataset

Run these in order from the project folder:

```bash
python scripts/rebuild_labels.py   # fix the labels (the original YOLO files are wrong)
python scripts/check_labels.py     # optional: draw boxes on about 20 photos to check them by eye
python scripts/split_dataset.py    # optional: split photos by session; the result is already saved in splits/
python scripts/build_dataset.py    # build dataset/ and dataset/data.yaml
```

- Always run `build_dataset.py` on a new computer. It writes your own folder path into `dataset/data.yaml`, and training fails without it.
- `build_dataset.py` deletes and rebuilds `dataset/` every time, so don't keep your own files in there.
- `labels_fixed/` keeps the original 5 class IDs. `build_dataset.py` turns them into the 4 classes listed at the top.

### 4. Train

```bash
yolo detect train model=yolo11n.pt data=dataset/data.yaml epochs=50 imgsz=1024 batch=8 device=mps seed=0 name=baseline project=runs
```

- `device=mps` is for Apple Silicon Macs. Use `device=0` for an NVIDIA GPU or `device=cpu` otherwise (CPU is very slow).
- `yolo11n.pt` (the starting model) downloads automatically the first time.
- Results are saved to `runs/baseline/`. If that folder already exists, Ultralytics names the new one `baseline2`.
- Expect a test mAP50 close to 0.49. It won't match exactly, because GPU training varies a little between runs.

### 5. Evaluate

```bash
python scripts/evaluate.py --model runs/baseline/weights/best.pt --split test --name baseline_test
```

It picks the device (NVIDIA GPU, Apple Silicon or CPU) automatically. Add `--device cpu` to force CPU.

This writes `runs/baseline_test/eval_test.md` with per-class scores and a table that helps you choose confidence cutoffs.
