/** Dropdown of classes, numbered as their 1–9 keyboard shortcuts. Calls onChange with the class id. */
export default function ClassSelect({ classes, value, onChange, title }) {
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))} title={title}>
      {classes.map((c) => (
        <option key={c.id} value={c.id}>
          {c.id + 1}. {c.name}
        </option>
      ))}
    </select>
  );
}
