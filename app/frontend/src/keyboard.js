// Keys typed into text fields and dropdowns belong to them. Sliders, checkboxes and buttons
// don't take text, so global shortcuts (and Space to pan) keep working while they have focus.
const NON_TEXT_INPUTS = ["checkbox", "radio", "range", "button", "file"];

export function isTypingTarget(target) {
  if (target.tagName === "SELECT" || target.tagName === "TEXTAREA") return true;
  return target.tagName === "INPUT" && !NON_TEXT_INPUTS.includes(target.type);
}
