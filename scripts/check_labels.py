"""Draw the rebuilt labels on a sample of photos into label_check/ to check them by eye."""
import argparse
import random
import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

PROJECT = Path(__file__).resolve().parent.parent
ROOT = PROJECT / "Uganda" / "Thin_Uganda"
IMG_DIR = ROOT / "images"
LBL_DIR = ROOT / "labels_fixed"
OUT_DIR = ROOT / "label_check"

NAMES = ["Trophozoite", "WBC", "Gametocyte", "Parasitized cell", "Artifact"]
COLORS = ["#ff1f1f", "#1f6bff", "#ff00ff", "#00c853", "#ffb300"]
RARE = ["WBC", "Gametocyte"]
N_RARE = 4


def class_ids(label_file):
    """The set of class IDs (as text) that appear in a YOLO label file."""
    return {line.split()[0] for line in label_file.read_text().splitlines() if line.strip()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=18, help="photos to sample, split evenly across resolutions")
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    images = sorted(IMG_DIR.glob("*.jpg"))
    rng = random.Random(args.seed)

    # The same number of photos from each resolution (each camera).
    by_size = {}
    for p in images:
        with Image.open(p) as im:
            by_size.setdefault(im.size, []).append(p)
    per_size = args.n // len(by_size)
    sample = []
    for group in by_size.values():
        sample += rng.sample(group, min(per_size, len(group)))

    # Plus a few photos containing rare classes.
    rare_ids = {str(NAMES.index(name)) for name in RARE}
    rare = [p for p in images if p not in sample and class_ids(LBL_DIR / f"{p.stem}.txt") & rare_ids]
    sample += rng.sample(rare, min(N_RARE, len(rare)))

    if OUT_DIR.exists():
        print(f"Deleting the old overlays in {OUT_DIR}.")
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir()
    for p in sample:
        im = Image.open(p).convert("RGB")
        W, H = im.size
        draw = ImageDraw.Draw(im)
        lw = max(2, W // 600)
        font = ImageFont.load_default(size=max(14, W // 90))
        lines = (LBL_DIR / (p.stem + ".txt")).read_text().splitlines()
        for line in lines:
            c, cx, cy, bw, bh = line.split()
            c = int(c)
            cx, cy, bw, bh = float(cx) * W, float(cy) * H, float(bw) * W, float(bh) * H
            x1, y1, x2, y2 = cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2
            draw.rectangle([x1, y1, x2, y2], outline=COLORS[c], width=lw)
            draw.text((x1, max(0, y1 - font.size - 2)), NAMES[c], fill=COLORS[c], font=font)
        # Downscale for quick viewing.
        im.thumbnail((1600, 1600))
        im.save(OUT_DIR / f"{p.stem}_{W}x{H}_{len(lines)}boxes.jpg", quality=90)
    print(f"Saved {len(sample)} overlays to {OUT_DIR}")
    print("Legend: " + ", ".join(f"{n}={c}" for n, c in zip(NAMES, COLORS)))


if __name__ == "__main__":
    main()
