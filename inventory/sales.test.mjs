import test from 'node:test';
import assert from 'node:assert/strict';
import { changeSale, totals, salesCSV, sellingFee } from '../frontend/src/inventory/saleMath.js';
const items=[{id:'a',qty:5,name:'Pika'}];
const sale={id:'s', itemId:'a', qty:2,price:30,cost:12,fee:3,showId:'show'};
test('direct sale, edit, and void adjust stock by the difference',()=>{
  const post=changeSale({items},null,sale);
  const edit=changeSale(post,sale,{...sale,qty:4});
  assert.equal(post.items[0].qty,3);
  assert.equal(edit.items[0].qty,1);
  assert.equal(edit.sales.length,1);
  assert.deepEqual(changeSale(edit,edit.sales[0],null),{items,sales:[]});
  assert.equal(items[0].qty,5);
});
test('no overselling, missing products or invalid quantity',()=>{
  for(const qty of [0,1.5,-1,6])assert.throws(()=>changeSale({items},null,{...sale,qty}));
  assert.throws(()=>changeSale({items:[]},null,sale),/no longer/);
  assert.deepEqual(changeSale({items},null,{...sale,itemId:null}).items,items);
});
test('actual profit includes fees and show expenses',()=>{
  const event={id:'show',name:'=SUM(1)',expenses:[{label:'Table fee',amount:7},{label:'Fuel',amount:16},{label:'Parking',amount:1},{label:'Food',amount:2}]};
  assert.equal(sellingFee(30,[{unit:'%',value:5},{unit:'$',value:1.5}]),3);
  assert.deepEqual(totals([sale],[event]),{units:2,revenue:60,cost:24,fees:6,overhead:26,profit:4});
  assert.match(salesCSV([sale],[event]),/"'=SUM/);
});
