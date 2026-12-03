# Evaluation: `runs/baseline/weights/best.pt` on test (157 full photos)

imgsz=1024

## Ultralytics metrics

| Class | Images | Objects | Precision | Recall | mAP50 | mAP50-95 |
|---|---|---|---|---|---|---|
| **All** | 157 | 967 | 0.480 | 0.557 | 0.494 | 0.275 |
| Trophozoite | 28 | 37 | 0.343 | 0.135 | 0.153 | 0.046 |
| WBC | 32 | 40 | 0.612 | 0.725 | 0.692 | 0.412 |
| Parasitized cell | 153 | 740 | 0.654 | 0.962 | 0.872 | 0.545 |
| Artifact | 85 | 150 | 0.310 | 0.407 | 0.259 | 0.098 |

## Confusion matrix (conf ≥ 0.25, IoU ≥ 0.45)

Rows = predicted, columns = true. *missed* = real object with no box; *background* = box with no real object.
Use this table, not Ultralytics' confusion_matrix.png in the same folder: that image also counts near-zero-confidence boxes, which inflates the background column.

| Predicted \ True | Trophozoite | WBC | Parasitized cell | Artifact | background |
|---|---|---|---|---|---|
| Trophozoite | 0 | 0 | 0 | 0 | 0 |
| WBC | 0 | 23 | 0 | 2 | 11 |
| Parasitized cell | 0 | 0 | 692 | 1 | 291 |
| Artifact | 0 | 1 | 0 | 34 | 40 |
| missed | 37 | 16 | 48 | 113 | 0 |

## Found / false boxes per confidence cutoff

| Class | cutoff 0.05 | cutoff 0.10 | cutoff 0.15 | cutoff 0.25 |
|---|---|---|---|---|
| Trophozoite | 11/37 found, 58 false | 6/37 found, 11 false | 1/37 found, 3 false | 0/37 found, 0 false |
| WBC | 32/40 found, 59 false | 30/40 found, 31 false | 26/40 found, 22 false | 23/40 found, 13 false |
| Parasitized cell | 719/740 found, 581 false | 713/740 found, 444 false | 710/740 found, 379 false | 692/740 found, 292 false |
| Artifact | 84/150 found, 396 false | 66/150 found, 170 false | 53/150 found, 104 false | 34/150 found, 41 false |
