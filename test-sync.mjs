import {collect} from './listings.mjs'
import assert from 'node:assert/strict'
const row=sku=>({sku,summaries:[{marketplaceId:'ATVPDKIKX0DER',itemName:sku}],fulfillmentAvailability:[{quantity:0}]})
const r=await collect(async t=>({numberOfResults:2,items:[row(t||'a')],pagination:t?{}:{nextToken:'b'}}),()=>{})
assert.equal(r.length,2);assert.equal(r[0].qty,0)
await assert.rejects(collect(async()=>({numberOfResults:2,items:[row('a')]}),()=>{}))
await assert.rejects(collect(async()=>({numberOfResults:2,items:[row('a'),row('a')]}),()=>{}))
console.log('pagination OK')
