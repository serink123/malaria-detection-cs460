import { useEffect, useImperativeHandle, useRef, useState } from "react";
import GLViewer from "./gl/GLViewer.js";
import { DRAFT_BOX_ID, clamp, normalizeBox } from "./boxes.js";
import { isTypingTarget } from "./keyboard.js";

// React wrapper around the Three.js viewer: turns pointer input into box edits.
// Drags are previewed locally (the "draft" box) and committed once on pointer-up, so each drag is one undo step.
// Through `ref` the parent can call fit() and flyTo(box).

const MIN_NEW_BOX_PX = 3; // smallest box a drag may create, in screen pixels
const MIN_BOX_SIZE = 0.5; // a move or resize may not shrink a box below this, in image pixels
const HANDLE_CURSOR = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
};

/** Move the edges named by `handle` (e.g. "nw" = top and left) by (dx, dy). */
function resizeBox(box, handle, dx, dy) {
  const r = { ...box };
  if (handle.includes("w")) r.x1 += dx;
  if (handle.includes("e")) r.x2 += dx;
  if (handle.includes("n")) r.y1 += dy;
  if (handle.includes("s")) r.y2 += dy;
  return r;
}

const sameCorners = (a, b) => ["x1", "y1", "x2", "y2"].every((k) => Math.abs(a[k] - b[k]) <= 1e-6);

