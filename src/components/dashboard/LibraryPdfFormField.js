export function isEditablePdfField(field) {
  if (!field.fieldName || field.readOnly || field.hidden) return false;
  if (field.fieldType === "Tx") return !field.password && !field.fileSelect;
  if (field.fieldType === "Btn") return field.checkBox && !field.radioButton;
  return field.fieldType === "Ch";
}

export default function LibraryPdfFormField({ field, page, values, onChange, disabled, placing }) {
  const label = field.alternativeText || field.fieldName;
  const position = {
    left: `${field.x / page.width * 100}%`, top: `${field.y / page.height * 100}%`,
    width: `${field.width / page.width * 100}%`, height: `${field.height / page.height * 100}%`,
    fontSize: `${Math.min(field.height * 0.8, (field.defaultAppearanceData?.fontSize || 12) * 1.35) / page.width * 100}cqw`,
    textAlign: ["left", "center", "right"][field.textAlignment] || "left",
  };
  const base = `absolute z-[5] m-0 resize-none p-0 leading-none outline-none focus:ring-1 focus:ring-amber-600 ${placing ? "pointer-events-none" : ""}`;
  const props = {
    "aria-label": label, title: label, style: position, disabled: disabled || placing,
    onClick: (event) => event.stopPropagation(),
  };
  const draft = values?.[field.fieldName];

  if (field.checkBox) {
    const original = field.fieldValue === field.exportValue;
    return <input {...props} type="checkbox" checked={draft ?? original}
      className={`${base} cursor-pointer accent-amber-700`}
      onChange={(event) => onChange(field.fieldName, event.target.checked, original)} />;
  }

  if (field.fieldType === "Ch") {
    const options = field.options || [];
    const original = Array.isArray(field.fieldValue) ? field.fieldValue : [];
    const value = draft ?? original;
    if (field.combo && (field.fieldFlags & 0x40000)) {
      const listId = `library-pdf-options-${field.id}`;
      return <>
        <input {...props} list={listId} value={value[0] ?? ""} maxLength={1000}
          className={`${base} border-0 bg-white text-black`}
          onChange={(event) => onChange(field.fieldName, event.target.value ? [event.target.value] : [], original)} />
        <datalist id={listId}>{options.map((option, index) =>
          <option key={index} value={option.exportValue} label={option.displayValue} />)}</datalist>
      </>;
    }
    return <select {...props} multiple={field.multiSelect} size={field.combo ? undefined : Math.max(2, options.length)}
      value={field.multiSelect ? value : value[0] ?? ""}
      className={`${base} border-0 bg-white text-black`}
      onChange={(event) => onChange(field.fieldName, Array.from(event.target.selectedOptions, (option) => option.value), original)}>
      {field.combo && !value.length && <option value="" disabled />}
      {options.map((option, index) => <option key={index} value={option.exportValue}>{option.displayValue}</option>)}
    </select>;
  }

  const original = field.fieldValue ?? "";
  const value = draft ?? original;
  const Field = field.multiLine ? "textarea" : "input";
  return <Field {...props} value={value} maxLength={Math.min(field.maxLen || 1000, 1000)}
    className={`${base} border-0 focus:bg-white focus:text-black ${value !== original ? "bg-white text-black" : "bg-amber-100/25 text-transparent"}`}
    onChange={(event) => onChange(field.fieldName, event.target.value, original)} />;
}
