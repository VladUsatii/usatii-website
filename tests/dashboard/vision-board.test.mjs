import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {getDocument,OPS} from "pdfjs-dist/legacy/build/pdf.mjs";
import {renderVisionBoard} from "../../src/lib/vision-board-pdf.js";

const bytes = await readFile("public/nfc-tools.webp");
for (const [count,withWorkflow] of [[0,true],[2,true],[5,false],[5,true],[7,false],[60,false],[61,true]]) {
  test(`landscape vision board with ${count} products and workflow=${withWorkflow}`,async()=>{
    const materials = Array.from({length:count},(_,i)=>({caption:"Product "+i,category:"Software",unitCost:1234,bytes}));
    const data = await renderVisionBoard({project:"Loyalty",materials,workflow:withWorkflow?bytes:null});
    const pdf = await getDocument({data:new Uint8Array(data),isEvalSupported:false,useSystemFonts:true}).promise;
    try {
      assert.equal(pdf.numPages,Math.max(1,Math.ceil(count/60)));
      assert.equal((await pdf.getMetadata()).info.Author,"USATII");
      for (let i=1;i<=pdf.numPages;i++) {
        const page = await pdf.getPage(i);
        assert.deepEqual(page.view,[0,0,1440,810]);
        const content = (await page.getTextContent()).items;
        const text = content.map(item=>item.str).join(" ");
        assert.match(text,/Project Name: Loyalty/);
        assert.match(text,/Signature:/);
        assert.match(text,/Date:/);
        assert.doesNotMatch(text,/1234|REBUILDIT/i);
        const products = Math.min(60,count-(i-1)*60);
        const flow = withWorkflow && i===1;
        const labels = content.filter(item=>item.str.startsWith("Product "));
        assert.equal(labels.length,products);
        if (flow) assert.ok(labels.every(item=>item.transform[4]+item.width<=720));
        const ops = await page.getOperatorList();
        const images = ops.fnArray.filter(op=>op===OPS.paintImageXObject);
        assert.equal(images.length,1+products+Number(flow));
      }
    } finally {await pdf.destroy();}
  });
}
