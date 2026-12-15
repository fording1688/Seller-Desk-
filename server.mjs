import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const cli=promisify(execFile), port=18965, host='127.0.0.1:'+port
const db=new DatabaseSync('desk.sqlite')
db.exec('CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY,v TEXT NOT NULL)')
const get=k=>JSON.parse(db.prepare('select v from state where k=?').get(k)?.v||'null')
const put=(k,v)=>db.prepare('insert or replace into state values(?,?)').run(k,JSON.stringify(v))
mkdirSync('media',{recursive:true})
if(!get('products'))put('products',[])
const valid=n=>/^[\w-]+\.(png|jpg)$/i.test(n)&&existsSync('media/'+n)
async function ziniao(args){
 try{const {stdout}=await cli(process.env.APPDATA+'/ziniaobrowser/cli/ziniao.exe',['browser',...args,'--json'],{windowsHide:true,timeout:60000,maxBuffer:8000000})
 const r=JSON.parse(stdout.trim().split(/\r?\n/).at(-1));if(r.ok)return r.data}catch{}
 throw Error('紫鸟调用失败，请检查本机客户端及授权')
}
async function sync(){
 const list=await ziniao(['list','--all'])
 if(!Array.isArray(list.items))throw Error('店铺列表格式异常')
 const stores=list.items.filter(s=>/amazon|亚马逊/i.test(s.platformName+' '+s.storeName)).map(s=>({id:String(s.storeId),name:s.storeName,platform:s.platformName}))
 put('stores',{stores,time:Date.now()});return stores.length
}
if(process.argv.includes('--sync')){console.log('Amazon stores:',await sync());process.exit(0)}
const snapshot=()=>({...get('stores'),products:get('products'),rev:get('rev')||0})
import {pull} from './listings.mjs'
import {refresh} from './ops.mjs'
const opsJobs=new Map()
async function updateOps(s){
 const job={busy:true,msg:'正在获取销售与 FBA 库存'}
 opsJobs.set(s.id,job)
 try{job.msg=await refresh(s,(k,v)=>put(k+':'+s.id,v))}
 catch(e){job.msg=e.message}finally{job.busy=false}
}
const jobs=new Map()
import {ads} from './ads.mjs'
const adJobs=new Map()
async function syncAds(s){
 const job={busy:true,msg:'检查广告授权'}
 adJobs.set(s.id,job)
 try{
 const report=await ads(s,msg=>job.msg=msg,get('pending:'+s.id),v=>put('pending:'+s.id,v))
 put('ads:'+s.id,report)
 job.msg='广告同步完成'
 }catch(e){job.failed=true;job.msg=e.message.slice(0,100)}finally{job.busy=false}
}
function catalog(){
 return (get('stores')?.stores||[]).map(s=>({id:s.id,name:s.name,...get('online:'+s.id),sales:get("sales:"+s.id),stock:get("stock:"+s.id),ops:opsJobs.get(s.id),job:jobs.get(s.id),ads:get('ads:'+s.id),adJob:adJobs.get(s.id)}))
}
async function syncOnline(stores){
 for(const s of stores)jobs.set(s.id,{busy:true,msg:'排队中'})
 for(const s of stores){
 const job=jobs.get(s.id)
 try{
 job.msg='核对紫鸟授权…'
 const items=await pull(s,(n,t)=>{job.msg='读取商品 '+n+' / '+t})
 put('online:'+s.id,{time:Date.now(),items})
 job.msg='完成，共 '+items.length+' 个 SKU'
 }catch(e){job.msg=e.message;job.failed=true}finally{job.busy=false}
 }
}

createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
 function send(data,type='application/json'){res.setHeader('Content-Type',type);res.end(type==='application/json'?JSON.stringify(data):data)}
 try{
 if(req.headers.host!==host)throw Error('请从本机访问')
 const p=req.url
 if(req.method==='GET'){
 if(p==='/')return send(readFileSync('index.html'),'text/html; charset=utf-8')
 if(p==='/catalog')return send(catalog())
 if(p==='/state')return send(snapshot())
 if(p.startsWith('/media/')&&valid(p.slice(7)))return send(readFileSync(p.slice(1)),p.endsWith('.png')?'image/png':'image/jpeg')
 res.writeHead(404);return res.end()
 }
 if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['x-desk']!=='1')throw Error('请求来源无效')
 let chunks=[],len=0;for await(const c of req){len+=c.length;if(len>10485760)throw Error('文件超过 10 MB');chunks.push(c)}
 const raw=Buffer.concat(chunks)
 if(p==='/image'){
 const ext=raw.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'png':raw.subarray(0,3).toString('hex')==='ffd8ff'?'jpg':null
 if(!ext)throw Error('只支持 PNG 或 JPG')
 const file=randomUUID()+'.'+ext;writeFileSync('media/'+file,raw);return send({file})
 }
 const b=JSON.parse(raw)
 if(p==='/ops'){
 const shops=(get('stores')?.stores||[]).filter(s=>!b.id||s.id===b.id)
 for(const s of shops)if(!opsJobs.get(s.id)?.busy)void updateOps(s)
 return send({started:true})
 }
 if(p==='/ads'){
 const shops=(get('stores')?.stores||[]).filter(s=>!b.id||s.id===b.id)
 if(!shops.length||shops.some(s=>adJobs.get(s.id)?.busy))throw Error('请检查店铺或等待广告同步完成')
 for(const s of shops)void syncAds(s)
 return send({started:true})
 }
 if(p==='/listings'){
 if([...jobs.values()].some(x=>x.busy))throw Error('正在同步，请稍候')
 const shops=(get('stores')?.stores||[]).filter(s=>!b.id||s.id===b.id)
 if(!shops.length)throw Error('请先同步店铺')
 void syncOnline(shops);return send({started:true})
 }
 if(p==='/sync')await sync()
 else if(p==='/open'){
 if(!get('stores')?.stores.some(s=>s.id===b.id))throw Error('请先选择店铺')
 await ziniao(['start','--id',b.id])
 }else if(p==='/save'){
 const {products,rev,stores=[]}=snapshot()
 if(rev!==b.rev)throw Error('其他窗口已更新，请备份当前输入后刷新')
 const x=b.product
 if(!x.name?.trim()||!Array.isArray(x.images)||!x.images.every(n=>typeof n==='string'&&valid(n)))throw Error('请检查名称及图片')
 if(x.store&&!stores.some(s=>s.id===x.store))throw Error('请重新选择店铺')
 const i=products.findIndex(t=>t.id===x.id)
 if(i<0){x.id=randomUUID();products.unshift(x)}else products[i]=x
 db.exec('BEGIN');try{put('products',products);put('rev',rev+1);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
 }else throw Error('未知操作')
 send(snapshot())
 }catch(e){res.statusCode=400;send({error:e.message})}
}).listen(port,'127.0.0.1',()=>console.log('http://'+host))
