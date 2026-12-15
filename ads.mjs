import {cli} from './listings.mjs'
import {gunzipSync} from 'node:zlib'
import {setTimeout as wait} from 'node:timers/promises'
const keys=['impressions','clicks','cost','sales7d','purchases7d']
export function aggregate(rows){
 const map=new Map()
 for(const r of rows){
  if(!r.advertisedSku||keys.some(k=>r[k]==null||!Number.isFinite(+r[k])))throw Error('广告报告字段不完整')
  const a=map.get(r.advertisedSku)||Object.fromEntries(keys.map(k=>[k,0]))
  for(const k of keys)a[k]+=+r[k]
  map.set(r.advertisedSku,a)
 }
 return Object.fromEntries(map)
}
export async function ads(shop,progress,pending,remember){
 const sid=(await cli('session','start','--agent','other','--model','other','--summary','美国站商品推广报表')).cli_session_id
 if(!sid)throw Error('紫鸟连接失败')
 const call=(...a)=>cli(...a,'--session',sid)
 try{
 const match=x=>String(x.browser_id??x.seller_account_id??x.store_id??x.account_id)===shop.id
 if(!(await call('account','stores')).some(match))throw Error('请核对店铺')
 if(!(await call('account','platform-auths','--platform-type','amazon-ads-api')).some(match))throw Error('请在紫鸟开通广告授权')
 const headers={'X-Account-Id':shop.id}
 async function request(method,path,body){
  try{return await call('http',method,'/proxy/na/'+path,'--module','amazon-ads-api','--headers',JSON.stringify(headers),...(body?['--body',JSON.stringify(body)]:[]))}
  catch(e){
   const op=path==='v2/profiles'?'profiles operations listProfiles':'reporting operations '+(body?'create':'get')+'AsyncReport'
   await cli('apimodels','get','--path','amazon-ads-api '+op).catch(()=>{})
   throw e
  }
 }
 const profiles=await request('GET','v2/profiles')
 const us=profiles.filter(x=>x.countryCode==='US'&&x.accountInfo?.type==='seller'&&x.currencyCode==='USD')
 if(us.length!==1||!us[0].profileId)throw Error('未匹配唯一美国站卖家广告账户')
 headers['Amazon-Advertising-API-Scope']=String(us[0].profileId)
 const today=new Date().toLocaleDateString('sv-SE',{timeZone:us[0].timezone||'America/Los_Angeles'})
 const day=n=>new Date(Date.parse(today)-86400000*n).toISOString().slice(0,10)
 const startDate=day(30),endDate=day(1)
 progress('申请商品推广报告')
 headers['Content-Type']='application/vnd.createasyncreportrequest.v3+json'
 const resume=pending?.endDate===endDate && pending?.id
 const {reportId}=resume?{reportId:resume}:await request('POST','reporting/reports',{name:'Desk US SP '+endDate,startDate,endDate,configuration:{adProduct:'SPONSORED_PRODUCTS',reportTypeId:'spAdvertisedProduct',groupBy:['advertiser'],columns:['date','advertisedSku',...keys],timeUnit:'DAILY',format:'GZIP_JSON'}})
 if(!reportId)throw Error('未收到报告编号')
 remember({id:reportId,endDate})
 delete headers['Content-Type']
 for(let i=1;i<=10;i++){
  progress('等待广告报告 · '+i+'/10')
  if(!resume||i>1)await wait(60000)
  const r=await request('GET','reporting/reports/'+encodeURIComponent(reportId))
  if(r.status==='FAILED'){remember(null);throw Error('广告报告生成失败')}
  if(r.status!=='COMPLETED')continue
  const url=new URL(r.url)
  if(url.protocol!=='https:'||!url.hostname.endsWith('.amazonaws.com'))throw Error('请核对报告下载域名')
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(60000)})
  if(!res.ok)throw Error('广告报告下载失败')
  const data=Buffer.from(await res.arrayBuffer())
  const rows=JSON.parse(data[0]===31?gunzipSync(data):data)
  const report={startDate,endDate,time:Date.now(),metrics:aggregate(rows),daily:Object.fromEntries(Object.entries(Object.groupBy(rows,x=>x.date)).map(([day,rs])=>[day,aggregate(rs)]))}
  remember(null);return report
 }
 throw Error('报告生成超时，请稍后重试')
 }finally{await cli('session','end',sid).catch(()=>{})}
}
