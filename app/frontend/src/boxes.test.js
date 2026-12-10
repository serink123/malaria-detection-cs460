// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { clamp, isRawPrediction, normalizeBox, scaleBoxes, sourceBadge, sourceLabel } from "./boxes.js";
import { boxToYolo, readLabelFile, yoloToBox } from "./formats.js";

test("clamp keeps values in range", () => {
  assert.equal(clamp(-1, 0, 10), 0);
  assert.equal(clamp(11, 0, 10), 10);
  assert.equal(clamp(5, 0, 10), 5);
});

test("normalizeBox orders corners and clamps to the image", () => {
  assert.deepEqual(normalizeBox({ x1: 50, y1: 40, x2: -5, y2: 120 }, 100, 100), { x1: 0, y1: 40, x2: 50, y2: 100 });
});

test("scaleBoxes multiplies coordinates and keeps other fields", () => {
  const [b] = scaleBoxes([{ id: 7, x1: 1, y1: 2, x2: 3, y2: 4 }], 2, 10);
  assert.deepEqual(b, { id: 7, x1: 2, y1: 20, x2: 6, y2: 40 });
});

test("YOLO helpers are inverses", () => {
  const box = { x1: 10, y1: 20, x2: 110, y2: 70 };
  const back = yoloToBox(boxToYolo(box, 400, 300), 400, 300);
  for (const k of ["x1", "y1", "x2", "y2"]) assert.ok(Math.abs(back[k] - box[k]) < 1e-9, k);
});

test("source labels and badges agree on what a raw prediction is", () => {
  const raw = { source: "model", edited: false, confidence: 0.876 };
  const edited = { ...raw, edited: true };
  const drawn = { source: "user", edited: false, confidence: null };
  const imported = { source: "file", edited: false, confidence: 0.5 };
  assert.equal(isRawPrediction(raw), true);
  assert.equal(isRawPrediction(edited), false);
  assert.deepEqual([raw, edited, drawn, imported].map(sourceLabel), ["model", "model, edited", "added by you", "imported"]);
  assert.deepEqual([raw, edited, drawn, imported].map(sourceBadge), ["0.88", "edited", "new", "file"]);
});

const fakeFile = (name, text) => ({ name, text: async () => text });

test("readLabelFile reads YOLO TXT and warns on a name mismatch", async () => {
  const image = { name: "a.jpg", width: 100, height: 100 };
  const { boxes, warnings } = await readLabelFile(fakeFile("b.txt", "1 0.5 0.5 0.2 0.2\n"), image, 4);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].classId, 1);
  assert.equal(warnings.length, 1);
});

test("readLabelFile reads JSON and warns when it was made for another image size", async () => {
  const image = { name: "a.jpg", width: 200, height: 200 };
  const json = JSON.stringify({ filename: "a.jpg", width: 100, height: 100, boxes: [{ class_id: 0, x1: 10, y1: 10, x2: 20, y2: 20 }] });
  const { boxes, warnings } = await readLabelFile(fakeFile("a.json", json), image, 4);
  assert.deepEqual([boxes[0].x1, boxes[0].x2], [20, 40]);
  assert.equal(warnings.length, 1);
});
