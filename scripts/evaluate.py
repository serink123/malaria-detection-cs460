"""Evaluate a trained model on the val or test split and write a report to runs/<name>/."""
import argparse
import csv
import sys
from pathlib import Path

import numpy as np
import torch
from ultralytics import YOLO

PROJECT = Path(__file__).resolve().parent.parent
DATA = PROJECT / "dataset"
IMGSZ = 1024  # the size the model was trained at
NAMES = ["Trophozoite", "WBC", "Parasitized cell", "Artifact"]
CUTOFFS = (0.05, 0.10, 0.15, 0.25)  # confidence cutoffs for the found / false table
MATRIX_CONF = 0.25  # confidence cutoff for the confusion matrix
# A box counts as finding a real object if they overlap by at least this much (IoU)
MATCH_IOU = 0.45
IMAGE_TYPES = {".jpg", ".jpeg", ".png"}


def pick_device():
    """Use the best available hardware: NVIDIA GPU, then Apple Silicon, then CPU."""
    if torch.cuda.is_available():
        return "0"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def iou_matrix(a, b):
    """Overlap (IoU) between every box in a and every box in b."""
    if len(a) == 0 or len(b) == 0:
        return np.zeros((len(a), len(b)))
    x1 = np.maximum(a[:, None, 0], b[None, :, 0])
    y1 = np.maximum(a[:, None, 1], b[None, :, 1])
    x2 = np.minimum(a[:, None, 2], b[None, :, 2])
    y2 = np.minimum(a[:, None, 3], b[None, :, 3])
    intersection = np.clip(x2 - x1, 0, None) * np.clip(y2 - y1, 0, None)
    area_a = (a[:, 2] - a[:, 0]) * (a[:, 3] - a[:, 1])
    area_b = (b[:, 2] - b[:, 0]) * (b[:, 3] - b[:, 1])
    return intersection / (area_a[:, None] + area_b[None, :] - intersection + 1e-9)


def load_labels(label_file, width, height):
    """Read a YOLO label file. Returns the class IDs and the boxes in pixels (x1, y1, x2, y2)."""
    rows = [list(map(float, line.split())) for line in label_file.read_text().splitlines() if line.strip()]
    cls, cx, cy, w, h = np.array(rows).reshape(-1, 5).T
    boxes = np.stack([(cx - w / 2) * width, (cy - h / 2) * height,
                      (cx + w / 2) * width, (cy + h / 2) * height], axis=1)
    return cls.astype(int), boxes


def confusion_matrix(pred_cls, pred_boxes, true_cls, true_boxes):
    """Predicted vs true class counts. Last row = missed objects, last column = false boxes."""
    n = len(NAMES)
    matrix = np.zeros((n + 1, n + 1), int)
    overlap = iou_matrix(true_boxes, pred_boxes)
    pairs = sorted(zip(*np.where(overlap >= MATCH_IOU)), key=lambda pair: -overlap[pair])
    used_true, used_pred = set(), set()
    for t, p in pairs:
        if t in used_true or p in used_pred:
            continue
        used_true.add(t)
        used_pred.add(p)
        matrix[pred_cls[p], true_cls[t]] += 1
    for t in set(range(len(true_cls))) - used_true:
        matrix[n, true_cls[t]] += 1  # missed
    for p in set(range(len(pred_cls))) - used_pred:
        matrix[pred_cls[p], n] += 1  # background
    return matrix


def match_class(c, pred_cls, pred_conf, pred_boxes, true_cls, true_boxes):
    """For each predicted box of class c: (confidence, whether it found a real object)."""
    preds = np.where(pred_cls == c)[0]
    preds = preds[np.argsort(-pred_conf[preds])]
    trues = np.where(true_cls == c)[0]
    overlap = iou_matrix(pred_boxes[preds], true_boxes[trues])
    taken, results = set(), []
    for row, p in enumerate(preds):
        found = False
        for j in np.argsort(-overlap[row]):
            if overlap[row, j] < MATCH_IOU:
                break
            if j not in taken:
                taken.add(j)
                found = True
                break
        results.append((float(pred_conf[p]), found))
    return results


def markdown_table(header, rows):
    """Lines of a Markdown table."""
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    lines += ["| " + " | ".join(str(x) for x in row) + " |" for row in rows]
    return lines


