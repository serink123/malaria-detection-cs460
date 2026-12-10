// Small browser helpers for opening images and saving files.

export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The browser could not open this image."));
    img.src = url;
  });
}

/** Save `text` as a file called `name` through the browser's download. */
export function downloadText(name, text, mimeType) {
  const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
