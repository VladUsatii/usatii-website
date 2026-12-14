import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {getDocument,OPS} from "pdfjs-dist/legacy/build/pdf.mjs";
import {renderVisionBoard} from "../../src/lib/vision-board-pdf.js";

test("vision boards reserve half a sheet for workflow art and paginate the included products",async()=>{
  const bytes = await readFile("public/nfc-tools.webp");
  const materials = Array.from({length:5},(_,i)=>({caption:"Product "+i,category:"Software",unitCost:1234,bytes}));
  for (const workflow of [null,bytes]) {
    const data = await renderVisionBoard({project:"Loyalty",operator:"Example",materials,workflow});
    const pdf = await getDocument({data:new Uint8Array(data),isEvalSupported:false}).promise;
    try {
      assert.equal(pdf.numPages,2);
      for (let i=1;i<=2;i++) {
        const page = await pdf.getPage(i);
        const text = (await page.getTextContent()).items.map(item=>item.str).join(" ");
        assert.match(text,/Loyalty/);
        assert.match(text,/USATII/);
        assert.doesNotMatch(text,/1234|REBUILDIT/i);
        assert.equal(text.includes("WORKFLOW"), Boolean(workflow && i===1));
        assert.equal(text.includes("Product 2"),i===(workflow?2:1));
        const ops = await page.getOperatorList();
        const images = ops.fnArray.filter(op=>op===OPS.paintImageXObject);
        assert.equal(images.length,1 + (workflow ? 3 : (i===1 ? 4 : 1)));
      }
    } finally {await pdf.destroy();}
  }
});
