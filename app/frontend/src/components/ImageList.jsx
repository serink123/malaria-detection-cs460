function statusText(image, isVisible) {
  if (image.status === "predicting") return "Running model…";
  if (image.status === "error") return "Error";
  const count = `${image.boxes.filter(isVisible).length} boxes`;
  if (image.dirty) return `${count} · edited`;
  if (image.draftSavedAt) return `${count} · draft`;
  return count;
}

export default function ImageList({ images, currentKey, isVisible, onSelect, onRemove }) {
  return (
    <aside className="images">
      <h2>Images ({images.length})</h2>
      {images.length === 0 && <p className="hint">Drop microscope photos here or use “Open images…”.</p>}
      <ul>
        {images.map((image) => (
          <li key={image.key} className={image.key === currentKey ? "current" : ""} onClick={() => onSelect(image.key)}>
            <img src={image.url} alt="" />
            <div>
              <div className="name" title={image.name}>
                {image.name}
              </div>
              <div className="sub">{statusText(image, isVisible)}</div>
            </div>
            <button
              className="x"
              title="Close image"
              onClick={(e) => {
                e.stopPropagation(); // don't also select the image being closed
                onRemove(image.key);
              }}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
