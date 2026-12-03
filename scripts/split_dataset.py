"""Split photos into train/val/test by capture session, so photos of one slide stay in one split."""
import csv
import random
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image

PROJECT = Path(__file__).resolve().parent.parent
ROOT = PROJECT / "Uganda" / "Thin_Uganda"
IMG_DIR = ROOT / "images"
LBL_DIR = ROOT / "labels_fixed"
OUT_DIR = PROJECT / "splits"

GAP_MIN = 30  # a gap of more than 30 minutes between photos starts a new session
TARGET = {"train": 0.70, "val": 0.15, "test": 0.15}
NAMES = ["Trophozoite", "WBC", "Gametocyte", "Parasitized cell", "Artifact"]
BALANCE_CLASSES = [0, 1, 3, 4]  # classes to spread evenly across splits
MAIN_WIDTHS = {1920, 4032}  # val and test must contain photos of both main sizes
SEED, TRIALS = 0, 200_000


def start_time(photo):
    """When a photo was taken, in UTC. File names are capture times in milliseconds."""
    return datetime.fromtimestamp(int(photo.stem) / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M")


def load_sessions():
    """Group photos into capture sessions and count each session's classes and photo sizes."""
    photos = sorted(IMG_DIR.glob("*.jpg"), key=lambda p: int(p.stem))
    groups = [[photos[0]]]
    for prev, photo in zip(photos, photos[1:]):
        if (int(photo.stem) - int(prev.stem)) / 60_000 > GAP_MIN:
            groups.append([])
        groups[-1].append(photo)

    sessions = []
    for group in groups:
        classes, sizes = Counter(), Counter()
        for photo in group:
            with Image.open(photo) as im:
                sizes[im.size] += 1
            for line in (LBL_DIR / f"{photo.stem}.txt").read_text().splitlines():
                if line.strip():
                    classes[int(line.split()[0])] += 1
        sessions.append({"photos": group, "classes": classes, "sizes": sizes})
    return sessions


def score(assignment, sessions, totals):
    """Penalty for how far a split is from the 70/15/15 target. The script keeps the lowest."""
    penalty = 0.0
    for split, target in TARGET.items():
        members = [s for s, a in zip(sessions, assignment) if a == split]
        n_photos = sum(len(s["photos"]) for s in members)
        penalty += 3 * abs(n_photos / totals["photos"] - target)
        classes, widths = Counter(), set()
        for s in members:
            classes.update(s["classes"])
            widths.update(width for width, height in s["sizes"])
        for c in BALANCE_CLASSES:
            penalty += abs(classes[c] / totals["classes"][c] - target)
        if split != "train" and not MAIN_WIDTHS <= widths:
            penalty += 10
    return penalty


def main():
    sessions = load_sessions()
    totals = {"photos": sum(len(s["photos"]) for s in sessions),
              "classes": sum((s["classes"] for s in sessions), Counter())}

    # Try many random splits and keep the one with the lowest penalty.
    rng = random.Random(SEED)
    splits = list(TARGET)
    best, best_penalty = None, float("inf")
    for _ in range(TRIALS):
        assignment = [rng.choices(splits, weights=TARGET.values())[0] for _ in sessions]
        penalty = score(assignment, sessions, totals)
        if penalty < best_penalty:
            best, best_penalty = assignment, penalty

    OUT_DIR.mkdir(exist_ok=True)
    with open(OUT_DIR / "sessions.csv", "w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["session", "split", "start_utc", "n_images", "resolutions", *NAMES])
        for i, (session, split) in enumerate(zip(sessions, best)):
            sizes = ";".join(f"{w}x{h}:{n}" for (w, h), n in session["sizes"].items())
            classes = [session["classes"][c] for c in range(len(NAMES))]
            writer.writerow([i, split, start_time(session["photos"][0]), len(session["photos"]), sizes, *classes])

    print(f"{len(sessions)} sessions, best penalty {best_penalty:.3f}")
    for split in splits:
        members = [s for s, a in zip(sessions, best) if a == split]
        photos = [photo.name for s in members for photo in s["photos"]]
        (OUT_DIR / f"{split}.txt").write_text("".join(name + "\n" for name in photos))
        classes = sum((s["classes"] for s in members), Counter())
        counts = ", ".join(f"{NAMES[c]} {classes[c]}" for c in range(len(NAMES)))
        print(f"  {split}: {len(members)} sessions, {len(photos)} photos ({counts})")
    print(f"Wrote train.txt, val.txt, test.txt and sessions.csv to {OUT_DIR}")


if __name__ == "__main__":
    main()
