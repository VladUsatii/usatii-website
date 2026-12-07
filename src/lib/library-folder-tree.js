export function orderFolders(folders) {
  const children = new Map();
  for (const folder of folders) {
    const key = folder.parentId || "";
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(folder);
  }
  const result = [];
  function visit(id, names) {
    for (const folder of children.get(id) || []) {
      const path = [...names, folder.name];
      result.push({ ...folder, depth: names.length, path: path.join(" / ") });
      visit(folder.id, path);
    }
  }
  visit("", []);
  return result;
}