def write_report(out, args, n_photos, box, per_class, photos_with_class, n_objects, matrix, counts):
    """Write eval_<split>.md and eval_<split>_thresholds.csv, and return the report's lines."""
    # Table 1: Ultralytics metrics
    metric_rows = [["**All**", n_photos, int(n_objects.sum()),
                    *(f"{x:.3f}" for x in (box.mp, box.mr, box.map50, box.map))]]
    for c, name in enumerate(NAMES):
        scores = [f"{x:.3f}" for x in per_class[c]] if c in per_class else ["n/a"] * 4
        metric_rows.append([name, photos_with_class[c], n_objects[c], *scores])

    # Table 2: confusion matrix
    matrix_rows = [[name, *row] for name, row in zip(NAMES + ["missed"], matrix)]

    # Table 3: found / false boxes per cutoff
    cutoff_rows = [[name, *(f"{counts[c, t][0]}/{n_objects[c]} found, {counts[c, t][1]} false" for t in CUTOFFS)]
                   for c, name in enumerate(NAMES)]

    report = [f"# Evaluation: `{args.model}` on {args.split} ({n_photos} full photos)", "",
              f"imgsz={IMGSZ}", "",
              "## Ultralytics metrics", ""]
    report += markdown_table(["Class", "Images", "Objects", "Precision", "Recall", "mAP50", "mAP50-95"], metric_rows)
    report += ["", f"## Confusion matrix (conf ≥ {MATRIX_CONF}, IoU ≥ {MATCH_IOU})", "",
               "Rows = predicted, columns = true. *missed* = real object with no box; "
               "*background* = box with no real object.",
               "Use this table, not Ultralytics' confusion_matrix.png in the same folder: that image also counts "
               "near-zero-confidence boxes, which inflates the background column.", ""]
    report += markdown_table(["Predicted \\ True", *NAMES, "background"], matrix_rows)
    report += ["", "## Found / false boxes per confidence cutoff", ""]
    report += markdown_table(["Class", *(f"cutoff {t:.2f}" for t in CUTOFFS)], cutoff_rows)
    (out / f"eval_{args.split}.md").write_text("\n".join(report) + "\n")

    with open(out / f"eval_{args.split}_thresholds.csv", "w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["class", "cutoff", "found", "total", "false"])
        for c, name in enumerate(NAMES):
            for t in CUTOFFS:
                writer.writerow([name, t, counts[c, t][0], n_objects[c], counts[c, t][1]])
    return report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True, help="path to best.pt, relative to the project folder")
    ap.add_argument("--split", default="val", choices=["val", "test"])
    ap.add_argument("--device", default=None, help="mps, cpu or a GPU number; default: picked automatically")
    ap.add_argument("--name", required=True, help="output folder under runs/")
    args = ap.parse_args()
    device = args.device or pick_device()
    model_path = Path(args.model)
    if not model_path.is_absolute():
        model_path = PROJECT / model_path

    model = YOLO(str(model_path))
    model_names = [model.names[i] for i in sorted(model.names)]
    if model_names != NAMES:
        sys.exit(f"Class mismatch: the model has {model_names}, this script expects {NAMES}.")
    out = PROJECT / "runs" / args.name
    out.mkdir(parents=True, exist_ok=True)
    n = len(NAMES)

    # 1. Standard metrics from Ultralytics
    box = model.val(data=str(DATA / "data.yaml"), split=args.split, imgsz=IMGSZ, batch=8,
                    device=device, project=str(PROJECT / "runs"), name=args.name,
                    exist_ok=True, verbose=False).box
    per_class = {int(c): (box.p[i], box.r[i], box.ap50[i], box.ap[i]) for i, c in enumerate(box.ap_class_index)}

    # 2. Match predicted boxes to real objects on every photo
    images = sorted(p for p in (DATA / "images" / args.split).iterdir() if p.suffix.lower() in IMAGE_TYPES)
    matrix = np.zeros((n + 1, n + 1), int)
    hits = {c: [] for c in range(n)}
    n_objects = np.zeros(n, int)  # real objects per class
    photos_with_class = np.zeros(n, int)
    for image in images:
        # iou=0.7 is the overlap setting Ultralytics' own evaluation uses to merge duplicate boxes
        pred = model.predict(str(image), imgsz=IMGSZ, conf=min(CUTOFFS), iou=0.7, device=device, verbose=False)[0]
        height, width = pred.orig_shape
        pred_boxes = pred.boxes.xyxy.cpu().numpy()
        pred_cls = pred.boxes.cls.cpu().numpy().astype(int)
        pred_conf = pred.boxes.conf.cpu().numpy()
        true_cls, true_boxes = load_labels(DATA / "labels" / args.split / f"{image.stem}.txt", width, height)

        confident = pred_conf >= MATRIX_CONF
        matrix += confusion_matrix(pred_cls[confident], pred_boxes[confident], true_cls, true_boxes)
        for c in range(n):
            n_objects[c] += int((true_cls == c).sum())
            photos_with_class[c] += int((true_cls == c).any())
            hits[c] += match_class(c, pred_cls, pred_conf, pred_boxes, true_cls, true_boxes)

    # 3. Found / false boxes for each class at each cutoff
    counts = {}
    for c in range(n):
        conf_found = np.array(hits[c]).reshape(-1, 2)
        for cutoff in CUTOFFS:
            kept = conf_found[conf_found[:, 0] >= cutoff]
            found = int(kept[:, 1].sum())
            counts[c, cutoff] = (found, len(kept) - found)

    # 4. Write the report
    report = write_report(out, args, len(images), box, per_class, photos_with_class, n_objects, matrix, counts)
    print("\n".join(report))
    print(f"\nWrote {out / f'eval_{args.split}.md'}")


if __name__ == "__main__":
    main()
