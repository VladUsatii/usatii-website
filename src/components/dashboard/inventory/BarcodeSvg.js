"use client";

import { QRCodeSVG } from "qrcode.react";
import { normalizeInventoryQrValue } from "@/lib/inventory-barcodes";

export function BarcodeSvg({ value, size = 168, color = "#0f172a", className = "" }) {
  const normalizedValue = normalizeInventoryQrValue(value);

  return (
    <QRCodeSVG
      value={normalizedValue}
      size={size}
      level="M"
      marginSize={1}
      bgColor="#FFFFFF"
      fgColor={color}
      title={`QR code ${normalizedValue}`}
      className={className}
      style={{ imageRendering: "pixelated" }}
    />
  );
}
