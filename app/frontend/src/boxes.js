// Shared helpers for the tool's boxes: { id, classId, confidence, source, edited, x1, y1, x2, y2 },
// with coordinates in image pixels. Pure functions with no DOM use, so they can be tested with `node --test`.
//
// source: "model" (predicted), "user" (drawn in the tool) or "file" (imported).
// edited: true once a person has moved, resized or reclassified a model box.

let nextId = 1;
export const newId = () => nextId++;

/** Id of the box being drawn, before it is added to the image. */
export const DRAFT_BOX_ID = "new";

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Clamp a box to the image and make sure x1 < x2 and y1 < y2. */
export function normalizeBox(b, width, height) {
  return {
    ...b,
    x1: clamp(Math.min(b.x1, b.x2), 0, width),
    x2: clamp(Math.max(b.x1, b.x2), 0, width),
    y1: clamp(Math.min(b.y1, b.y2), 0, height),
    y2: clamp(Math.max(b.y1, b.y2), 0, height),
  };
}

/** Multiply every box's coordinates by (sx, sy), e.g. to move boxes to a resized image. */
export const scaleBoxes = (boxes, sx, sy) =>
  boxes.map((b) => ({ ...b, x1: b.x1 * sx, x2: b.x2 * sx, y1: b.y1 * sy, y2: b.y2 * sy }));

/** A model prediction nobody has changed. Only these show a confidence and are drawn solid. */
export const isRawPrediction = (b) => b.source === "model" && !b.edited;

/** Long description of where a box came from, for the "Selected box" panel. */
export function sourceLabel(b) {
  if (b.source === "model") return b.edited ? "model, edited" : "model";
  if (b.source === "user") return "added by you";
  return "imported";
}

/** Short badge for the box list: the confidence of an untouched prediction, otherwise its origin. */
export function sourceBadge(b) {
  if (isRawPrediction(b) && b.confidence != null) return b.confidence.toFixed(2);
  if (b.source === "user") return "new";
  return b.edited ? "edited" : "file";
}
