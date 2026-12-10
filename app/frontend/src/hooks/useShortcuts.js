import { useEffect, useRef } from "react";
import { isTypingTarget } from "../keyboard.js";

// Plain keys (no ⌘/Ctrl) and the action each one calls.
const SINGLE_KEYS = {
  n: "drawMode",
  b: "drawMode",
  v: "selectMode",
  Escape: "cancel",
  e: "toggleEdges",
  s: "toggleStain",
  m: "toggleHeat",
  f: "fit",
  h: "toggleHideLow",
  l: "toggleLabels",
};

/**
 * Global keyboard shortcuts. `actions` holds the callbacks named in SINGLE_KEYS plus:
 *   enabled, undo, redo, hasSelection, deleteSelected, isClass(id), pressClass(id), stepImage(delta) -> moved?
 * The listener is attached once and always calls the latest `actions`.
 */
export default function useShortcuts(actions) {
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });

  useEffect(() => {
    const onKeyDown = (e) => {
      const a = latest.current;
      if (!a.enabled || isTypingTarget(e.target)) return;

      if (e.metaKey || e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (key === "z" || key === "y") {
          e.preventDefault();
          if (key === "z" && !e.shiftKey) a.undo();
          else a.redo();
        }
        return; // leave other ⌘/Ctrl combinations to the browser
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        if (a.hasSelection) {
          e.preventDefault();
          a.deleteSelected();
        }
      } else if (/^[1-9]$/.test(e.key) && a.isClass(Number(e.key) - 1)) {
        a.pressClass(Number(e.key) - 1);
      } else if (SINGLE_KEYS[e.key]) {
        a[SINGLE_KEYS[e.key]]();
      } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.target.type !== "range") {
        // Arrow keys step through images (but still move a focused slider).
        if (a.stepImage(e.key === "ArrowDown" ? 1 : -1)) e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
