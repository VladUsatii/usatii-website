"use client";

export const profilePhotoTypes = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";

export async function decodePhoto(file) {
  async function decode(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  let image;
  try {
    image = await decode(file);
  } catch {
    if (!/hei[cf]/i.test(file.name + " " + file.type))
      throw Error("This photo could not be opened. Try a different image.");
    const { heicTo } = await import("heic-to/csp");
    const result = await heicTo({
      blob: file,
      type: "image/jpeg",
      quality: 0.85,
    });
    image = await decode(result);
  }
  return image;
}

export async function saveProfilePhoto(file) {
  if (!file || !file.size || file.size > 32 * 1024 * 1024) throw new Error("Choose a photo up to 32 MB.");
  const image = await decodePhoto(file);
  const scale = Math.min(1, 768 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const jpeg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.9));
  if (!jpeg) throw new Error("Unable to prepare this photo. Try another image.");
  const path = "/api/dashboard/profile-photo";
  const response = await fetch(path, { method:"PATCH", headers:{"Content-Type":"image/jpeg"}, body:jpeg });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.profilePhotoUrl) throw new Error(result.error || "Unable to save your profile photo. Please try again.");
  return result.profilePhotoUrl;
}
