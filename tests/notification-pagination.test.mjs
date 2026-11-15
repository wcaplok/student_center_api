import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deliveryPagination,deliveryWindow} from '../src/modules/notifications/pagination.mjs';

test('delivery pagination retains the legacy number, floor, default and clamp contract',()=>{
 const values=['','0','0.5','0.9','1','2.9','-1','-Infinity','Infinity','1e309','NaN','invalid','0x10','1e100','9223372036854775807'];
 for(const current of values)for(const pageSize of values){const query=new URLSearchParams({current,pageSize});const expected={current:Math.max(1,Math.floor(Number(query.get('current'))||1)),pageSize:Math.min(100,Math.max(1,Math.floor(Number(query.get('pageSize'))||20)))};assert.deepEqual(deliveryPagination(query),expected);}
 assert.equal(deliveryPagination(new URLSearchParams({pageSize:'0.5'})).pageSize,1);
 assert.equal(deliveryPagination(new URLSearchParams({pageSize:'2.9'})).pageSize,2);
});

test('SQL delivery windows match Array.slice and keep unbounded offsets out of PostgreSQL',()=>{
 const rows=Array.from({length:257},(_,i)=>i);
 for(const current of['1','2','3','20','999','Infinity','1e309','1e100','9223372036854775807','9007199254740991'])for(const pageSize of['1','7','7.9','0.5','100','Infinity']){const page=deliveryPagination(new URLSearchParams({current,pageSize})),window=deliveryWindow(page);assert.ok(BigInt(window.offset)<=9223372036854775807n);assert.ok(BigInt(window.limit)>=0n);const sqlEquivalent=rows.slice(Number(window.offset),Number(window.offset)+Number(window.limit));assert.deepEqual(sqlEquivalent,rows.slice((page.current-1)*page.pageSize,page.current*page.pageSize));}
});
