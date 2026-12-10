// CPU-side colour analysis of a (downsampled) photo. Pure functions over RGBA bytes, no DOM,
// so they can be unit-tested with `node --test`.

const DARK = 20; // luminance below this = black area outside the microscope's circular field

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * Contrast-limited histogram equalization, as a 256-entry lookup table.
 * Count pixels per brightness level, cap each bin at `clip` x the mean (so large flat areas such
 * as the slide background don't get stretched into noise), spread the excess evenly, then map
 * each level to its rank in the cumulative distribution (CDF).
 */
export function equalizationLut(rgba, clip = 3) {
  const hist = new Float64Array(256);
  for (let i = 0; i < rgba.length; i += 4) hist[Math.round(luma(rgba[i], rgba[i + 1], rgba[i + 2]))]++;
  const bins = 256 - DARK;
  let total = 0;
  for (let i = DARK; i < 256; i++) total += hist[i];
  const limit = (clip * total) / bins;
  let excess = 0;
  for (let i = DARK; i < 256; i++) {
    if (hist[i] > limit) {
      excess += hist[i] - limit;
      hist[i] = limit;
    }
  }
  for (let i = DARK; i < 256; i++) hist[i] += excess / bins;

  const lut = new Uint8Array(256);
  let cdf = 0;
  for (let i = 0; i < 256; i++) {
    if (i >= DARK) cdf += hist[i];
    lut[i] = i < DARK ? i : Math.round(DARK + (cdf / Math.max(total, 1)) * (255 - DARK));
  }
  return lut;
}

const norm = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};
const angleDeg = (a, b) => (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180) / Math.PI;

/**
 * Estimate the photo's two stain colours in optical-density space, OD = -ln(I / 255), where
 * light absorbed by stains adds up linearly (Beer-Lambert).
 *  - Measured on these Giemsa thin smears, background and red cells share one OD direction and
 *    differ only in amount, so together they form the "cell" stain: the mean OD direction of
 *    ordinary pixels (below the 85th percentile of total OD).
 *  - Parasite chromatin (and white-cell nuclei) absorb relatively less blue: the "parasite" stain
 *    is the mean OD direction of the darkest 0.5 % of pixels.
 * Returns unit vectors { parasite, other }, or null if they are too similar to separate.
 */
export function estimateStains(rgba) {
  const ods = [];
  const sums = [];
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    if (luma(r, g, b) < DARK) continue;
    const od = [-Math.log((r + 1) / 256), -Math.log((g + 1) / 256), -Math.log((b + 1) / 256)];
    ods.push(od);
    sums.push(od[0] + od[1] + od[2]);
  }
  if (ods.length < 1000) return null;
  const sorted = Float64Array.from(sums).sort();
  const q = (p) => sorted[Math.round(p * (sorted.length - 1))];
  const lo = q(0.85), hi = q(0.995);
  const cell = [0, 0, 0], para = [0, 0, 0];
  let nCell = 0, nPara = 0;
  for (let i = 0; i < ods.length; i++) {
    // >= so that ties at the percentile (e.g. many identical dark pixels) are included.
    const t = sums[i] < lo ? cell : sums[i] >= hi ? para : null;
    if (!t) continue;
    for (let k = 0; k < 3; k++) t[k] += ods[i][k];
    if (t === cell) nCell++;
    else nPara++;
  }
  if (!nCell || !nPara) return null;
  const parasite = norm(para), other = norm(cell);
  if (angleDeg(parasite, other) < 5) return null; // nearly parallel: deconvolution would just amplify noise
  return { parasite, other };
}
