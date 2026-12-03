"""Build dataset/ and dataset/data.yaml from the splits, with 4 classes."""
import os
import shutil
from collections import Counter
from pathlib import Path

PROJECT = Path(__file__).resolve().parent.parent
SRC = PROJECT / "Uganda" / "Thin_Uganda"
SPLITS = PROJECT / "splits"
OUT = PROJECT / "dataset"

# The dataset's 4 classes
NAMES = ["Trophozoite", "WBC", "Parasitized cell", "Artifact"]
REMAP = {0: 0, 1: 1, 3: 2, 4: 3}  # class ID in labels_fixed/ -> class ID in the dataset


def main():
    if OUT.exists():
        print(f"Deleting the existing {OUT} and building it again from the splits.")
        shutil.rmtree(OUT)
    totals = {}
    dropped = 0
    for split in ("train", "val", "test"):
        img_out = OUT / "images" / split
        lbl_out = OUT / "labels" / split
        img_out.mkdir(parents=True)
        lbl_out.mkdir(parents=True)
        cls = Counter()
        photos = [p.strip() for p in (SPLITS / f"{split}.txt").read_text().splitlines() if p.strip()]
        for photo in photos:
            src_img = SRC / "images" / photo
            try:
                os.link(src_img, img_out / photo)  # a hard link: no extra disk space
            except OSError:
                shutil.copy2(src_img, img_out / photo)
            lines = []
            for line in (SRC / "labels_fixed" / f"{Path(photo).stem}.txt").read_text().splitlines():
                if not line.strip():
                    continue
                c, *box = line.split()
                new = REMAP.get(int(c))
                if new is None:
                    dropped += 1
                    continue
                lines.append(" ".join([str(new), *box]))
                cls[new] += 1
            (lbl_out / f"{Path(photo).stem}.txt").write_text("\n".join(lines) + ("\n" if lines else ""))
        totals[split] = (len(photos), cls)

    yaml = [f"path: {OUT}", "train: images/train", "val: images/val", "test: images/test", "", "names:"]
    yaml += [f"  {i}: {n}" for i, n in enumerate(NAMES)]
    (OUT / "data.yaml").write_text("\n".join(yaml) + "\n")

    print(f"Built {OUT}  (boxes dropped: {dropped}; classes: {NAMES})")
    print(f"{'split':6s} {'images':>6s}  " + "  ".join(f"{n:>16s}" for n in NAMES))
    for split, (n, cls) in totals.items():
        print(f"{split:6s} {n:>6d}  " + "  ".join(f"{cls[i]:>16d}" for i in range(len(NAMES))))
    print(f"\nWrote {OUT / 'data.yaml'}")


if __name__ == "__main__":
    main()
