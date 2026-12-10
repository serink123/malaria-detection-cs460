// Conversions between the tool's boxes (pixel x1,y1,x2,y2) and the export formats.
// Pure functions with no DOM use, so they can be tested with `node --test`.
import { newId, normalizeBox, scaleBoxes } from "./boxes.js";

/** Pixel box -> YOLO [cx, cy, w, h], normalized to 0–1. */
export function boxToYolo(b, width, height) {
  return [(b.x1 + b.x2) / 2 / width, (b.y1 + b.y2) / 2 / height, (b.x2 - b.x1) / width, (b.y2 - b.y1) / height];
}

/** YOLO [cx, cy, w, h] (0–1) -> pixel corners { x1, y1, x2, y2 }. */
export function yoloToBox([cx, cy, w, h], width, height) {
  return { x1: (cx - w / 2) * width, y1: (cy - h / 2) * height, x2: (cx + w / 2) * width, y2: (cy + h / 2) * height };
}

/** Boxes from the /api/predict response. */
export function fromPrediction(pred) {
  return pred.boxes.map((b) => ({
    id: newId(),
    classId: b.class_id,
    confidence: b.confidence,
    source: "model",
    edited: false,
    x1: b.x1,
    y1: b.y1,
    x2: b.x2,
    y2: b.y2,
  }));
}

/** YOLO TXT: one `class cx cy w h` line per box, coordinates normalized to 0–1. */
export function toYoloTxt(boxes, width, height) {
  const lines = boxes.map((raw) => {
    const b = normalizeBox(raw, width, height);
    const coords = boxToYolo(b, width, height).map((v) => v.toFixed(6));
    return [b.classId, ...coords].join(" ");
  });
  return lines.length ? lines.join("\n") + "\n" : "";
}

/** Parse YOLO TXT back to pixel boxes. Throws on malformed lines. */
export function parseYoloTxt(text, width, height, numClasses) {
  const boxes = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (!t) return;
    const parts = t.split(/\s+/);
    if (parts.length < 5) throw new Error(`Line ${i + 1}: expected "class cx cy w h", got "${t}"`);
    const cls = Number(parts[0]);
    const yolo = parts.slice(1, 5).map(Number);
    if (!Number.isInteger(cls) || cls < 0 || (numClasses != null && cls >= numClasses)) {
      throw new Error(`Line ${i + 1}: unknown class "${parts[0]}"`);
    }
    if (yolo.some((v) => !Number.isFinite(v))) throw new Error(`Line ${i + 1}: coordinates are not numbers`);
    // A 6th column, if present, is a confidence (Ultralytics save_conf format).
    const conf = parts.length >= 6 && Number.isFinite(Number(parts[5])) ? Number(parts[5]) : null;
    const box = { id: newId(), classId: cls, confidence: conf, source: "file", edited: false, ...yoloToBox(yolo, width, height) };
    boxes.push(normalizeBox(box, width, height));
  });
  return boxes;
}

const round2 = (v) => Math.round(v * 100) / 100;
const round6 = (v) => +v.toFixed(6);

/** JSON export: filename, dimensions, class list, and each box in pixel and YOLO form. */
export function toJson({ filename, width, height, classes, boxes }) {
  return {
    format: "malaria-annotations/v1",
    filename,
    width,
    height,
    classes: classes.map((c) => ({ id: c.id, name: c.name })),
    boxes: boxes.map((raw) => {
      const b = normalizeBox(raw, width, height);
      return {
        class_id: b.classId,
        class_name: classes.find((c) => c.id === b.classId)?.name ?? String(b.classId),
        x1: round2(b.x1),
        y1: round2(b.y1),
        x2: round2(b.x2),
        y2: round2(b.y2),
        yolo: boxToYolo(b, width, height).map(round6),
        confidence: b.confidence ?? null,
        source: b.source,
        edited: !!b.edited,
      };
    }),
  };
}

/** Parse a JSON export. Returns { filename, width, height, boxes }, boxes rescaled to the target image if sizes differ. */
export function parseJson(obj, targetWidth, targetHeight) {
  if (!obj || !Array.isArray(obj.boxes)) throw new Error("Not an annotation JSON file (no boxes list)");
  const sx = targetWidth / (obj.width || targetWidth);
  const sy = targetHeight / (obj.height || targetHeight);
  const boxes = obj.boxes.map((b, i) => {
    const cls = Number(b.class_id);
    if (!Number.isInteger(cls)) throw new Error(`Box ${i + 1}: missing class_id`);
    let corners;
    if ([b.x1, b.y1, b.x2, b.y2].every(Number.isFinite)) {
      [corners] = scaleBoxes([{ x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2 }], sx, sy);
    } else if (Array.isArray(b.yolo) && b.yolo.length === 4) {
      corners = yoloToBox(b.yolo, targetWidth, targetHeight);
    } else {
      throw new Error(`Box ${i + 1}: no coordinates`);
    }
    const box = {
      id: newId(),
      classId: cls,
      confidence: Number.isFinite(b.confidence) ? b.confidence : null,
      source: b.source || "file",
      edited: !!b.edited,
      ...corners,
    };
    return normalizeBox(box, targetWidth, targetHeight);
  });
  return { filename: obj.filename, width: obj.width, height: obj.height, boxes };
}

/** "photo.jpg" -> "photo" */
export const stem = (name) => name.replace(/\.[^./\\]+$/, "");

export const isImageFile = (f) => f.type.startsWith("image/") || /\.(jpe?g|png|bmp|tiff?|webp)$/i.test(f.name);
export const isLabelFile = (f) => /\.(txt|json)$/i.test(f.name);

/**
 * Read a YOLO .txt or JSON export for `image` ({ name, width, height }).
 * Returns { boxes, warnings }; warnings are mismatches worth telling the user about. Throws if unreadable.
 */
export async function readLabelFile(file, image, numClasses) {
  const text = await file.text();
  const warnings = [];
  if (/\.json$/i.test(file.name)) {
    const parsed = parseJson(JSON.parse(text), image.width, image.height);
    if (parsed.filename && parsed.filename !== image.name) {
      warnings.push(`Note: this JSON was made for ${parsed.filename}, not ${image.name}.`);
    }
    if (parsed.width && (parsed.width !== image.width || parsed.height !== image.height)) {
      warnings.push(`Note: JSON image size ${parsed.width}×${parsed.height} differs; boxes were rescaled.`);
    }
    return { boxes: parsed.boxes, warnings };
  }
  if (stem(file.name) !== stem(image.name)) warnings.push(`Note: ${file.name} does not match ${image.name} by name.`);
  return { boxes: parseYoloTxt(text, image.width, image.height, numClasses || undefined), warnings };
}