export default function Viewer({
  ref,
  image,
  width,
  height,
  boxes,
  heatBoxes,
  classById,
  selectedId,
  onSelect,
  mode,
  drawClass,
  onAddBox,
  onUpdateBox,
  showLabels,
  display,
}) {
  const containerRef = useRef(null);
  const glRef = useRef(null);
  const [view, setView] = useState({ scale: 1 });
  const drag = useRef(null); // { kind: "pan" | "move" | "resize" | "draw", start point, start view, ... }
  const [draft, setDraft] = useState(null); // box being moved, resized or drawn
  const [cursor, setCursor] = useState("default");
  const [pointer, setPointer] = useState(null); // image coords under the mouse
  const spaceDown = useRef(false);

  useImperativeHandle(ref, () => ({
    fit: () => glRef.current.fit(true),
    flyTo: (box) => glRef.current.flyTo(box),
  }));

  // Create the renderer once; follow the container's size.
  useEffect(() => {
    const gl = new GLViewer(containerRef.current, { onViewChange: (v) => setView({ ...v }) });
    glRef.current = gl;
    const ro = new ResizeObserver(([entry]) => gl.setSize(entry.contentRect.width, entry.contentRect.height));
    ro.observe(containerRef.current);
    return () => {
      ro.disconnect();
      gl.dispose();
      glRef.current = null;
    };
  }, []);

  // `image` is in the dependencies below because setImage() resets the renderer's per-image state,
  // so display settings, boxes and the heatmap must be sent again for every new photo.
  useEffect(() => glRef.current.setImage(image), [image]);
  useEffect(() => glRef.current.setDisplay(display), [display, image]);

  useEffect(() => {
    const shown = boxes.map((b) => (draft?.id === b.id ? draft : b));
    if (draft?.id === DRAFT_BOX_ID) shown.push(draft);
    glRef.current.setBoxes(shown, { selectedId, classById, showLabels });
  }, [boxes, draft, selectedId, classById, showLabels, image]);

  useEffect(() => glRef.current.setHeatBoxes(heatBoxes), [heatBoxes, image]);

  // Wheel / trackpad pinch zooms around the cursor (non-passive so we can preventDefault).
  useEffect(() => {
    const el = containerRef.current;
    const onWheel = (e) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const speed = e.ctrlKey ? 0.01 : 0.0015; // pinch gestures arrive as ctrl+wheel with small deltas
      glRef.current.zoomAt(Math.exp(-e.deltaY * speed), e.clientX - rect.left, e.clientY - rect.top);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Space bar held = pan in any mode.
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.code === "Space" && !isTypingTarget(e.target)) {
        spaceDown.current = true;
        e.preventDefault();
      }
    };
    const onKeyUp = (e) => {
      if (e.code === "Space") spaceDown.current = false;
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  /** Pointer position relative to the viewer, in screen pixels. */
  const screenPoint = (e) => {
    const rect = containerRef.current.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  };
  const clampToImage = (p) => ({ x: clamp(p.x, 0, width), y: clamp(p.y, 0, height) });
  const boxById = (id) => boxes.find((b) => b.id === id);

  function startPan(start) {
    drag.current = { kind: "pan", ...start };
    setCursor("grabbing");
  }

  function onPointerDown(e) {
    if (!image) return;
    const gl = glRef.current;
    containerRef.current.setPointerCapture(e.pointerId);
    const [sx, sy] = screenPoint(e);
    const start = { sx, sy, view: { ...gl.view } };

    const middleOrRightButton = e.button === 1 || e.button === 2;
    if (middleOrRightButton || spaceDown.current) return startPan(start);

    if (mode === "draw") {
      const p = clampToImage(gl.screenToImage(sx, sy));
      drag.current = { kind: "draw", ...start };
      setDraft({ id: DRAFT_BOX_ID, classId: drawClass, source: "user", x1: p.x, y1: p.y, x2: p.x, y2: p.y });
      return;
    }

    const hit = gl.pick(sx, sy);
    const hitBox = hit && boxById(hit.id);
    if (hit?.kind === "handle" && hitBox) {
      drag.current = { kind: "resize", ...start, box: hitBox, handle: hit.handle };
    } else if (hit?.kind === "box" && hitBox) {
      onSelect(hit.id);
      drag.current = { kind: "move", ...start, box: hitBox };
      setCursor("move");
    } else {
      onSelect(null); // clicking empty space deselects and pans
      startPan(start);
    }
  }

  function hoverCursor(sx, sy) {
    if (spaceDown.current) return "grab";
    if (mode === "draw") return "crosshair";
    const hit = glRef.current.pick(sx, sy);
    if (hit?.kind === "handle") return HANDLE_CURSOR[hit.handle];
    return hit ? "move" : "default";
  }

  function onPointerMove(e) {
    const gl = glRef.current;
    const [sx, sy] = screenPoint(e);
    const p = gl.screenToImage(sx, sy);
    const insideImage = image && p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height;
    setPointer(insideImage ? p : null);

    const d = drag.current;
    if (!d) {
      if (image) setCursor(hoverCursor(sx, sy));
      return;
    }
    // Pointer movement since the drag started, in image pixels.
    const dx = (sx - d.sx) / d.view.scale;
    const dy = (sy - d.sy) / d.view.scale;

    if (d.kind === "pan") {
      gl.setView({ ...d.view, cx: d.view.cx - dx, cy: d.view.cy - dy });
    } else if (d.kind === "draw") {
      const corner = clampToImage(p);
      setDraft((r) => ({ ...r, x2: corner.x, y2: corner.y }));
    } else if (d.kind === "move") {
      const b = d.box;
      // Keep the whole box inside the image.
      const mx = clamp(dx, -b.x1, width - b.x2);
      const my = clamp(dy, -b.y1, height - b.y2);
      setDraft({ ...b, x1: b.x1 + mx, x2: b.x2 + mx, y1: b.y1 + my, y2: b.y2 + my });
    } else if (d.kind === "resize") {
      setDraft(normalizeBox(resizeBox(d.box, d.handle, dx, dy), width, height));
    }
  }

  function onPointerUp(e) {
    const d = drag.current;
    drag.current = null;
    if (containerRef.current.hasPointerCapture(e.pointerId)) containerRef.current.releasePointerCapture(e.pointerId);
    if (!d) return;
    const finished = draft;
    setDraft(null);
    setCursor(mode === "draw" ? "crosshair" : "default");
    if (!finished) return; // a pan

    const { x1, y1, x2, y2 } = normalizeBox(finished, width, height);
    if (d.kind === "draw") {
      const scale = glRef.current.view.scale;
      const bigEnough = (x2 - x1) * scale >= MIN_NEW_BOX_PX && (y2 - y1) * scale >= MIN_NEW_BOX_PX;
      if (bigEnough) onAddBox({ classId: drawClass, x1, y1, x2, y2 });
    } else if (d.kind === "move" || d.kind === "resize") {
      const changed = !sameCorners({ x1, y1, x2, y2 }, d.box);
      const bigEnough = x2 - x1 > MIN_BOX_SIZE && y2 - y1 > MIN_BOX_SIZE;
      if (changed && bigEnough) onUpdateBox(d.box.id, { x1, y1, x2, y2 });
    }
  }

  return (
    <div
      className="viewer"
      ref={containerRef}
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setPointer(null)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {image && (
        <div className="viewer-status">
          {Math.round(view.scale * 100)}%{pointer && ` · x ${Math.round(pointer.x)}, y ${Math.round(pointer.y)}`} · {width}×{height}
          {view.scale >= 2 && " · true pixels"}
        </div>
      )}
    </div>
  );
}
