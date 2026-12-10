import { useMemo } from "react";
import { sourceBadge } from "../boxes.js";

// By class, then most confident first; boxes without a confidence (drawn or imported) go first.
const byClassThenConfidence = (a, b) => a.classId - b.classId || (b.confidence ?? 2) - (a.confidence ?? 2);

/** The visible boxes as a list; clicking one selects it and flies the view to it. */
export default function BoxList({ boxes, classById, selectedId, onPick }) {
  const sorted = useMemo(() => [...boxes].sort(byClassThenConfidence), [boxes]);
  return (
    <section className="list">
      <h2>Boxes ({boxes.length})</h2>
      <ul>
        {sorted.map((b) => (
          <li key={b.id} className={b.id === selectedId ? "current" : ""} onClick={() => onPick(b)} title="Select and fly to this box">
            <span className="swatch" style={{ background: classById[b.classId]?.color }} />
            <span className="grow">{classById[b.classId]?.name ?? b.classId}</span>
            <span className="mono muted">{sourceBadge(b)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
