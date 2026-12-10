import { useRef, useState } from "react";
import { scaleBoxes } from "../boxes.js";
import { loadImage } from "../browserFiles.js";
import { loadDraft, saveDraft } from "../drafts.js";
import { fromPrediction, isImageFile, readLabelFile } from "../formats.js";

const HISTORY_LIMIT = 200;

/** Add `boxes` to an undo stack, dropping the oldest steps past the limit. */
const pushHistory = (stack, boxes) => [...stack, boxes].slice(-HISTORY_LIMIT);

const fileKey = (file) => `${file.name}:${file.size}:${file.lastModified}`;

/**
 * One opened photo:
 *   key, name, size, file, url (object URL), img (HTMLImageElement), width, height,
 *   boxes, past / future (undo and redo stacks of earlier `boxes`),
 *   status: "predicting" | "ready" | "error", error (message or null),
 *   draftSavedAt (Date when boxes were restored from a draft, else null),
 *   dirty (edited in this session).
 */
function newEntry(file, url, img) {
  return {
    key: fileKey(file),
    name: file.name,
    size: file.size,
    file,
    url,
    img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    boxes: [],
    past: [],
    future: [],
    status: "predicting",
    error: null,
    draftSavedAt: null,
    dirty: false,
  };
}

/** The list of open images, which one is current, and every change to their boxes. */
export default function useImages({ numClasses, notify }) {
  const [images, setImages] = useState([]);
  const [currentKey, setCurrentKey] = useState(null);
  // Keys of images that are open or still loading. A ref, not state, so that files added in the
  // same batch (or two quick drops) see each other and are not opened twice.
  const openKeys = useRef(new Set());

  const current = images.find((i) => i.key === currentKey) ?? null;

  const patchImage = (key, patch) =>
    setImages((list) =>
      list.map((i) => (i.key === key ? { ...i, ...(typeof patch === "function" ? patch(i) : patch) } : i)),
    );

  /** Replace an image's boxes as one undoable step, and save them as a draft. */
  const commitTo = (image, boxes) => {
    patchImage(image.key, (i) => ({ boxes, past: pushHistory(i.past, i.boxes), future: [], dirty: true }));
    saveDraft(image, boxes);
  };

  const commit = (boxes) => current && commitTo(current, boxes);

  const undo = () => {
    if (!current?.past.length) return;
    const boxes = current.past.at(-1);
    patchImage(current.key, (i) => ({ boxes, past: i.past.slice(0, -1), future: [i.boxes, ...i.future] }));
    saveDraft(current, boxes);
  };

  const redo = () => {
    if (!current?.future.length) return;
    const boxes = current.future[0];
    patchImage(current.key, (i) => ({ boxes, past: pushHistory(i.past, i.boxes), future: i.future.slice(1) }));
    saveDraft(current, boxes);
  };

  /** Ask the model for boxes. With asUndoStep, the old boxes can be got back with undo. */
  async function runModel(image, { asUndoStep = false } = {}) {
    patchImage(image.key, { status: "predicting", error: null });
    try {
      const form = new FormData();
      form.append("file", image.file);
      const res = await fetch("/api/predict", { method: "POST", body: form });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail ?? `HTTP ${res.status}`);
      const prediction = await res.json();
      let boxes = fromPrediction(prediction);
      if (prediction.width !== image.width || prediction.height !== image.height) {
        // Should not happen (both sides apply EXIF rotation), but keep boxes aligned if it does.
        boxes = scaleBoxes(boxes, image.width / prediction.width, image.height / prediction.height);
      }
      patchImage(image.key, (i) => ({
        status: "ready",
        boxes,
        past: asUndoStep ? pushHistory(i.past, i.boxes) : [],
        future: [],
        draftSavedAt: null,
      }));
      saveDraft(image, boxes);
    } catch (e) {
      patchImage(image.key, { status: "error", error: `Prediction failed: ${e.message}` });
    }
  }

  /** Load a YOLO .txt or JSON export onto `image` (default: the current one) as one undoable step. */
  async function importLabels(file, image = current) {
    if (!file || !image) return;
    try {
      const { boxes, warnings } = await readLabelFile(file, image, numClasses);
      warnings.forEach((w) => notify(w, "warn"));
      commitTo(image, boxes);
      notify(`Loaded ${boxes.length} boxes from ${file.name}. Undo (⌘Z) to go back.`);
    } catch (e) {
      notify(`Could not read ${file.name}: ${e.message}`, "error");
    }
  }

  /**
   * Open image files. Each gets its saved draft if there is one, else model predictions.
   * If `labelFile` is given with exactly one new image, the labels go onto that image instead
   * of predictions; with no new image they go onto the current one.
   */
  async function addFiles(fileList, { labelFile = null } = {}) {
    const files = [];
    for (const f of fileList) {
      if (!isImageFile(f) || openKeys.current.has(fileKey(f))) continue;
      openKeys.current.add(fileKey(f)); // claimed now, so a repeat later in this batch is skipped
      files.push(f);
    }
    if (labelFile && files.length === 0) importLabels(labelFile);
    if (labelFile && files.length > 1) notify(`Drop one image at a time with ${labelFile.name} to import it.`, "warn");
    const labelTarget = labelFile && files.length === 1 ? files[0] : null;

    for (const file of files) {
      const url = URL.createObjectURL(file);
      let img;
      try {
        img = await loadImage(url);
      } catch (e) {
        URL.revokeObjectURL(url);
        openKeys.current.delete(fileKey(file));
        notify(`${file.name}: ${e.message}`, "error");
        continue;
      }
      const entry = newEntry(file, url, img);
      const draft = loadDraft(entry);
      if (draft) Object.assign(entry, { boxes: draft.boxes, status: "ready", draftSavedAt: draft.savedAt });
      if (file === labelTarget) entry.status = "ready";

      setImages((list) => [...list, entry]);
      if (file === labelTarget) {
        setCurrentKey(entry.key); // show the image the labels went onto
        importLabels(labelFile, entry);
      } else {
        setCurrentKey((k) => k ?? entry.key);
        if (entry.status !== "ready") runModel(entry);
      }
    }
  }

  function removeImage(key) {
    const image = images.find((i) => i.key === key);
    if (image) URL.revokeObjectURL(image.url);
    openKeys.current.delete(key);
    const rest = images.filter((i) => i.key !== key);
    setImages(rest);
    if (currentKey === key) setCurrentKey(rest[0]?.key ?? null);
  }

  return { images, current, currentKey, setCurrentKey, addFiles, removeImage, commit, undo, redo, runModel, importLabels };
}
