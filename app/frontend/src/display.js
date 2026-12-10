// Screen-only display settings for the viewer. They never change the photo, predictions or exports.

export const DEFAULT_DISPLAY = {
  brightness: 0,
  contrast: 1,
  gamma: 1,
  saturation: 1,
  mode: "color", // one of DISPLAY_MODES
  equalize: false,
  sharpen: 0,
  edges: 0,
  heat: 0,
  heatClass: "all", // "all" or a class id, as a string (it comes from a <select>)
};

export const DISPLAY_MODES = [
  { key: "color", label: "Colour" },
  { key: "gray", label: "Gray" },
  { key: "stain", label: "Stain (S)", title: "Colour deconvolution: show only the purple stain that marks parasites" },
];

export const DISPLAY_SLIDERS = [
  { key: "brightness", label: "Brightness", min: -0.5, max: 0.5, step: 0.01 },
  { key: "contrast", label: "Contrast", min: 0.3, max: 3, step: 0.01 },
  { key: "gamma", label: "Gamma", min: 0.3, max: 3, step: 0.01 },
  { key: "saturation", label: "Saturation", min: 0, max: 3, step: 0.01 },
  { key: "sharpen", label: "Sharpen", min: 0, max: 4, step: 0.05 },
  { key: "edges", label: "Edges (E)", min: 0, max: 1, step: 0.05 },
  { key: "heat", label: "Heatmap (M)", min: 0, max: 1, step: 0.05 },
];

// Strength the E and M shortcuts switch the overlays to.
export const EDGES_ON = 0.8;
export const HEAT_ON = 0.7;
