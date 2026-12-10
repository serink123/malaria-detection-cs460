"""Phase 2 backend: serves the Phase 1 YOLO model to the annotation tool.

Run from the project folder:
    uvicorn app.backend.main:app --port 8000

Endpoints
    GET  /api/classes   class IDs, names, colours and suggested confidence cutoffs
    POST /api/predict   multipart image -> image size + predicted boxes (pixel coords)

If app/frontend/dist exists (after `npm run build`), the tool itself is served at /.
"""

from __future__ import annotations

import io
import os
import threading
from functools import lru_cache
from pathlib import Path

import torch
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps, UnidentifiedImageError
from ultralytics import YOLO

ROOT = Path(__file__).resolve().parents[2]
MODEL_PATH = Path(os.environ.get("MALARIA_MODEL", ROOT / "runs/baseline/weights/best.pt"))
FRONTEND_DIST = ROOT / "app/frontend/dist"

IMGSZ = 1024  # the size the model was trained at; always predict on the full photo
MIN_CONF = 0.01  # floor sent to the model; the UI filters per class above this
MAX_DET = 1000

# Suggested starting cutoffs from plan/phase1_results.md (favour recall).
DEFAULT_CUTOFFS = {0: 0.05, 1: 0.15, 2: 0.25, 3: 0.10}
# Okabe-Ito palette: distinguishable with the common forms of colour blindness.
COLORS = {0: "#d55e00", 1: "#0072b2", 2: "#009e73", 3: "#e69f00"}


def pick_device() -> str:
    if os.environ.get("MALARIA_DEVICE"):
        return os.environ["MALARIA_DEVICE"]
    if torch.cuda.is_available():
        return "0"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


@lru_cache(maxsize=1)
def get_model() -> YOLO:
    if not MODEL_PATH.exists():
        raise RuntimeError(f"Model not found: {MODEL_PATH}")
    return YOLO(str(MODEL_PATH))


def load_image(data: bytes) -> Image.Image:
    """Decode an upload the same way the browser displays it (EXIF rotation applied)."""
    try:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img)
        return img.convert("RGB")
    except (UnidentifiedImageError, OSError) as e:
        raise HTTPException(status_code=400, detail="Not a readable image file.") from e


_predict_lock = threading.Lock()


def predict_image(img: Image.Image) -> list[dict]:
    model = get_model()
    with _predict_lock:  # one model, shared across request threads
        result = model.predict(
            img, imgsz=IMGSZ, conf=MIN_CONF, max_det=MAX_DET, device=pick_device(), verbose=False
        )[0]
    w, h = img.size
    boxes = []
    for (x1, y1, x2, y2), conf, cls in zip(
        result.boxes.xyxy.tolist(), result.boxes.conf.tolist(), result.boxes.cls.tolist()
    ):
        boxes.append(
            {
                "class_id": int(cls),
                "confidence": round(float(conf), 4),
                "x1": round(max(0.0, min(w, x1)), 1),
                "y1": round(max(0.0, min(h, y1)), 1),
                "x2": round(max(0.0, min(w, x2)), 1),
                "y2": round(max(0.0, min(h, y2)), 1),
            }
        )
    return boxes


app = FastAPI(title="MALIS")


@app.get("/api/health")
def health():
    return {"ok": True, "model": MODEL_PATH.name, "device": pick_device()}


@app.get("/api/classes")
def classes():
    names = get_model().names
    return {
        "classes": [
            {
                "id": int(i),
                "name": name,
                "color": COLORS.get(int(i), "#999999"),
                "default_cutoff": DEFAULT_CUTOFFS.get(int(i), 0.25),
            }
            for i, name in sorted(names.items())
        ],
        "min_conf": MIN_CONF,
    }


@app.post("/api/predict")
def predict(file: UploadFile = File(...)):
    # Plain `def`: FastAPI runs it in a worker thread, so inference doesn't block the server.
    img = load_image(file.file.read())
    boxes = predict_image(img)
    return {
        "filename": file.filename,
        "width": img.width,
        "height": img.height,
        "boxes": boxes,
    }


if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")
