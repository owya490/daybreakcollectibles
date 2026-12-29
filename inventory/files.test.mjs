import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,parseRows,workbook,exportColumns} from '../frontend/src/inventory/spreadsheets.js';
import {read,write} from '../frontend/node_modules/xlsx/xlsx.mjs';
const sample={sku:'000123',name:'Card, holo',category:'Singles',qty:2,cost:17,market:27,price:30};
test('XLSX and legacy binary XLS import from Inventory, preserving barcodes',async()=>{
  const bytes=await workbook([sample],[],exportColumns());
  const book=read(bytes);
  assert.deepEqual(book.SheetNames,['Summary','Inventory']);
  assert.equal(book.Sheets.Inventory.I2.v,30);
  for(const format of ['xls','xlsx']){
    const file=new File([format==='xls'?write(book,{bookType:'xls',type:'array'}):bytes],'stock.'+format);
    assert.deepEqual(parseRows(await readFile(file)),[sample]);
  }
});
test('CSV accepts alternate headers and rejects unsafe quantities or duplicate items',async()=>{
  const csv=async rows=>parseRows(await readFile(new File(['UPC,Product,Quantity,Wholesale,Retail\n'+rows],'test.csv')));
  assert.deepEqual(await csv('012,Example,3,$12.50,18'),[{sku:'012',name:'Example',qty:3,cost:12.5,price:18}]);
  await assert.rejects(csv('1,Example,-1,1,1'),/invalid/);
  await assert.rejects(csv('1,Example,2,1,1\n1,Example,1,2,3'),/duplicates/);
});
