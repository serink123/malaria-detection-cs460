export default function ClassCutoffs({ classes, counts, cutoffFor, onCutoffChange, hideLow, onHideLowChange, showLabels, onShowLabelsChange }) {
  return (
    <section>
      <h2>Classes and cutoffs</h2>
      <label className="check">
        <input type="checkbox" checked={hideLow} onChange={(e) => onHideLowChange(e.target.checked)} /> Hide predictions below
        cutoff (H)
      </label>
      <label className="check">
        <input type="checkbox" checked={showLabels} onChange={(e) => onShowLabelsChange(e.target.checked)} /> Show labels (L)
      </label>
      {classes.map((c) => {
        const { shown, total } = counts[c.id] ?? { shown: 0, total: 0 };
        const cutoff = cutoffFor(c.id);
        return (
          <div key={c.id} className="cls">
            <div className="cls-head">
              <span className="swatch" style={{ background: c.color }} />
              <span className="cls-name">
                {c.id + 1}. {c.name}
              </span>
              <span className="count">
                {shown}
                {hideLow && total !== shown && <span className="muted"> / {total}</span>}
              </span>
            </div>
            <div className="cls-slider">
              <input
                type="range"
                min="0.01"
                max="0.95"
                step="0.01"
                value={cutoff}
                disabled={!hideLow}
                onChange={(e) => onCutoffChange(c.id, Number(e.target.value))}
              />
              <span className="mono">{cutoff.toFixed(2)}</span>
            </div>
          </div>
        );
      })}
      <p className="hint">Exports contain exactly the boxes shown. Boxes you add or edit are always kept.</p>
    </section>
  );
}
