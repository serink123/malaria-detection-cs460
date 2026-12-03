"""Rebuild correct YOLO labels from Labels-CSV.csv into labels_fixed/ (the shipped YOLO files are wrong)."""
import csv
import sys
from collections import Counter, defaultdict
from pathlib import Path

from PIL import Image

PROJECT = Path(__file__).resolve().parent.parent
ROOT = PROJECT / "Uganda" / "Thin_Uganda"
CSV_PATH = ROOT / "Labels-CSV.csv"
IMG_DIR = ROOT / "images"
OUT_DIR = ROOT / "labels_fixed"

# Original class IDs. build_dataset.py turns these into the dataset's 4 classes.
CLASSES = {"Trophozoite": 0, "WBC": 1, "Gametocyte": 2, "Parasitized cell": 3, "Artifact": 4}


def main():
    rows_by_image = defaultdict(list)
    with open(CSV_PATH, newline="") as f:
        for row in csv.DictReader(f):
            rows_by_image[row["Image_name"]].append(row)

    missing = [name for name in rows_by_image if not (IMG_DIR / name).exists()]
    if missing:
        sys.exit(f"{len(missing)} photos in the CSV are not in {IMG_DIR}, for example {missing[0]}")

    OUT_DIR.mkdir(exist_ok=True)
    stats, per_class = Counter(), Counter()
    for image in sorted(IMG_DIR.glob("*.jpg")):
        with Image.open(image) as im:
            width, height = im.size
        seen, lines = set(), []
        for row in rows_by_image[image.name]:
            stats["CSV rows"] += 1
            key = (row["xmin"], row["ymin"], row["width"], row["height"], row["Class"])
            if key in seen:
                stats["duplicates removed"] += 1
                continue
            seen.add(key)

            x1, y1 = float(row["xmin"]), float(row["ymin"])
            x2, y2 = x1 + float(row["width"]), y1 + float(row["height"])
            clipped = (max(x1, 0), max(y1, 0), min(x2, width), min(y2, height))  # keep boxes inside the photo
            if clipped != (x1, y1, x2, y2):
                stats["boxes clipped"] += 1
            x1, y1, x2, y2 = clipped

            # YOLO format: class, then box center and size as fractions of the photo size
            cls = row["Class"].strip()
            cx, cy = (x1 + x2) / 2 / width, (y1 + y2) / 2 / height
            w, h = (x2 - x1) / width, (y2 - y1) / height
            lines.append(f"{CLASSES[cls]} {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}")
            per_class[cls] += 1
        (OUT_DIR / f"{image.stem}.txt").write_text("".join(line + "\n" for line in lines))

    print(f"Wrote {sum(per_class.values())} boxes to {OUT_DIR}")
    for name, count in stats.items():
        print(f"  {name}: {count}")
    for cls, class_id in CLASSES.items():
        print(f"  {class_id} {cls}: {per_class[cls]}")


if __name__ == "__main__":
    main()
