import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Viewer from "./Viewer.jsx";
import BoxList from "./components/BoxList.jsx";
import ClassCutoffs from "./components/ClassCutoffs.jsx";
import DisplayPanel from "./components/DisplayPanel.jsx";
import ImageList from "./components/ImageList.jsx";
import SelectedBox from "./components/SelectedBox.jsx";
import ShortcutHelp from "./components/ShortcutHelp.jsx";
import Toolbar from "./components/Toolbar.jsx";
import { isRawPrediction, newId, normalizeBox } from "./boxes.js";
import { downloadText } from "./browserFiles.js";
import { DEFAULT_DISPLAY, EDGES_ON, HEAT_ON } from "./display.js";
import { isLabelFile, stem, toJson, toYoloTxt } from "./formats.js";
import useImages from "./hooks/useImages.js";
import useNotice from "./hooks/useNotice.js";
import useShortcuts from "./hooks/useShortcuts.js";

const DEFAULT_CUTOFF = 0.25; // used until the server sends each class's own default
const DEFAULT_DRAW_CLASS = 2;

export default function App() {
  // Classes come from the model server: [{ id, name, color, default_cutoff }].
  const [classes, setClasses] = useState([]);
  const [apiError, setApiError] = useState(null);
  const [notice, notify] = useNotice();
  const { images, current, currentKey, setCurrentKey, addFiles, removeImage, commit, undo, redo, runModel, importLabels } =
    useImages({ numClasses: classes.length, notify });

  // Editing
  const [selectedId, setSelectedId] = useState(null);
  const [mode, setMode] = useState("select"); // "select" | "draw"
  const [drawClass, setDrawClass] = useState(DEFAULT_DRAW_CLASS);

  // Which predictions are shown
  const [cutoffs, setCutoffs] = useState({}); // classId -> minimum confidence
  const [hideLow, setHideLow] = useState(true);
  const [showLabels, setShowLabels] = useState(true);

  // Screen-only display
  const [display, setDisplay] = useState(DEFAULT_DISPLAY);
  const setDisplayValue = (key, value) => setDisplay((d) => ({ ...d, [key]: value }));

  const [dragOver, setDragOver] = useState(false);
  const viewer = useRef(null); // { fit(), flyTo(box) }

  const classById = useMemo(() => Object.fromEntries(classes.map((c) => [c.id, c])), [classes]);

  useEffect(() => {
    fetch("/api/classes")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then(({ classes }) => {
        setClasses(classes);
        setCutoffs(Object.fromEntries(classes.map((c) => [c.id, c.default_cutoff])));
      })
      .catch((e) =>
        setApiError(`Cannot reach the model server (${e.message}). Start it with: uvicorn app.backend.main:app --port 8000`),
      );
  }, []);

  // A box selected on one image means nothing on another.
  useEffect(() => setSelectedId(null), [currentKey]);

  // --- What is visible ---
  const cutoffFor = useCallback((classId) => cutoffs[classId] ?? DEFAULT_CUTOFF, [cutoffs]);

  /** Model boxes below their class cutoff are hidden; anything a person drew, edited or imported always shows. */
  const isVisible = useCallback(
    (b) => {
      if (!hideLow || !isRawPrediction(b) || b.confidence == null) return true;
      return b.confidence >= cutoffFor(b.classId);
    },
    [hideLow, cutoffFor],
  );

  const visibleBoxes = useMemo(() => current?.boxes.filter(isVisible) ?? [], [current, isVisible]);
  const selected = visibleBoxes.find((b) => b.id === selectedId) ?? null;

  // The heatmap uses every model prediction, including those hidden by the cutoffs, weighted by confidence.
  const heatBoxes = useMemo(() => {
    const wanted = (b) => b.source === "model" && (display.heatClass === "all" || b.classId === Number(display.heatClass));
    return (current?.boxes ?? []).filter(wanted).map((b) => ({ x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2, weight: b.confidence ?? 1 }));
  }, [current, display.heatClass]);

  /** classId -> { shown, total } for the current image. */
  const counts = useMemo(() => {
    const result = Object.fromEntries(classes.map((c) => [c.id, { shown: 0, total: 0 }]));
    for (const b of current?.boxes ?? []) {
      if (!result[b.classId]) continue;
      result[b.classId].total++;
      if (isVisible(b)) result[b.classId].shown++;
    }
    return result;
  }, [current, classes, isVisible]);

  // --- Box edits (always on the current image) ---
  const addBox = (corners) => {
    const box = normalizeBox({ id: newId(), confidence: null, source: "user", edited: false, ...corners }, current.width, current.height);
    commit([...current.boxes, box]);
    setSelectedId(box.id);
  };

  const updateBox = (id, patch) => {
    // A model box someone has changed counts as "edited", so cutoffs no longer hide it.
    const update = (b) => ({ ...b, ...patch, edited: b.source === "model" || b.edited });
    commit(current.boxes.map((b) => (b.id === id ? update(b) : b)));
  };

  const deleteBox = (id) => {
    commit(current.boxes.filter((b) => b.id !== id));
    setSelectedId(null);
  };

  const setClassOf = (id, classId) => {
    const box = current.boxes.find((b) => b.id === id);
    if (box && box.classId !== classId) updateBox(id, { classId });
  };

  // --- Files ---
  /** Download the visible boxes as `<image name>.txt` (YOLO) or `.json`. */
  const exportAs = (format) => {
    const name = `${stem(current.name)}.${format}`;
    if (format === "txt") {
      downloadText(name, toYoloTxt(visibleBoxes, current.width, current.height), "text/plain");
    } else {
      const data = toJson({ filename: current.name, width: current.width, height: current.height, classes, boxes: visibleBoxes });
      downloadText(name, JSON.stringify(data, null, 2), "application/json");
    }
    notify(`Saved ${name} (${visibleBoxes.length} boxes)`);
  };

  const importLabelsHere = (file) => {
    setSelectedId(null);
    importLabels(file);
  };

  /** Dropped images open; a single dropped label file goes onto the image dropped with it, or the current one. */
  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const files = [...e.dataTransfer.files];
    const labels = files.filter(isLabelFile);
    if (labels.length === 1) setSelectedId(null);
    addFiles(files, { labelFile: labels.length === 1 ? labels[0] : null });
  };

  const stepImage = (delta) => {
    const next = images[images.findIndex((i) => i.key === currentKey) + delta];
    if (next) setCurrentKey(next.key);
    return !!next;
  };

  useShortcuts({
    enabled: !!current,
    undo,
    redo,
    hasSelection: !!selected,
    deleteSelected: () => deleteBox(selected.id),
    isClass: (id) => id in classById,
    // With a box selected, a number key reclassifies it; otherwise it picks the class for new boxes.
    pressClass: (id) => (selected ? setClassOf(selected.id, id) : setDrawClass(id)),
    drawMode: () => setMode("draw"),
    selectMode: () => setMode("select"),
    cancel: () => {
      setMode("select");
      setSelectedId(null);
    },
    toggleEdges: () => setDisplayValue("edges", display.edges > 0 ? 0 : EDGES_ON),
    toggleStain: () => setDisplayValue("mode", display.mode === "stain" ? "color" : "stain"),
    toggleHeat: () => setDisplayValue("heat", display.heat > 0 ? 0 : HEAT_ON),
    fit: () => viewer.current?.fit(),
    toggleHideLow: () => setHideLow((v) => !v),
    toggleLabels: () => setShowLabels((v) => !v),
    stepImage,
  });

  return (
    <div
      className={`app ${dragOver ? "drag-over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragOver(false)}
      onDrop={onDrop}
    >
      <Toolbar
        classes={classes}
        mode={mode}
        onModeChange={setMode}
        drawClass={drawClass}
        onDrawClassChange={setDrawClass}
        current={current}
        actions={{
          openImages: addFiles,
          undo,
          redo,
          fit: () => viewer.current?.fit(),
          rerunModel: () => runModel(current, { asUndoStep: true }),
          importLabels: importLabelsHere,
          exportAs,
        }}
      />

      <ImageList images={images} currentKey={currentKey} isVisible={isVisible} onSelect={setCurrentKey} onRemove={removeImage} />

      <main className="stage">
        <div className="banners">
          {apiError && <div className="banner error">{apiError}</div>}
          {current?.error && <div className="banner error">{current.error}</div>}
          {current?.draftSavedAt && !current.dirty && (
            <div className="banner info">
              Restored your saved edits from {current.draftSavedAt.toLocaleString()}. Use “Re-run model” to start from fresh
              predictions.
            </div>
          )}
          {notice && <div className={`banner ${notice.kind}`}>{notice.text}</div>}
        </div>
        {current?.status === "predicting" && <div className="spinner">Running model…</div>}
        {!current && (
          <div className="empty">
            <p>Drop one or more thin-smear photos (JPG/PNG) anywhere, or click “Open images…”.</p>
            <p className="hint">The Phase 1 model suggests boxes; you correct them and export YOLO TXT or JSON.</p>
          </div>
        )}
        <Viewer
          ref={viewer}
          image={current?.img ?? null}
          width={current?.width ?? 0}
          height={current?.height ?? 0}
          boxes={visibleBoxes}
          classById={classById}
          selectedId={selectedId}
          onSelect={setSelectedId}
          mode={mode}
          drawClass={drawClass}
          onAddBox={addBox}
          onUpdateBox={updateBox}
          showLabels={showLabels}
          display={display}
          heatBoxes={heatBoxes}
        />
      </main>

      <aside className="panel">
        <ClassCutoffs
          classes={classes}
          counts={counts}
          cutoffFor={cutoffFor}
          onCutoffChange={(id, value) => setCutoffs((c) => ({ ...c, [id]: value }))}
          hideLow={hideLow}
          onHideLowChange={setHideLow}
          showLabels={showLabels}
          onShowLabelsChange={setShowLabels}
        />
        <DisplayPanel display={display} classes={classes} onChange={setDisplayValue} onReset={() => setDisplay(DEFAULT_DISPLAY)} />
        <SelectedBox
          box={selected}
          classes={classes}
          onClassChange={(classId) => setClassOf(selected.id, classId)}
          onDelete={() => deleteBox(selected.id)}
        />
        <BoxList
          boxes={visibleBoxes}
          classById={classById}
          selectedId={selectedId}
          onPick={(box) => {
            setSelectedId(box.id);
            viewer.current?.flyTo(box);
          }}
        />
        <ShortcutHelp numClasses={classes.length} />
      </aside>

      <footer>AI predictions are suggestions for human review, not validated malaria diagnoses.</footer>
    </div>
  );
}
