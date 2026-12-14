import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { catalogPictureForWrite, catalogPictureBytes, catalogPictureUrl } from "../../src/lib/catalog-picture.js";

test("catalog pictures fit the product row and stay out of estimate JSON", async () => {
  const picture = (await sharp({create:{width:1800,height:1200,channels:3,background:"white"}}).jpeg().toBuffer()).toString("base64");
  const stored = await catalogPictureForWrite({picture});
  const {format,width,height} = await sharp(catalogPictureBytes(stored)).metadata();
  assert.deepEqual([format,width,height], ["webp",960,640]);
  const imageUrl = catalogPictureUrl({id:12,image_url:stored});
  assert.equal(imageUrl,"/api/dashboard/catalog/12/image");
  assert.equal(await catalogPictureForWrite({imageUrl}, "12"),null);
  assert.equal(await catalogPictureForWrite({unitPrice:5}, "12"),null);
  assert.equal(await catalogPictureForWrite({imageUrl:""}, "12"),"");
  assert.equal(await catalogPictureForWrite({imageUrl:"https://example.com/product.jpg"}),"https://example.com/product.jpg");
  await assert.rejects(catalogPictureForWrite({picture:"invalid"}),{code:"VALIDATION"});
});

test("NFC Tools artwork fills only the missing software image", async () => {
  const { catalogPictureSource } = await import("../../src/lib/catalog-picture.js");
  const row = {id:2,category:"Software",subcategory:"NFC Tools",name:"Programming Software"};
  assert.equal(catalogPictureUrl(row), "/api/dashboard/catalog/2/image");
  assert.equal((await sharp(catalogPictureBytes(await catalogPictureSource(row))).metadata()).format,"webp");
  assert.equal(await catalogPictureSource({...row,image_url:"https://example.com/custom.jpg"}),"https://example.com/custom.jpg");
  assert.equal(catalogPictureUrl({...row,name:"NFC Puck"}),"");
});
