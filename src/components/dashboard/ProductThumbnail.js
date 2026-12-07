"use client";
/* Product thumbnails are already resized to WebP and cached by the authenticated image endpoint. */
/* eslint-disable @next/next/no-img-element */

import { useState } from "react";
import { Image as ImageIcon } from "lucide-react";

export function ProductThumbnail({product,className="h-12 w-12"}){
  const [failed,setFailed]=useState(false);
  const available=Boolean(product?.id&&product?.imageUrl&&!failed);
  return <span className={`grid shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 ${className}`} aria-hidden="true">{available?<img src={`/api/dashboard/catalog/${product.id}/image?v=${encodeURIComponent(product.updatedAt||"")}`} alt="" width="160" height="160" loading="lazy" decoding="async" fetchPriority="low" onError={()=>setFailed(true)} className="h-full w-full object-contain"/>:<ImageIcon className="h-4 w-4 text-slate-300"/>}</span>;
}
