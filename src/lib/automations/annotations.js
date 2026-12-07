export const annotationKinds = {
  label: { name: 'Text label', height: 64 },
  note: { name: 'Sticky note', height: 128 },
  divider: { name: 'Section divider', height: 48 },
};
export const annotationWidth = 240;

export function boardAnnotations(definition) {
  if (Array.isArray(definition.annotations)) return definition.annotations;
  return [];
}
