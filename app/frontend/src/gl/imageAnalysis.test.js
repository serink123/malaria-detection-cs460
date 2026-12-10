import { test } from "node:test";
import assert from "node:assert/strict";
import { equalizationLut, estimateStains } from "./imageAnalysis.js";

/** RGBA bytes from a list of [r, g, b, count]. */
function pixels(spec) {
  const out = [];
  for (const [r, g, b, n] of spec) for (let i = 0; i < n; i++) out.push(r, g, b, 255);
  return Uint8ClampedArray.from(out);
}

test("equalization LUT is monotonic, keeps the black vignette and reaches white", () => {
  const lut = equalizationLut(pixels([[0, 0, 0, 500], [120, 120, 120, 300], [180, 180, 180, 300], [200, 200, 200, 400]]));
  for (let i = 1; i < 256; i++) assert.ok(lut[i] >= lut[i - 1], `not monotonic at ${i}`);
  assert.equal(lut[0], 0);
  assert.equal(lut[255], 255);
});

test("equalization spreads a narrow range of grays", () => {
  // All content between 150 and 170: equalization should stretch it to a wider output range.
  const spec = [];
  for (let v = 150; v <= 170; v++) spec.push([v, v, v, 50]);
  const lut = equalizationLut(pixels(spec));
  // Contrast limiting caps the stretch, so expect a clear but bounded gain over the input range of 20.
  const range = lut[170] - lut[150];
  assert.ok(range > 50, `range only ${range}`);
  assert.ok(range < equalizationLut(pixels(spec), 1e9)[170] - equalizationLut(pixels(spec), 1e9)[150], "limited should stretch less than unlimited");
});

test("contrast limiting stops one dominant gray from taking the whole range", () => {
  const spec = [[160, 160, 160, 10000]];
  for (let v = 60; v <= 250; v += 10) spec.push([v, v, v, 20]);
  const limited = equalizationLut(pixels(spec), 3);
  const unlimited = equalizationLut(pixels(spec), 1e9);
  const jump = (l) => l[160] - l[159];
  assert.ok(jump(limited) < jump(unlimited) / 3, `limited ${jump(limited)} vs ${jump(unlimited)}`);
});

test("stain estimation separates purple chromatin from pink cells and background", () => {
  // Colours measured on the Uganda photos: background, red cells and dark parasite chromatin.
  const rgba = pixels([[176, 153, 156, 6000], [163, 133, 146, 3500], [62, 34, 93, 60]]);
  const s = estimateStains(rgba);
  assert.ok(s, "no stains found");
  const unit = (v) => Math.abs(Math.hypot(...v) - 1) < 1e-9;
  assert.ok(unit(s.parasite) && unit(s.other));
  // The parasite stain absorbs relatively less blue than the cell stain (it looks blue-purple).
  assert.ok(s.parasite[2] < s.other[2], `parasite ${s.parasite} vs other ${s.other}`);
});

test("stain estimation gives up on a photo with a single colour direction", () => {
  // One stain at different strengths: I = 256 * exp(-amount * d) - 1, all along the same OD direction d.
  const d = [0.46, 0.66, 0.6];
  const rgba = pixels([0.3, 0.6, 1.0, 1.5].map((t) => [...d.map((x) => Math.round(256 * Math.exp(-t * x) - 1)), 3000]));
  assert.equal(estimateStains(rgba), null);
});
