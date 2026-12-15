import {pull,cli} from './listings.mjs'
const zone='America/Los_Angeles',market='ATVPDKIKX0DER'
export function dates(){
 const today=new Date().toLocaleDateString('sv-SE',{timeZone:zone})
 const midnight=n=>{
 const d=new Date(Date.parse(today)-n*86400000)
 const offset=new Intl.DateTimeFormat('en',{timeZone:zone,timeZoneName:'longOffset'}).formatToParts(new Date(+d+10*3600000)).find(p=>p.type==='timeZoneName').value.slice(3)
 return d.toISOString().slice(0,10)+'T00:00:00'+offset
 }
 return [midnight(14),midnight(0)]
}
export async function refresh(shop,save){
 return pull(shop,()=>{},async(call,headers)=>{
 const errors=[]
 async function request(path,q,doc){
 try{return await call('http','GET','/proxy/na/'+path,'--module','amazon-sp-api','--headers',JSON.stringify(headers),'--query',JSON.stringify({marketplaceIds:market,...q}))}
 catch(e){await cli('apimodels','get','--path','amazon-sp-api '+doc).catch(()=>{});throw e}
 }
 try{
 const data=await request('sales/v1/orderMetrics',{interval:dates().join('--'),granularity:'Day',granularityTimeZone:zone},'sales-api operations getOrderMetrics')
 if(!Array.isArray(data)||data.length!==14)throw Error('日数据不完整')
 const days=data.map(x=>({date:x.interval.slice(0,10),sales:+x.totalSales.amount,orders:x.orderCount,units:x.unitCount})).sort((a,b)=>a.date.localeCompare(b.date))
 if(days.some(d=>![d.sales,d.orders,d.units].every(Number.isFinite))||new Set(days.map(d=>d.date)).size!==14)throw Error('日数据异常')
 save('sales',{days,time:Date.now()})
 }catch(e){errors.push('销售 '+e.message)}
 try{
 const inv={},seen=new Set()
 let nextToken
 do{
 const r=await request('fba/inventory/v1/summaries',{details:true,granularityType:'Marketplace',granularityId:market,...(nextToken?{nextToken}:{})},'fba-inventory-api operations getInventorySummaries')
 for(const row of r.inventorySummaries){
 const d=row.inventoryDetails
 if(!row.sellerSku||!Number.isFinite(d?.fulfillableQuantity))throw Error('库存字段不完整')
 const a=inv[row.sellerSku]??={qty:0,inbound:0}
 a.qty+=d.fulfillableQuantity
 a.inbound+=(d.inboundShippedQuantity||0)+(d.inboundReceivingQuantity||0)
 }
 nextToken=r.pagination?.nextToken
 if(nextToken&&seen.has(nextToken))throw Error('库存分页重复')
 seen.add(nextToken)
 }while(nextToken)
 save('stock',{time:Date.now(),inv})
 }catch(e){errors.push('库存 '+e.message)}
 return errors.join(' · ')||'销售和 FBA 库存已更新'
 })
}
