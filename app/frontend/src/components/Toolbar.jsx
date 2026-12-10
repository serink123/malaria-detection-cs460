import ClassSelect from "./ClassSelect.jsx";
import FileButton from "./FileButton.jsx";

export default function Toolbar({ classes, mode, onModeChange, drawClass, onDrawClassChange, current, actions }) {
  const ready = current?.status === "ready";
  return (
    <header className="toolbar">
      <h1>MALIS</h1>
      <FileButton accept="image/*" multiple onFiles={actions.openImages}>
        Open images…
      </FileButton>
      <span className="sep" />
      <div className="seg">
        <button className={mode === "select" ? "on" : ""} onClick={() => onModeChange("select")} title="Select, move, resize (V)">
          Select
        </button>
        <button className={mode === "draw" ? "on" : ""} onClick={() => onModeChange("draw")} title="Draw a new box (N)">
          Draw box
        </button>
      </div>
      <ClassSelect classes={classes} value={drawClass} onChange={onDrawClassChange} title={`Class for new boxes (1–${classes.length})`} />
      <span className="sep" />
      <button onClick={actions.undo} disabled={!current?.past.length} title="Undo (⌘Z)">
        Undo
      </button>
      <button onClick={actions.redo} disabled={!current?.future.length} title="Redo (⇧⌘Z)">
        Redo
      </button>
      <button onClick={actions.fit} disabled={!current} title="Fit image to window (F)">
        Fit
      </button>
      <button
        onClick={actions.rerunModel}
        disabled={!current || current.status === "predicting"}
        title="Replace boxes with fresh model predictions"
      >
        Re-run model
      </button>
      <span className="grow" />
      <FileButton
        accept=".txt,.json"
        onFiles={(files) => actions.importLabels(files[0])}
        disabled={!current}
        title="Load a YOLO .txt or JSON export onto this image"
      >
        Import labels…
      </FileButton>
      <button className="primary" onClick={() => actions.exportAs("txt")} disabled={!ready}>
        Export YOLO TXT
      </button>
      <button className="primary" onClick={() => actions.exportAs("json")} disabled={!ready}>
        Export JSON
      </button>
    </header>
  );
}
