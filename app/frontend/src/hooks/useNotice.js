import { useCallback, useState } from "react";

const NOTICE_MS = 5000;

/** A single short message banner. `notify(text, kind)` shows it; it hides itself after a few seconds. */
export default function useNotice() {
  const [notice, setNotice] = useState(null); // { text, kind: "info" | "warn" | "error" }
  const notify = useCallback((text, kind = "info") => {
    setNotice({ text, kind });
    // Only clear it if a newer message hasn't replaced it in the meantime.
    setTimeout(() => setNotice((n) => (n?.text === text ? null : n)), NOTICE_MS);
  }, []);
  return [notice, notify];
}
