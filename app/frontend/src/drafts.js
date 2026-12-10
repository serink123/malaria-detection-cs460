// Unsaved edits are kept in localStorage per image, so a reload or crash doesn't lose work.
// Drafts are a convenience only: if storage is full, disabled or corrupt, they are skipped silently.
import { newId } from "./boxes.js";

const draftKey = (image) => `malaria-draft:${image.name}:${image.size}`;

/** image: { name, size, width, height } */
export function saveDraft(image, boxes) {
  try {
    const draft = { savedAt: Date.now(), width: image.width, height: image.height, boxes };
    localStorage.setItem(draftKey(image), JSON.stringify(draft));
  } catch {
    /* storage full or disabled */
  }
}

/** The saved draft for this image as { boxes, savedAt: Date }, or null if there is none that fits it. */
export function loadDraft(image) {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(draftKey(image)) || "null");
  } catch {
    return null; // corrupt draft
  }
  const fits = saved && Array.isArray(saved.boxes) && saved.width === image.width && saved.height === image.height;
  if (!fits) return null;
  return { boxes: saved.boxes.map((b) => ({ ...b, id: newId() })), savedAt: new Date(saved.savedAt) };
}
