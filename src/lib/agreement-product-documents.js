import 'server-only';
import {createHash} from 'node:crypto';
import {getCatalogProduct} from '@/lib/estimator-store';

const sourceHosts = new Set(['occproduction.s3.us-east-2.amazonaws.com','rsfproduction.s3.us-east-2.amazonaws.com']);
const fail = message => Object.assign(new Error(message),{code:'VALIDATION'});
export function documentName(document) {
  try { return decodeURIComponent(new URL(document.canonical_url || document.original_url).pathname.split('/').pop()); }
  catch { return document.name || 'Product document'; }
}
export async function snapshotAgreementDocuments(estimate) {
  const ids=[...new Set((estimate.metadata?.lineItems||[]).map(line=>line.catalogProductId).filter(Boolean))];
  const products=await Promise.all(ids.map(id=>getCatalogProduct(id)));
  if(products.some(product=>!product))throw fail("A selected catalog product is missing. Restore it before preparing its paperwork.");
  return products.flatMap(product=>(product?.metadata?.documents||[]).map(document=>({...document,productId:product.id,productName:product.name})));
}
export async function resolveAgreementProductDocuments(documents, attachedDocuments=[]) {
  const results=[], hashes=new Set();
  for(const document of documents || []) {
    const name=documentName(document);
    const attached=attachedDocuments.find(attachment=>attachment.name===name);
    let bytes=attached?.bytes;
    if(!bytes) {
      try {
        const url=new URL(document.canonical_url || document.original_url);
        if(url.protocol!=='https:'||!sourceHosts.has(url.hostname))throw fail('Unrecognized product document source.');
        const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(10000)});
        if(!response.ok || Number(response.headers.get('content-length'))>30*1024*1024)throw fail('Product document unavailable.');
        bytes=Buffer.from(await response.arrayBuffer());
        if(bytes.length>30*1024*1024 || bytes.subarray(0,5).toString()!=='%PDF-')throw fail('Invalid product PDF.');
      }catch {throw fail(`The original ${name} for ${document.productName||'this product'} is unavailable. Attach that exact PDF to the estimate before creating a new Proposal. The Agreement cannot silently omit it.`);}
    }
    const hash=createHash('sha256').update(bytes).digest('hex');
    if(hashes.has(hash))continue;
    hashes.add(hash);
    results.push({id:document.id,name,kind:attached?.kind||(/warrant/i.test(name)?'warranty':'exhibit'),bytes,formFields:attached?.formFields||document.formFields||[]});
  }
  return results;
}
