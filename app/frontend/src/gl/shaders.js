// GLSL shaders for the annotation viewer.
// Three.js adds the built-in uniforms/attributes (projectionMatrix, modelViewMatrix, position, uv)
// and converts this GLSL 1 style code for WebGL2.

// Shared: Rec. 601 luminance, also used on the CPU side in imageAnalysis.js.
const lumaGlsl = /* glsl */ `
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }`;

// ---------------------------------------------------------------------------
// Shared: a full-screen quad used by every image-processing pass (render to texture).
// ---------------------------------------------------------------------------
export const passVert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0); // quad is already in clip space (-1..1)
}`;

// Pass 1 and 2: separable Gaussian blur. Run once horizontally, once vertically:
// two 1D convolutions of 2r+1 taps instead of one 2D convolution of (2r+1)^2 taps.
export const blurFrag = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uStep;     // one texel along the blur direction
uniform float uSigma;   // Gaussian standard deviation, in texels
varying vec2 vUv;
void main() {
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  for (int i = -12; i <= 12; i++) {
    float x = float(i);
    if (abs(x) > 3.0 * uSigma) continue;           // kernel radius = 3 sigma
    float w = exp(-(x * x) / (2.0 * uSigma * uSigma));
    sum += texture2D(uSrc, vUv + uStep * x).rgb * w;
    wsum += w;
  }
  gl_FragColor = vec4(sum / wsum, 1.0);
}`;

// Pass 3: Sobel edge detection on the blurred image's luminance.
export const sobelFrag = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uGain;
varying vec2 vUv;
${lumaGlsl}
float L(vec2 o) { return luma(texture2D(uSrc, vUv + o * uTexel).rgb); }
void main() {
  // 3x3 Sobel kernels:  Gx = [-1 0 1; -2 0 2; -1 0 1],  Gy = Gx transposed
  float tl = L(vec2(-1, 1)), t = L(vec2(0, 1)), tr = L(vec2(1, 1));
  float l  = L(vec2(-1, 0)),                     r = L(vec2(1, 0));
  float bl = L(vec2(-1,-1)), b = L(vec2(0,-1)), br = L(vec2(1,-1));
  float gx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
  float gy = (tl + 2.0 * t + tr) - (bl + 2.0 * b + br);
  float mag = length(vec2(gx, gy)) * uGain;
  gl_FragColor = vec4(vec3(smoothstep(0.1, 0.5, mag)), 1.0);
}`;

// ---------------------------------------------------------------------------
// The photo: one textured plane. All display adjustments happen here, per pixel.
// They change only what is drawn on screen, never the photo, predictions or exports.
// ---------------------------------------------------------------------------
export const imageVert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const imageFrag = /* glsl */ `
uniform sampler2D uImage;   // the photo (mipmapped)
uniform sampler2D uBlur;    // Gaussian-blurred photo (render target)
uniform sampler2D uEdges;   // Sobel edges (render target)
uniform sampler2D uHeat;    // accumulated detection heat (render target)
uniform sampler2D uLut;     // histogram-equalization lookup table, 256 x 1
uniform vec2 uTexSize;
uniform bool uNearest;      // show true pixels when zoomed in
uniform bool uFxReady;
uniform bool uEqualize;
uniform int uMode;          // 0 colour, 1 grayscale, 2 parasite stain
uniform mat3 uStainInv;     // inverse of the stain matrix (colour deconvolution)
uniform vec3 uStainColor;  // parasite stain, OD per unit amount
uniform vec3 uOtherColor;  // cell / background stain
uniform float uBrightness, uContrast, uGamma, uSaturation, uSharpen, uEdgeAmt, uHeatAmt;
varying vec2 vUv;
${lumaGlsl}

// Polynomial fit of the 'inferno' colour map (perceptually uniform, readable in grayscale).
vec3 inferno(float t) {
  const vec3 c0 = vec3(0.0002189, 0.0016510, -0.0195483);
  const vec3 c1 = vec3(0.1065134, 0.5639564, 3.9327123);
  const vec3 c2 = vec3(11.6024930, -3.9728532, -15.9423941);
  const vec3 c3 = vec3(-41.7039961, 17.4363995, 44.3541452);
  const vec3 c4 = vec3(77.1629356, -33.4023589, -81.8073092);
  const vec3 c5 = vec3(-71.3194282, 32.6260677, 73.2095198);
  const vec3 c6 = vec3(25.1311262, -12.2426645, -23.0703250);
  return clamp(c0 + t * (c1 + t * (c2 + t * (c3 + t * (c4 + t * (c5 + t * c6))))), 0.0, 1.0);
}

