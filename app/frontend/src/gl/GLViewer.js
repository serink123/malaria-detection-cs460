// Three.js renderer for the annotation viewer.
//
// World space: one unit = one image pixel, x right, y UP (so image y maps to world -y).
// Camera: an OrthographicCamera whose frustum is the canvas size in CSS pixels; camera.zoom is
// the scale (screen px per image px) and camera.position is the image point at the centre.
// Rendering is on demand: nothing is drawn unless something changed.
import * as THREE from "three";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import * as shaders from "./shaders.js";
import { equalizationLut, estimateStains } from "./imageAnalysis.js";
import { DRAFT_BOX_ID, isRawPrediction } from "../boxes.js";

THREE.ColorManagement.enabled = false; // we pass raw sRGB values and do colour maths ourselves
// Note: geometry is built in image coordinates (y down) and flipped to world y-up, which
// reverses triangle winding. Materials below are double-sided so back-face culling keeps them.

const HANDLE_PX = 4.5; // half-size of a resize handle, screen px
const PICK_TOL_PX = 3; // boxes are clickable this far outside their edges
const HANDLE_NAMES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const HANDLE_ID_BASE = 0xf00000; // picking colours at or above this are resize handles
const CLEAR_COLOR = 0x0d0d0d; // viewer background
const FALLBACK_COLOR = "#999999"; // for a class with no colour

/** 24-bit integer -> [r, g, b] in 0..1. Used for class colours and picking IDs. */
const intToRgb = (n) => [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
const hexToRgb = (hex) => intToRgb(parseInt((hex || FALLBACK_COLOR).slice(1), 16));
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// Colour deconvolution matrix (Ruifrok & Johnston). Columns are stain colours in optical-density
// space: the parasite stain, the cell stain, and their cross product for the residual. The shader
// multiplies each pixel's OD by the inverse to get stain amounts. The stain colours are estimated
// per photo (see imageAnalysis.js); the defaults were measured on the Uganda test photos.
const DEFAULT_STAINS = { parasite: [0.532, 0.756, 0.381], other: [0.463, 0.672, 0.578] };
function stainMatrix({ parasite, other }) {
  const P = new THREE.Vector3(...parasite).normalize();
  const O = new THREE.Vector3(...other).normalize();
  const R = new THREE.Vector3().crossVectors(P, O).normalize();
  const M = new THREE.Matrix3().set(P.x, O.x, R.x, P.y, O.y, R.y, P.z, O.z, R.z);
  return { inv: M.invert(), color: P, other: O };
}

// ---- Geometry helpers -----------------------------------------------------------------

/** A rectangular ring: 4 outer + 4 inner vertices, 8 triangles. Expanded per box in the shader. */
function ringGeometry() {
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const outward = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const aCorner = [...corners.flat(), ...corners.flat()]; // vertices 0..3 outer, 4..7 inner
  const aOffset = [...outward.flat(), ...outward.flat().map((v) => -v)];
  const index = [];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    index.push(i, j, 4 + j, i, 4 + j, 4 + i);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(new Array(8 * 3).fill(0), 3));
  g.setAttribute("aCorner", new THREE.Float32BufferAttribute(aCorner, 2));
  g.setAttribute("aOffset", new THREE.Float32BufferAttribute(aOffset, 2));
  g.setIndex(index);
  return g;
}

/** A unit quad with corners in [lo, hi]. */
function quadGeometry(lo = 0, hi = 1) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(new Array(4 * 3).fill(0), 3));
  g.setAttribute("aCorner", new THREE.Float32BufferAttribute([lo, lo, hi, lo, hi, hi, lo, hi], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/**
 * Material for instanced quads (quadVert/quadFrag), pushed out by `grow` screen pixels.
 * handle: draw as a white square with a coloured border instead of a flat fill.
 */
function quadMaterial(pxUniform, { grow = 0, alpha = 1, handle = false, transparent = false } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { uPx: pxUniform, uGrow: { value: grow }, uAlpha: { value: alpha }, uHandle: { value: handle } },
    vertexShader: shaders.quadVert,
    fragmentShader: shaders.quadFrag,
    transparent,
    depthTest: false,
    side: THREE.DoubleSide,
  });
}

