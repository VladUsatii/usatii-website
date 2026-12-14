import { catalogPictureBytes } from "@/lib/catalog-picture";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { customerActor } from "@/lib/customers-route";
import { getCatalogProductImage } from "@/lib/estimator-store";

export const runtime="nodejs";
const MAX_SOURCE_BYTES=15*1024*1024;

function safeRemoteUrl(value){
  try{
    const url=new URL(value);
    const hostname=url.hostname.toLowerCase();
    if(url.protocol!=="https:"||hostname==="localhost"||hostname.endsWith(".local")||hostname==="0.0.0.0"||hostname==="::1"||/^127\./.test(hostname)||/^10\./.test(hostname)||/^192\.168\./.test(hostname)||/^169\.254\./.test(hostname)||/^172\.(1[6-9]|2\d|3[01])\./.test(hostname))return null;
    return url;
  }catch{return null;}
}

async function aclOriginalGET(_request,{params}){
  const actor=await customerActor();
  if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});
  const {id}=await params,item=await getCatalogProductImage(id),url=safeRemoteUrl(item?.imageUrl);
  const picture = catalogPictureBytes(item?.imageUrl);
  if (picture) return new NextResponse(picture, {headers: {
    "Content-Type": "image/webp", "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff",
  }});
  if(!url)return NextResponse.json({error:"Product image not found."},{status:404});
  try{
    const source=await fetch(url,{next:{revalidate:86400},signal:AbortSignal.timeout(10000)});
    const declaredSize=Number(source.headers.get("content-length")||0),contentType=source.headers.get("content-type")||"";
    if(!source.ok||!contentType.startsWith("image/")||declaredSize>MAX_SOURCE_BYTES)return NextResponse.json({error:"Product image is unavailable."},{status:502});
    const input=Buffer.from(await source.arrayBuffer());
    if(input.length>MAX_SOURCE_BYTES)return NextResponse.json({error:"Product image is too large."},{status:413});
    const output=await sharp(input,{limitInputPixels:40_000_000}).rotate().resize({width:160,height:160,fit:"inside",withoutEnlargement:true}).webp({quality:76,effort:4}).toBuffer();
    return new NextResponse(output,{headers:{"Content-Type":"image/webp","Cache-Control":"public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000","Content-Length":String(output.length),"X-Content-Type-Options":"nosniff"}});
  }catch{return NextResponse.json({error:"Product image is unavailable."},{status:502});}
}

export const GET = withPageAcl("/api/dashboard/catalog/[id]/image", "GET", aclOriginalGET);