void main() {
  // Texture filtering: snap to the texel centre for nearest-neighbour sampling when zoomed in.
  vec2 uv = uNearest ? (floor(vUv * uTexSize) + 0.5) / uTexSize : vUv;
  vec3 c = texture2D(uImage, uv).rgb;

  // Unsharp mask: original + amount * (original - blurred). Boosts detail smaller than the blur.
  if (uFxReady && uSharpen > 0.0) {
    vec3 blurred = texture2D(uBlur, uv).rgb;
    c = clamp(c + uSharpen * (c - blurred), 0.0, 1.0);
  }

  // Histogram equalization: remap luminance through the CDF lookup table, keep the hue.
  if (uEqualize) {
    float y = luma(c);
    float y2 = texture2D(uLut, vec2(y * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).r;
    c = clamp(c * (y2 / max(y, 1e-3)), 0.0, 1.0);
  }

  if (uMode == 1) {
    c = vec3(luma(c));
  } else if (uMode == 2) {
    // Colour deconvolution (Ruifrok & Johnston): light absorbed by stains adds up in
    // optical-density space, OD = -ln(I). Solve OD = M * amounts, then re-render with
    // Beer-Lambert: the parasite stain at full strength, the cell stain faintly for context.
    vec3 od = -log(max(c, vec3(1.0 / 255.0)));
    vec3 conc = uStainInv * od;
    c = exp(-(1.5 * max(conc.x, 0.0) * uStainColor + 0.25 * max(conc.y, 0.0) * uOtherColor));
  }

  c = mix(vec3(luma(c)), c, uSaturation);            // saturation
  c = (c - 0.5) * uContrast + 0.5 + uBrightness;     // contrast and brightness
  c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / uGamma));   // gamma

  if (uFxReady && uEdgeAmt > 0.0) {
    float e = texture2D(uEdges, vUv).r;
    c = mix(c, vec3(0.1, 0.95, 1.0), e * uEdgeAmt);
  }

  if (uHeatAmt > 0.0) {
    float v = texture2D(uHeat, vUv).r;
    float t = 1.0 - exp(-v);                          // soft saturation of summed confidences
    c = mix(c, inferno(t), uHeatAmt * smoothstep(0.03, 0.3, t));
  }
  gl_FragColor = vec4(c, 1.0);
}`;

// ---------------------------------------------------------------------------
// Box outlines: ONE instanced draw call for all boxes. The base geometry is a rectangular
// ring (8 vertices). Each vertex says which box corner it follows (aCorner) and which way to
// push out or in (aOffset); the shader pushes by a fixed number of SCREEN pixels, so lines
// stay the same width at every zoom level.
// ---------------------------------------------------------------------------
export const boxVert = /* glsl */ `
attribute vec2 aCorner;    // 0/1: use x1 or x2, y1 or y2
attribute vec2 aOffset;    // -1/+1: outer or inner edge of the line
attribute vec4 aRect;      // per instance: x1, y1, x2, y2 in image pixels
attribute vec3 aColor;     // per instance
attribute vec2 aStyle;     // per instance: dashed, selected
uniform float uPx;         // image pixels per screen pixel (1 / zoom)
varying vec3 vColor;
varying float vDashed;
void main() {
  float halfWidth = (aStyle.y > 0.5 ? 1.6 : 1.0) * uPx;
  vec2 img = vec2(mix(aRect.x, aRect.z, aCorner.x), mix(aRect.y, aRect.w, aCorner.y));
  img += aOffset * halfWidth;
  // Image y points down, world y points up.
  gl_Position = projectionMatrix * modelViewMatrix * vec4(img.x, -img.y, 0.0, 1.0);
  vColor = aColor;
  vDashed = aStyle.x;
}`;

export const boxFrag = /* glsl */ `
uniform float uDpr;
varying vec3 vColor;
varying float vDashed;
void main() {
  // Dashes in screen space: diagonal stripes cut both horizontal and vertical edges.
  if (vDashed > 0.5 && mod(gl_FragCoord.x + gl_FragCoord.y, 12.0 * uDpr) < 5.0 * uDpr) discard;
  gl_FragColor = vec4(vColor, 1.0);
}`;

// Filled quads: used for the selected box's tint, the resize handles and colour-ID picking.
// aOffset pushes corners out by uGrow screen pixels (handle size, or picking tolerance).
export const quadVert = /* glsl */ `
attribute vec2 aCorner;
attribute vec4 aRect;
attribute vec3 aColor;
uniform float uPx;
uniform float uGrow;
varying vec3 vColor;
varying vec2 vLocal;
void main() {
  vec2 img = vec2(mix(aRect.x, aRect.z, aCorner.x), mix(aRect.y, aRect.w, aCorner.y));
  img += (aCorner * 2.0 - 1.0) * uGrow * uPx;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(img.x, -img.y, 0.0, 1.0);
  vColor = aColor;
  vLocal = aCorner;
}`;

export const quadFrag = /* glsl */ `
uniform float uAlpha;
uniform bool uHandle;  // draw as a white square with a coloured border
varying vec3 vColor;
varying vec2 vLocal;
void main() {
  if (uHandle) {
    vec2 d = min(vLocal, 1.0 - vLocal);
    float border = step(min(d.x, d.y), 0.2);
    gl_FragColor = vec4(mix(vec3(1.0), vColor, border), 1.0);
  } else {
    gl_FragColor = vec4(vColor, uAlpha);
  }
}`;

// ---------------------------------------------------------------------------
// Heatmap: one Gaussian "splat" per prediction, summed with additive blending into a
// half-float render target. Weight = model confidence.
// ---------------------------------------------------------------------------
export const splatVert = /* glsl */ `
attribute vec2 aCorner;    // -1..1
attribute vec4 aRect;
attribute float aWeight;
varying vec2 vR;
varying float vWeight;
void main() {
  vec2 c = 0.5 * (aRect.xy + aRect.zw);
  vec2 sigma = max(0.5 * (aRect.zw - aRect.xy), vec2(4.0));
  vec2 img = c + aCorner * 3.0 * sigma;            // quad covers +-3 sigma
  gl_Position = projectionMatrix * modelViewMatrix * vec4(img.x, -img.y, 0.0, 1.0);
  vR = aCorner * 3.0;
  vWeight = aWeight;
}`;

export const splatFrag = /* glsl */ `
varying vec2 vR;
varying float vWeight;
void main() {
  gl_FragColor = vec4(vWeight * exp(-0.5 * dot(vR, vR)), 0.0, 0.0, 1.0);
}`;
