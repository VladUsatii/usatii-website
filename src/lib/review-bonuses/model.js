export const normalizeName = (value) =>
  String(value || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
export function matchMentions(comment, people) {
  const tokens = normalizeName(comment).split(" ");
  const names = new Map();
  for (const person of people) {
    const full = normalizeName(person.name);
    for (const alias of [
      full,
      full.split(" ")[0],
      ...(person.aliases || []).map(normalizeName),
    ]) {
      if (alias.length < 2) continue;
      if (!names.has(alias)) names.set(alias, new Set());
      names.get(alias).add(person.key);
    }
  }
  const found = new Set(),
    ambiguous = new Set();
  for (let i = 0; i < tokens.length; i++) {
    let longest = "";
    for (const alias of names.keys()) {
      const words = alias.split(" ");
      if (
        alias.length > longest.length &&
        words.every((word, j) => tokens[i + j] === word)
      )
        longest = alias;
    }
    if (!longest) continue;
    const ids = names.get(longest);
    if (ids.size === 1) found.add([...ids][0]);
    else ambiguous.add(longest);
    i += longest.split(" ").length - 1;
  }
  return { workers: [...found].sort(), ambiguous: [...ambiguous] };
}
export function splitBonus(cents, workerKeys) {
  const keys = [...new Set(workerKeys)].sort();
  return keys.map((worker, i) => ({
    worker,
    cents: Math.floor(cents / keys.length) + (i < cents % keys.length ? 1 : 0),
  }));
}
export function reviewPool(review) {
  return review.reviewMediaItems?.some(
    (media) => media.thumbnailUrl && !media.videoUrl,
  )
    ? 12000
    : 10000;
}
