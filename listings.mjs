import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const run=promisify(execFile)
const exe=process.env.APPDATA+'/ziniaobrowser/env-kit/agentic/dist/resources/codex/bin/ziniao-cli.exe'
export async function cli(...args){
 let stdout=''
 try{({stdout}=await run(exe,args,{windowsHide:true,timeout:90000,maxBuffer:32000000}))}
 catch(e){stdout=e.stdout||e.stderr||''}
 if(/禁止当前ip/i.test(stdout))throw Error('紫鸟 40004：当前出口 IP 不在应用白名单内')
 if(/config init|配置文件/.test(stdout))throw Error('请先在本机授权紫鸟 CLI')
 let r;try{r=JSON.parse(stdout)}catch{throw Error('紫鸟 '+args[0]+' 调用未成功 '+(stdout.match(/HTTP \d+/)?.[0]||''))}
 return unwrap(r)
}
function unwrap(r){
 for(let i=0;i<6;i++){
 if(typeof r==='string'){try{r=JSON.parse(r)}catch{break}}
 if(!r||Array.isArray(r))break
 if(Number(r.error_code)>0||r.ok===false||r.error||r.errors?.length||Number(r.ret)>0||Number(r.statusCode)>=400)throw Error('紫鸟或 Amazon 接口错误 '+(r.ret||r.statusCode||r.error?.reasonCode||r.errors?.[0]?.code||'请检查平台授权'))
 if(r.payload?.inventorySummaries)return {...r.payload,pagination:r.pagination??r.payload.pagination}
 const next=r.data??r.body??r.result??r.payload
 if(next==null||r.items||r.sku)break
 r=next
 }
 return r
}
const market='ATVPDKIKX0DER'
const rows=r=>Array.isArray(r)?r:r?.items||r?.list||r?.records||r?.stores
export async function collect(fetchPage,progress){
 const result=new Map(),seen=new Set()
 let token='',total
 do{
 const batch=await fetchPage(token)
 if(!Array.isArray(batch.items)||!Number.isInteger(batch.numberOfResults))throw Error('商品接口响应格式不完整')
 total??=batch.numberOfResults
 if(total!==batch.numberOfResults)throw Error('同步期间商品总数发生变化，请重试')
 for(const row of batch.items){
 if(!row.sku||result.has(row.sku))throw Error('分页 SKU 重复或缺失，已保留原数据')
 const s=row.summaries?.find(x=>x.marketplaceId===market)||{}
 const offer=row.offers?.find(x=>x.marketplaceId===market&&x.offerType==='B2C')||row.offers?.find(x=>x.marketplaceId===market)
 const stock=row.fulfillmentAvailability||[]
 result.set(row.sku,{sku:row.sku,asin:s.asin,name:s.itemName,price:offer?.price?.amount,currency:offer?.price?.currencyCode,status:s.status?.join(' / '),image:s.mainImage?.link,channel:stock.map(a=>a.fulfillmentChannelCode).join(', '),qty:stock.length&&stock.every(a=>typeof a.quantity==='number')?stock.reduce((n,a)=>n+a.quantity,0):null})
 }
 progress(result.size,total)
 token=batch.pagination?.nextToken
 if(token&&seen.has(token))throw Error('分页标记重复')
 seen.add(token)
 if(token)await new Promise(r=>setTimeout(r,400))
 }while(token)
 if(!total||result.size!==total)throw Error('结果为空或未取全，保留上次快照 '+result.size+'/'+total)
 return [...result.values()]
}
export async function pull(shop,progress,read){
 const s=await cli('session','start','--agent','other','--model','other','--summary','Amazon Desk 美国站商品同步')
 const sid=s.cli_session_id
 if(!sid)throw Error('未能创建紫鸟任务')
 const call=(...a)=>cli(...a,'--session',sid)
 try{
 const stores=rows(await call('account','stores'))
 if(!stores)throw Error('店铺名单格式异常')
 const match=stores.find(x=>String(x.browser_id??x.store_id)===shop.id)
 if(!match)throw Error('授权应用内未匹配到此店铺 ID')
 const auth=rows(await call('account','platform-auths','--platform-type','amazon-sp-api'))
 if(!auth)throw Error('无法解析 SP-API 授权表')
 const a=auth.find(x=>String(x.browser_id??x.account_id??x.store_id??x.seller_account_id)===shop.id&&(!x.region||x.region.toUpperCase()==='NA'))
 if(!a)throw Error('请在紫鸟为本店授权 Amazon SP-API')
 const headers={'X-Account-Id':shop.id}
 if(a.extend_info?.authorization_mode==='site'){
 if(!(a.extend_info.sites||a.sites||[]).some(x=>x.marketplace_id===market))throw Error('请授权美国站')
 headers['X-Amazon-Marketplace-Id']=market
 }
 if(read)return await read(call,headers)
 const site=a.sites?.find(x=>x.marketplace_id===market)
 const seller=site?.selling_partner_id||a.selling_partner_id
 const links=seller?[{account_id:shop.id,selling_partner_id:seller}]:rows(await call('dhttp','GET','/skills/store-auths','--query',JSON.stringify({account_id:shop.id,module:'amazon-sp-api'})))
 const sellers=new Set(links?.filter(x=>String(x.account_id)===shop.id&&x.selling_partner_id).map(x=>x.selling_partner_id))
 if(sellers.size!==1)throw Error('未取得唯一卖家编号')
 const url='/proxy/na/listings/2021-08-01/items/'+encodeURIComponent([...sellers][0])
 return await collect(token=>call('http','GET',url,'--module','amazon-sp-api','--headers',JSON.stringify(headers),'--query',JSON.stringify({marketplaceIds:market,includedData:'summaries,offers,fulfillmentAvailability',pageSize:20,...(token?{pageToken:token}:{})})),progress)
 }finally{await cli('session','end',sid).catch(()=>{})}
}
