const stampWidth = 0.24;
const stampHeight = 0.038;

export const librarySignatureInkFraction = 0.49;

export function librarySignaturePlacement(position, field) {
  const { pageWidth, pageHeight } = field || position;
  // Keep the stamp at its letter-page physical size, independent of sheet size/rotation.
  const physicalSize = pageWidth > 0 && pageHeight > 0;
  const baseWidth = physicalSize ? stampWidth * 612 / pageWidth : stampWidth;
  const baseHeight = physicalSize ? stampHeight * 792 / pageHeight : stampHeight;
  if (field) {
    const fit = Math.min(1, field.width / baseWidth, field.height / baseHeight);
    const defaultWidth = physicalSize ? baseWidth * fit : Math.min(field.width, stampWidth);
    const defaultHeight = physicalSize ? baseHeight * fit : Math.min(field.height, stampHeight);
    const defaultY = field.y + (field.height - defaultHeight) / 2;
    const width = position.width ?? defaultWidth;
    const height = position.height ?? defaultHeight;
    return {
      ...field,
      x: Math.max(0, Math.min(1 - width, position.x ?? field.x)),
      y: Math.max(0, Math.min(1 - height, position.y ?? defaultY)),
      width,
      height,
    };
  }
  const width = position.width ?? Math.min(1, baseWidth, baseWidth / baseHeight);
  const height = position.height ?? width * baseHeight / baseWidth;
  return {
    ...position,
    x: Math.max(0, Math.min(position.x, 1 - width)),
    y: Math.max(0, Math.min(position.y, 1 - height)),
    width,
    height,
  };
}

export function scaleLibrarySignature(stamp, scale) {
  const maximum = Math.min((1 - stamp.x) / stamp.width, (1 - stamp.y) / stamp.height);
  const minimum = Math.max(Math.min(stamp.width, 0.025) / stamp.width, Math.min(stamp.height, 0.012) / stamp.height);
  const factor = Math.min(maximum, Math.max(minimum, scale));
  return { width: stamp.width * factor, height: stamp.height * factor };
}
