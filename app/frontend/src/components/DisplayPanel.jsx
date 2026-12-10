import { DISPLAY_MODES, DISPLAY_SLIDERS } from "../display.js";

/** Screen-only image adjustments. onChange(key, value) updates one setting; onReset restores all. */
export default function DisplayPanel({ display, classes, onChange, onReset }) {
  return (
    <section className="display">
      <h2>
        Display <span className="muted">(screen only, exports unchanged)</span>
      </h2>
      <div className="seg small">
        {DISPLAY_MODES.map((m) => (
          <button key={m.key} className={display.mode === m.key ? "on" : ""} onClick={() => onChange("mode", m.key)} title={m.title}>
            {m.label}
          </button>
        ))}
      </div>
      {DISPLAY_SLIDERS.map((s) => (
        <label key={s.key} className="slider">
          <span>{s.label}</span>
          <input
            type="range"
            min={s.min}
            max={s.max}
            step={s.step}
            value={display[s.key]}
            onChange={(e) => onChange(s.key, Number(e.target.value))}
          />
          <span className="mono">{display[s.key].toFixed(2)}</span>
        </label>
      ))}
      <label className="check">
        <input type="checkbox" checked={display.equalize} onChange={(e) => onChange("equalize", e.target.checked)} /> Equalize
        histogram (auto contrast)
      </label>
      <label className="slider">
        <span>Heatmap of</span>
        <select value={display.heatClass} onChange={(e) => onChange("heatClass", e.target.value)}>
          <option value="all">all predictions</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <button onClick={onReset}>
        Reset display
      </button>
    </section>
  );
}
