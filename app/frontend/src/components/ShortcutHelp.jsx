export default function ShortcutHelp({ numClasses }) {
  return (
    <section className="keys">
      <h2>Shortcuts</h2>
      <p>
        <kbd>V</kbd> select · <kbd>N</kbd> draw · <kbd>1</kbd>–<kbd>{Math.max(numClasses, 1)}</kbd> class · <kbd>Del</kbd> delete ·{" "}
        <kbd>⌘Z</kbd> undo · <kbd>⇧⌘Z</kbd> redo · <kbd>F</kbd> fit · <kbd>S</kbd> stain view · <kbd>E</kbd> edges · <kbd>M</kbd>{" "}
        heatmap · <kbd>H</kbd> hide low · <kbd>L</kbd> labels · scroll to zoom · drag empty space or hold <kbd>Space</kbd> to pan ·{" "}
        <kbd>↑</kbd>/<kbd>↓</kbd> previous/next image
      </p>
    </section>
  );
}