/** An instanced mesh whose per-instance attributes grow as needed. */
class InstancedLayer {
  constructor(geometry, material, attrs) {
    this.geometry = geometry;
    this.attrs = attrs; // { name: itemSize }
    this.capacity = 0;
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.set([]);
  }
  /** rows: array of { name: number | number[] } */
  set(rows) {
    const n = rows.length;
    if (n > this.capacity || this.capacity === 0) {
      this.capacity = Math.max(16, n, this.capacity * 2);
      for (const [name, size] of Object.entries(this.attrs)) {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * size), size);
        a.setUsage(THREE.DynamicDrawUsage);
        this.geometry.setAttribute(name, a);
      }
    }
    for (const [name, size] of Object.entries(this.attrs)) {
      const a = this.geometry.getAttribute(name);
      for (let i = 0; i < n; i++) {
        const v = rows[i][name];
        if (size === 1) a.array[i] = v;
        else for (let k = 0; k < size; k++) a.array[i * size + k] = v[k];
      }
      a.needsUpdate = true;
    }
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
  }
}

// ---- The viewer ---------------------------------------------------------------------------

export default class GLViewer {
  constructor(container, { onViewChange } = {}) {
    this.container = container;
    this.onViewChange = onViewChange;
    this.size = { w: 1, h: 1 };
    this.image = null; // { width, height }
    this.view = { cx: 0, cy: 0, scale: 1 };
    this.anim = null;
    this.frame = 0;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setClearColor(CLEAR_COLOR, 1);
    container.appendChild(this.renderer.domElement);
    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    // HTML labels positioned by projecting world points with the same camera.
    this.labelRenderer = new CSS2DRenderer();
    Object.assign(this.labelRenderer.domElement.style, { position: "absolute", top: "0", left: "0", pointerEvents: "none" });
    container.appendChild(this.labelRenderer.domElement);
    this.labels = new Map();

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
    this.scene = new THREE.Scene();

    // Photo plane.
    const stain = stainMatrix(DEFAULT_STAINS);
    this.imageUniforms = {
      // Textures
      uImage: { value: null },
      uBlur: { value: null },
      uEdges: { value: null },
      uHeat: { value: null },
      uLut: { value: null },
      uTexSize: { value: new THREE.Vector2(1, 1) },
      // Switches
      uNearest: { value: false },
      uFxReady: { value: false },
      uEqualize: { value: false },
      uMode: { value: 0 },
      // Colour deconvolution
      uStainInv: { value: stain.inv },
      uStainColor: { value: stain.color },
      uOtherColor: { value: stain.other },
      // Display sliders
      uBrightness: { value: 0 },
      uContrast: { value: 1 },
      uGamma: { value: 1 },
      uSaturation: { value: 1 },
      uSharpen: { value: 0 },
      uEdgeAmt: { value: 0 },
      uHeatAmt: { value: 0 },
    };
    this.imageMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({ uniforms: this.imageUniforms, vertexShader: shaders.imageVert, fragmentShader: shaders.imageFrag }),
    );
    this.imageMesh.visible = false;
    this.imageMesh.renderOrder = 0;
    this.scene.add(this.imageMesh);

    // Box outlines (one instanced draw call).
    this.pxUniform = { value: 1 };
    this.boxes = new InstancedLayer(
      ringGeometry(),
      new THREE.ShaderMaterial({
        uniforms: { uPx: this.pxUniform, uDpr: { value: this.renderer.getPixelRatio() } },
        vertexShader: shaders.boxVert,
        fragmentShader: shaders.boxFrag,
        depthTest: false,
        side: THREE.DoubleSide,
      }),
      { aRect: 4, aColor: 3, aStyle: 2 },
    );
    this.boxes.mesh.renderOrder = 2;

    // Translucent fill of the selected box.
    this.fill = new InstancedLayer(
      quadGeometry(),
      quadMaterial(this.pxUniform, { alpha: 0.14, transparent: true }),
      { aRect: 4, aColor: 3 },
    );
    this.fill.mesh.renderOrder = 1;

    // Resize handles of the selected box: fixed size on screen.
    this.handles = new InstancedLayer(
      quadGeometry(),
      quadMaterial(this.pxUniform, { grow: HANDLE_PX, handle: true }),
      { aRect: 4, aColor: 3 },
    );
    this.handles.mesh.renderOrder = 3;
    this.scene.add(this.boxes.mesh, this.fill.mesh, this.handles.mesh);

