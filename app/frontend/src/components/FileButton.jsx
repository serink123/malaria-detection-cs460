import { useRef } from "react";

/** A button that opens the file picker and calls onFiles with the chosen FileList. */
export default function FileButton({ accept, multiple = false, onFiles, children, ...buttonProps }) {
  const input = useRef(null);
  const onChange = (e) => {
    onFiles(e.target.files);
    e.target.value = ""; // so choosing the same file again still fires onChange
  };
  return (
    <>
      <button {...buttonProps} onClick={() => input.current.click()}>
        {children}
      </button>
      <input ref={input} type="file" accept={accept} multiple={multiple} hidden onChange={onChange} />
    </>
  );
}
