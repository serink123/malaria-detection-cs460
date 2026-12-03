# Malaria Parasite Detection (Uganda Thin Smears)

A YOLO model that finds malaria-related objects in microscope photos of thin blood smears.

> This is a research experiment, not a medical tool. Its predictions must be checked by a person.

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

The photos come from the Lacuna Malaria dataset (Uganda, thin smears); see `DATASHEET_FOR_MALARIA_DATASETS-UGANDA.pdf`.
They are too large for this repository. Put them here:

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