    // Colour-ID picking: a separate scene where every box is a solid quad whose colour is its ID.
    this.pickScene = new THREE.Scene();
    this.pickBoxes = new InstancedLayer(quadGeometry(), quadMaterial(this.pxUniform, { grow: PICK_TOL_PX }), { aRect: 4, aColor: 3 });
    this.pickHandles = new InstancedLayer(quadGeometry(), quadMaterial(this.pxUniform, { grow: HANDLE_PX + 2 }), { aRect: 4, aColor: 3 });
    this.pickHandles.mesh.renderOrder = 1;
    this.pickScene.add(this.pickBoxes.mesh, this.pickHandles.mesh);
    this.pickTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.pickBuf = new Uint8Array(4);
    this.pickIds = [];

    // Full-screen pass machinery for render-to-texture.
    this.passScene = new THREE.Scene();
    this.passCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.passQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.passScene.add(this.passQuad);
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: { uSrc: { value: null }, uStep: { value: new THREE.Vector2() }, uSigma: { value: 2 } },
      vertexShader: shaders.passVert,
      fragmentShader: shaders.blurFrag,
    });
    this.sobelMat = new THREE.ShaderMaterial({
      uniforms: { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 1 } },
      vertexShader: shaders.passVert,
      fragmentShader: shaders.sobelFrag,
    });

    // Heatmap: Gaussian splats summed into a half-float target.
    this.heatScene = new THREE.Scene();
    this.splats = new InstancedLayer(
      quadGeometry(-1, 1),
      new THREE.ShaderMaterial({
        vertexShader: shaders.splatVert,
        fragmentShader: shaders.splatFrag,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        transparent: true,
        // Additive blending: overlapping splats sum up.
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
      }),
      { aRect: 4, aWeight: 1 },
    );
    this.heatScene.add(this.splats.mesh);
    this.heatCam = new THREE.OrthographicCamera(0, 1, 0, -1, -1, 1);

    this.display = {};
    if (import.meta.env?.DEV) window.__malariaViewer = this; // for debugging in the browser console
  }

  // ---- Size and view ----------------------------------------------------------------------

  setSize(w, h) {
    if (w < 1 || h < 1) return;
    this.size = { w, h };
    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
    Object.assign(this.camera, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 });
    this.applyView();
  }

  fitView() {
    if (!this.image) return this.view;
    const { w, h } = this.size;
    const scale = Math.min(w / this.image.width, h / this.image.height) * 0.96; // small margin around the photo
    return { cx: this.image.width / 2, cy: this.image.height / 2, scale };
  }

  setView(v) {
    this.anim = null;
    this.view = { ...v };
    this.applyView();
  }

  applyView() {
    const { cx, cy, scale } = this.view;
    this.camera.position.set(cx, -cy, 5);
    this.camera.zoom = scale;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.pxUniform.value = 1 / scale;
    this.imageUniforms.uNearest.value = scale >= 2; // see real pixels when zoomed in
    this.onViewChange?.(this.view);
    this.requestRender();
  }

  /** Zoom by `factor`, keeping the image point under screen (sx, sy) fixed. */
  zoomAt(factor, sx, sy) {
    const p = this.screenToImage(sx, sy);
    const scale = Math.max(0.02, Math.min(40, this.view.scale * factor));
    const { w, h } = this.size;
    this.setView({ scale, cx: p.x - (sx - w / 2) / scale, cy: p.y - (sy - h / 2) / scale });
  }

  /** Smoothly move the camera: centre interpolated linearly, zoom geometrically, eased in and out. */
  animateTo(target, ms = 420) {
    const from = { ...this.view };
    const t0 = performance.now();
    const anim = {};
    this.anim = anim;
    const step = (now) => {
      if (this.anim !== anim) return; // cancelled by a newer move
      const t = Math.min(1, (now - t0) / ms);
      const e = easeInOutCubic(t);
      this.view = {
        cx: from.cx + (target.cx - from.cx) * e,
        cy: from.cy + (target.cy - from.cy) * e,
        scale: from.scale * Math.pow(target.scale / from.scale, e),
      };
      this.applyView();
      if (t < 1) requestAnimationFrame(step);
      else this.anim = null;
    };
    requestAnimationFrame(step);
  }

  fit(animate = true) {
    if (animate) this.animateTo(this.fitView());
    else this.setView(this.fitView());
  }

  /** Fly to a box so it fills about a fifth of the view, with surrounding cells for context. */
  flyTo(b) {
    const { w, h } = this.size;
    const bw = Math.max(b.x2 - b.x1, 8);
    const bh = Math.max(b.y2 - b.y1, 8);
    const scale = Math.max(this.fitView().scale, Math.min(w / (bw * 5), h / (bh * 5), 8));
    this.animateTo({ cx: (b.x1 + b.x2) / 2, cy: (b.y1 + b.y2) / 2, scale });
  }

  // Screen <-> image. These go through the camera's matrices: unproject applies the inverse
  // projection and the camera's world matrix; project applies view then projection.
  screenToImage(sx, sy) {
    const { w, h } = this.size;
    const v = new THREE.Vector3((sx / w) * 2 - 1, -(sy / h) * 2 + 1, 0).unproject(this.camera);
    return { x: v.x, y: -v.y };
  }

  imageToScreen(x, y) {
    const { w, h } = this.size;
    const v = new THREE.Vector3(x, -y, 0).project(this.camera);
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
  }

  // ---- Image and image processing ---------------------------------------------------------

  setImage(img) {
    this.disposeImage();
    if (!img) {
      this.image = null;
      this.imageMesh.visible = false;
      this.requestRender();
      return;
    }
    const W = img.naturalWidth, H = img.naturalHeight;
    this.image = { width: W, height: H };

    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.NoColorSpace;
    tex.generateMipmaps = true; // pre-filtered smaller copies for smooth zoomed-out views
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = this.maxAniso;
    tex.needsUpdate = true;
    this.texture = tex;

    // Plane of W x H world units, top-left corner at the world origin.
    this.imageMesh.scale.set(W, H, 1);
    this.imageMesh.position.set(W / 2, -H / 2, 0);
    this.imageMesh.visible = true;
    this.imageUniforms.uImage.value = tex;
    this.imageUniforms.uTexSize.value.set(W, H);
    this.analyze(img);
    this.imageUniforms.uFxReady.value = false;

    // Heat target at reduced resolution (the heatmap is smooth anyway).
    const hs = Math.min(1, 1024 / Math.max(W, H));
    this.heatTarget = new THREE.WebGLRenderTarget(Math.round(W * hs), Math.round(H * hs), {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.imageUniforms.uHeat.value = this.heatTarget.texture;
    this.heatCam.right = W;
    this.heatCam.bottom = -H;
    this.heatCam.updateProjectionMatrix();

    this.setView(this.fitView());
    if (this.display.sharpen > 0 || this.display.edges > 0) this.runFilters();
  }

  /** Multi-pass rendering: blur H -> blur V -> Sobel, each pass rendering into a texture. */
  runFilters() {
    if (!this.image || this.imageUniforms.uFxReady.value) return;
    const { width: W, height: H } = this.image;
    const opts = { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter };
    this.rtA = new THREE.WebGLRenderTarget(W, H, opts);
    this.rtB = new THREE.WebGLRenderTarget(W, H, opts);
    const sigma = Math.min(4, Math.max(1, W / 1300)); // roughly the same physical scale for every camera

    const pass = (mat, target) => {
      this.passQuad.material = mat;
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.passScene, this.passCam);
    };
    this.blurMat.uniforms.uSigma.value = sigma;
    this.blurMat.uniforms.uSrc.value = this.texture;
    this.blurMat.uniforms.uStep.value.set(1 / W, 0);
    pass(this.blurMat, this.rtA); // horizontal
    this.blurMat.uniforms.uSrc.value = this.rtA.texture;
    this.blurMat.uniforms.uStep.value.set(0, 1 / H);
    pass(this.blurMat, this.rtB); // vertical -> blurred image in rtB
    this.sobelMat.uniforms.uSrc.value = this.rtB.texture;
    this.sobelMat.uniforms.uTexel.value.set(sigma / W, sigma / H); // edges at the blur's scale
    this.sobelMat.uniforms.uGain.value = 3;
    pass(this.sobelMat, this.rtA); // edges -> rtA (blur H result no longer needed)
    this.renderer.setRenderTarget(null);

    this.imageUniforms.uBlur.value = this.rtB.texture;
    this.imageUniforms.uEdges.value = this.rtA.texture;
    this.imageUniforms.uFxReady.value = true;
    this.requestRender();
  }

  /**
   * Colour analysis on a downsampled copy (CPU): the equalization lookup table, uploaded as a
   * 256 x 1 texture, and the photo's stain colours for the deconvolution matrix.
   */
  analyze(img) {
    const s = Math.min(1, 800 / img.naturalWidth);
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * s);
    c.height = Math.round(img.naturalHeight * s);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const rgba = ctx.getImageData(0, 0, c.width, c.height).data;

    const lut = equalizationLut(rgba);
    const data = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) data.set([lut[i], lut[i], lut[i], 255], i * 4);
    const t = new THREE.DataTexture(data, 256, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    this.imageUniforms.uLut.value = t;

    this.stains = estimateStains(rgba) ?? DEFAULT_STAINS;
    const m = stainMatrix(this.stains);
    this.imageUniforms.uStainInv.value = m.inv;
    this.imageUniforms.uStainColor.value = m.color;
    this.imageUniforms.uOtherColor.value = m.other;
  }

  /** Display settings, as in DEFAULT_DISPLAY (display.js). */
  setDisplay(d) {
    this.display = d;
    const u = this.imageUniforms;
    u.uBrightness.value = d.brightness;
    u.uContrast.value = d.contrast;
    u.uGamma.value = d.gamma;
    u.uSaturation.value = d.saturation;
    u.uMode.value = { color: 0, gray: 1, stain: 2 }[d.mode] ?? 0;
    u.uEqualize.value = !!d.equalize;
    u.uSharpen.value = d.sharpen;
    u.uEdgeAmt.value = d.edges;
    u.uHeatAmt.value = d.heat;
    if (d.sharpen > 0 || d.edges > 0) this.runFilters(); // lazily, the first time they're needed
    this.requestRender();
  }

  /** Heatmap input: [{x1,y1,x2,y2, weight}] in image pixels. */
  setHeatBoxes(items) {
    this.splats.set(items.map((b) => ({ aRect: [b.x1, b.y1, b.x2, b.y2], aWeight: b.weight })));
    if (!this.heatTarget) return;
    this.renderOffscreen(this.heatScene, this.heatCam, this.heatTarget);
    this.requestRender();
  }

  // ---- Boxes ------------------------------------------------------------------------------

  /**
   * boxes: [{id, classId, x1..y2, source, edited, confidence}], already filtered for visibility,
   * plus the box being drawn (id DRAFT_BOX_ID) if any. classById: classId -> { name, color }.
   */
  setBoxes(boxes, { selectedId, classById, showLabels }) {
    const color = (b) => hexToRgb(classById[b.classId]?.color);
    const rect = (b) => [b.x1, b.y1, b.x2, b.y2];
    const isDraft = (b) => b.id === DRAFT_BOX_ID;
    // Selected box last, so it is drawn on top.
    const order = [...boxes].sort((a, b) => (a.id === selectedId) - (b.id === selectedId));
    // Style: [dashed, thick]. Human-touched boxes are dashed; the selected or drawn box is thick.
    const style = (b) => [isRawPrediction(b) ? 0 : 1, b.id === selectedId || isDraft(b) ? 1 : 0];
    this.boxes.set(order.map((b) => ({ aRect: rect(b), aColor: color(b), aStyle: style(b) })));

    const sel = boxes.find((b) => b.id === selectedId) ?? boxes.find(isDraft);
    this.fill.set(sel ? [{ aRect: rect(sel), aColor: color(sel) }] : []);
    // Resize handles: a zero-size rect at each handle point, grown to a fixed screen size by the shader.
    const hp = sel && !isDraft(sel) ? handlePoints(sel) : null;
    this.handles.set(hp ? HANDLE_NAMES.map((n) => ({ aRect: [...hp[n], ...hp[n]], aColor: color(sel) })) : []);

    // Picking data: larger boxes first so smaller ones (drawn later) win where they overlap.
    const area = (b) => (b.x2 - b.x1) * (b.y2 - b.y1);
    const pickable = boxes.filter((b) => !isDraft(b)).sort((a, b) => area(b) - area(a));
    this.pickIds = pickable.map((b) => b.id);
    // Picking colour i + 1 = pickIds[i]; 0 (cleared) means nothing.
    this.pickBoxes.set(pickable.map((b, i) => ({ aRect: rect(b), aColor: intToRgb(i + 1) })));
    this.pickHandles.set(
      hp ? HANDLE_NAMES.map((n, k) => ({ aRect: [...hp[n], ...hp[n]], aColor: intToRgb(HANDLE_ID_BASE + k) })) : [],
    );
    this.pickSelectedId = hp ? sel.id : null;

    const labelled = showLabels ? boxes : boxes.filter((b) => b.id === selectedId || isDraft(b));
    this.updateLabels(labelled, classById);
    this.requestRender();
  }

  updateLabels(boxes, classById) {
    const seen = new Set();
    for (const b of boxes) {
      const key = String(b.id);
      seen.add(key);
      let obj = this.labels.get(key);
      if (!obj) {
        const el = document.createElement("div");
        el.className = "box-label";
        obj = new CSS2DObject(el);
        obj.center.set(0, 1); // anchor the label's bottom-left corner at the box's top-left
        this.labels.set(key, obj);
        this.scene.add(obj);
      }
      const cls = classById[b.classId];
      const showConfidence = isRawPrediction(b) && b.confidence != null;
      const text = `${cls?.name ?? b.classId}${showConfidence ? ` ${b.confidence.toFixed(2)}` : ""}`;
      if (obj.element.textContent !== text) obj.element.textContent = text;
      obj.element.style.background = cls?.color ?? FALLBACK_COLOR;
      obj.position.set(Math.min(b.x1, b.x2), -Math.min(b.y1, b.y2), 0);
    }
    for (const [key, obj] of this.labels) {
      if (!seen.has(key)) {
        this.scene.remove(obj);
        obj.element.remove();
        this.labels.delete(key);
      }
    }
  }

  /**
   * GPU picking. Render the ID scene through a 1x1-pixel window of the camera (setViewOffset)
   * at the cursor, read that pixel back, and decode the colour into a box or handle.
   */
  pick(sx, sy) {
    if (!this.image || (!this.pickIds.length && !this.pickSelectedId)) return null;
    const { w, h } = this.size;
    this.camera.setViewOffset(w, h, Math.floor(sx), Math.floor(sy), 1, 1);
    this.renderOffscreen(this.pickScene, this.camera, this.pickTarget);
    this.renderer.readRenderTargetPixels(this.pickTarget, 0, 0, 1, 1, this.pickBuf);
    this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    const [r, g, b] = this.pickBuf;
    const id = (r << 16) | (g << 8) | b;
    if (!id) return null;
    if (id >= HANDLE_ID_BASE) return { kind: "handle", id: this.pickSelectedId, handle: HANDLE_NAMES[id - HANDLE_ID_BASE] };
    const boxId = this.pickIds[id - 1];
    return boxId != null ? { kind: "box", id: boxId } : null;
  }

  // ---- Rendering --------------------------------------------------------------------------

  /** Render `scene` into `target`, cleared to transparent black, then go back to drawing on screen. */
  renderOffscreen(scene, camera, target) {
    this.renderer.setRenderTarget(target);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(CLEAR_COLOR, 1);
  }

  requestRender() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.renderer.render(this.scene, this.camera);
      this.labelRenderer.render(this.scene, this.camera);
    });
  }

  disposeImage() {
    this.texture?.dispose();
    this.rtA?.dispose();
    this.rtB?.dispose();
    this.heatTarget?.dispose();
    this.imageUniforms.uLut.value?.dispose();
    this.texture = this.rtA = this.rtB = this.heatTarget = null;
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.anim = null;
    this.disposeImage();
    for (const obj of this.labels.values()) obj.element.remove();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelRenderer.domElement.remove();
  }
}

function handlePoints(b) {
  const mx = (b.x1 + b.x2) / 2;
  const my = (b.y1 + b.y2) / 2;
  return {
    nw: [b.x1, b.y1],
    n: [mx, b.y1],
    ne: [b.x2, b.y1],
    e: [b.x2, my],
    se: [b.x2, b.y2],
    s: [mx, b.y2],
    sw: [b.x1, b.y2],
    w: [b.x1, my],
  };
}
