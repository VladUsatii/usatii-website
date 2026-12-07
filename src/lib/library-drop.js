function readEntry(entry) {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function readChildren(entry) {
  const reader = entry.createReader();
  const children = [];
  while (true) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return children;
    children.push(...batch);
  }
}

export function captureLibraryDrop(transfer) {
  const items = Array.from(transfer.items || []).filter((item) => item.kind === "file");
  return items.length
    ? items.map((item) => item.webkitGetAsEntry?.() || item.getAsFile()).filter(Boolean)
    : Array.from(transfer.files);
}

export async function importLibraryDrop(entries, parentId, { createFolder, uploadFile }) {
  const errors = [];
  async function visit(nodes, destination) {
    for (const node of nodes) {
      try {
        if (node.isDirectory) {
          const children = await readChildren(node);
          const folder = await createFolder(node.name, destination);
          await visit(children, folder.id);
        } else {
          await uploadFile(node.isFile ? await readEntry(node) : node, destination);
        }
      } catch (error) {
        errors.push(`${node.name}: ${error.message}`);
      }
    }
  }
  await visit(entries, parentId);
  return errors;
}
