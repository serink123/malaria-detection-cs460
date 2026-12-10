import { sourceLabel } from "../boxes.js";
import ClassSelect from "./ClassSelect.jsx";

const px = Math.round;

export default function SelectedBox({ box, classes, onClassChange, onDelete }) {
  return (
    <section>
      <h2>Selected box</h2>
      {box ? (
        <div className="selected">
          <ClassSelect classes={classes} value={box.classId} onChange={onClassChange} />
          <dl>
            <dt>Source</dt>
            <dd>{sourceLabel(box)}</dd>
            <dt>Confidence</dt>
            <dd>{box.confidence != null ? box.confidence.toFixed(3) : "—"}</dd>
            <dt>Box (px)</dt>
            <dd className="mono">
              {px(box.x1)}, {px(box.y1)} → {px(box.x2)}, {px(box.y2)}
            </dd>
            <dt>Size</dt>
            <dd className="mono">
              {px(box.x2 - box.x1)} × {px(box.y2 - box.y1)}
            </dd>
          </dl>
          <button className="danger" onClick={onDelete}>
            Delete box (Del)
          </button>
        </div>
      ) : (
        <p className="hint">Click a box to select it. Drag to move, drag the handles to resize.</p>
      )}
    </section>
  );
}
