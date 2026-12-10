// Run with: npm test   (node's built-in test runner, no extra packages)
import { test } from "node:test";
import assert from "node:assert/strict";
import { toYoloTxt, parseYoloTxt, toJson, parseJson, stem } from "./formats.js";
import { normalizeBox } from "./boxes.js";

const W = 4032;
const H = 3016;
const classes = [
  { id: 0, name: "Trophozoite" },
  { id: 1, name: "WBC" },
  { id: 2, name: "Parasitized cell" },
  { id: 3, name: "Artifact" },
];
const boxes = [
  { id: 1, classId: 2, confidence: 0.91, source: "model", edited: false, x1: 100.5, y1: 200.25, x2: 340.75, y2: 455 },
  { id: 2, classId: 0, confidence: null, source: "user", edited: false, x1: 3900, y1: 2900, x2: 4032, y2: 3016 },
  { id: 3, classId: 3, confidence: 0.12, source: "model", edited: true, x1: 0, y1: 0, x2: 12, y2: 9 },
];

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test("YOLO TXT round trip keeps boxes within 0.01 px", () => {
  const txt = toYoloTxt(boxes, W, H);
  assert.equal(txt.trim().split("\n").length, 3);
  const back = parseYoloTxt(txt, W, H, 4);
  assert.equal(back.length, boxes.length);
  back.forEach((b, i) => {
    assert.equal(b.classId, boxes[i].classId);
    for (const k of ["x1", "y1", "x2", "y2"]) close(b[k], boxes[i][k], 0.01, `box ${i} ${k}`);
  });
});

test("YOLO TXT uses normalized cx cy w h", () => {
  const txt = toYoloTxt([{ classId: 1, x1: 0, y1: 0, x2: W / 2, y2: H / 4 }], W, H);
  assert.equal(txt, "1 0.250000 0.125000 0.500000 0.250000\n");
});

test("empty image exports an empty TXT", () => {
  assert.equal(toYoloTxt([], W, H), "");
  assert.deepEqual(parseYoloTxt("", W, H, 4), []);
});

test("YOLO parser rejects bad lines", () => {
  assert.throws(() => parseYoloTxt("7 0.5 0.5 0.1 0.1", W, H, 4), /unknown class/);
  assert.throws(() => parseYoloTxt("1 0.5 0.5", W, H, 4), /expected/);
  assert.throws(() => parseYoloTxt("1 a b c d", W, H, 4), /not numbers/);
});

test("JSON round trip keeps class, coords, confidence and source", () => {
  const json = JSON.parse(JSON.stringify(toJson({ filename: "a.jpg", width: W, height: H, classes, boxes })));
  assert.equal(json.filename, "a.jpg");
  assert.equal(json.boxes[0].class_name, "Parasitized cell");
  const back = parseJson(json, W, H);
  back.boxes.forEach((b, i) => {
    assert.equal(b.classId, boxes[i].classId);
    assert.equal(b.confidence, boxes[i].confidence);
    assert.equal(b.source, boxes[i].source);
    assert.equal(b.edited, boxes[i].edited);
    for (const k of ["x1", "y1", "x2", "y2"]) close(b[k], boxes[i][k], 0.006, `box ${i} ${k}`);
  });
});

test("JSON and TXT exports describe the same boxes", () => {
  const json = toJson({ filename: "a.jpg", width: W, height: H, classes, boxes });
  const lines = toYoloTxt(boxes, W, H).trim().split("\n");
  json.boxes.forEach((b, i) => {
    const parts = lines[i].split(" ").map(Number);
    assert.equal(parts[0], b.class_id);
    b.yolo.forEach((v, j) => close(v, parts[j + 1], 1e-6, `box ${i} yolo ${j}`));
  });
});

test("normalizeBox fixes inverted and out-of-image boxes", () => {
  assert.deepEqual(normalizeBox({ x1: 50, y1: 60, x2: -10, y2: 5000 }, 100, 100), { x1: 0, y1: 60, x2: 50, y2: 100 });
});

test("stem strips the extension only", () => {
  assert.equal(stem("1662096999267.jpg"), "1662096999267");
  assert.equal(stem("my.photo.JPEG"), "my.photo");
});
