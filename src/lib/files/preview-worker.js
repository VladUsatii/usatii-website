const rowLimit = 200;
const columnLimit = 40;
const textLimit = 120_000;

async function workbookPreview(bytes, extension) {
  const { read, utils } = await import("xlsx");
  const delimiter = extension === "csv" ? "," : extension === "tsv" ? "\t" : undefined;
  const source = delimiter ? new TextDecoder().decode(bytes) : bytes;
  const workbook = read(source, {
    type: delimiter ? "string" : "array",
    FS: delimiter, raw: Boolean(delimiter), sheetRows: rowLimit,
    cellHTML: false, cellFormula: false, bookVBA: false,
  });
  const visibleSheets = workbook.SheetNames.filter((_, index) => !workbook.Workbook?.Sheets?.[index]?.Hidden);
  let textRemaining = 2_000_000;
  return {
    sheets: visibleSheets.slice(0, 30).map((name) => {
      const sheet = workbook.Sheets[name];
      if (!sheet?.["!ref"]) return { name, rows: [], columns: [], firstRow: 1 };
      const { s, e } = utils.decode_range(sheet["!ref"]);
      const endRow = Math.min(e.r, s.r + rowLimit - 1);
      const endColumn = Math.min(e.c, s.c + columnLimit - 1);
      const columns = Array.from({ length: endColumn - s.c + 1 }, (_, index) => utils.encode_col(s.c + index));
      let cellsLimited = false;
      const rows = Array.from({ length: endRow - s.r + 1 }, (_, index) =>
        columns.map((column) => {
          const cell = sheet[`${column}${s.r + index + 1}`];
          const value = String(cell?.w ?? cell?.v ?? "");
          const shown = value.slice(0, Math.min(500, textRemaining));
          textRemaining -= shown.length;
          cellsLimited ||= shown.length < value.length;
          return shown;
        }));
      return { name, rows, columns, firstRow: s.r + 1, limited: cellsLimited || Boolean(sheet["!fullref"]) || endColumn < e.c || endRow < e.r };
    }),
    limited: visibleSheets.length > 30,
  };
}

self.onmessage = async ({ data: { bytes, kind, extension } }) => {
  try {
    let preview;
    if (kind === "heic") {
      const { heicTo } = await import("heic-to/next");
      const image = await heicTo({ blob: new Blob([bytes]), type: "image/jpeg", quality: 0.8 });
      self.postMessage({ image });
      return;
    }
    if (kind === "sheet") {
      preview = await workbookPreview(bytes, extension);
    } else if (kind === "word") {
      const { default: mammoth } = await import("mammoth/mammoth.browser");
      const { value } = await mammoth.extractRawText({ arrayBuffer: bytes });
      preview = { text: value.slice(0, textLimit), limited: value.length > textLimit };
    } else {
      const { default: JSZip } = await import("jszip");
      const archive = await JSZip.loadAsync(bytes);
      const entries = Object.keys(archive.files);
      preview = { entries: entries.slice(0, 500), limited: entries.length > 500 };
    }
    self.postMessage({ preview });
  } catch {
    self.postMessage({ error: "Preview unavailable. Try downloading the file." });
  }
};
