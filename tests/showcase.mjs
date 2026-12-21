// Temporary isolated preview. Ngrok must point only at the guarded listener.
import express from 'express'
import {randomBytes,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
if(process.env.NODE_ENV==='production')throw Error('Requires temporary private preview key')
const key=randomBytes(24).toString('hex')
Object.assign(process.env,{TEST_DB:'crm_test_'+randomUUID(),JWT_SECRET:randomBytes(48).toString('hex'),TWILIO_ACCOUNT_SID:''})
const {app,shutdown}=await import('../server.mjs')
const inner=app.listen(0,'127.0.0.1')
await once(inner,'listening')
const endpoint='http://127.0.0.1:'+inner.address().port+'/api'
async function api(cookie,action,fields={}){
 const r=await fetch(endpoint,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({action,...fields})})
 const body=await r.json()
 if(!r.ok)throw Error(action+' '+body.error)
 return {body,cookie:r.headers.get('set-cookie')?.split(';')[0]}
}
const {seedOwner}=await import('./owner-fixture.mjs')
const password=randomBytes(9).toString('base64url').slice(0,9)
await seedOwner(password)
const owner=(await api('','login',{login:'admin',password})).cookie
const unit='Rashi Fashion'
const manager=(await api(owner,'add',{name:'Preview Admin',branch:'Nagpur',phone:'0000000002'})).body
const admin=(await api('','login',manager)).cookie
const sales=(await api(admin,'add',{name:'Preview Enduser',unit,phone:'0000000003'})).body
const seller=(await api('','login',sales)).cookie
const {showroomDay}=await import('./showroom-day.mjs')
await showroomDay(api,admin,seller,unit)
if(process.argv.includes('--check')){
 const {default:assert}=await import('node:assert/strict')
 try{
  const state=async()=>(await api(admin,'state')).body
  const initial=await state()
  const ritu=initial.visits.find(v=>v.name==='Ritu')
  const zoya=initial.visits.find(v=>v.name==='Zoya')
  const asha=ritu.suggestion.id
  await api(admin,'assign',{id:ritu.id,staff:asha})
  const updated=await state()
  const after=updated.visits.find(v=>v.id===zoya.id)
  assert.equal(updated.team.find(p=>p.id===after.suggestion.id).name,'Kavita')
  await assert.rejects(api(admin,'assign',{id:zoya.id,staff:asha}))
  await api(seller,'release',{id:ritu.id})
  await api(seller,'finish',{id:ritu.id,status:'Purchased',feedback:'Great selection'})
  await api(admin,'sale',{id:ritu.id,sales:'145000',profit:'27000'})
  const end=await state()
  const before=initial.team.find(p=>p.id===asha),person=end.team.find(p=>p.id===asha)
  assert.ok(!person.busySince)
  assert.equal(person.sales-before.sales,145000)
  assert.equal(person.profit-before.profit,27000)
  assert.equal(person.tasks-before.tasks,1)
  const safe=(await api(seller,'state')).body
  assert.ok(!JSON.stringify(safe).includes('Great selection'))
  console.log('PASS Ritu assigned to Asha, Zoya now suggested Kavita, duplicate blocked, release, private feedback and sales credited')
 }finally{
  inner.close();inner.closeAllConnections();await shutdown()
 }
 process.exit(0)
}
const actors={owner,manager:admin,sales:seller}
const outer=express()
outer.disable('x-powered-by')
outer.use((req,res,next)=>{
 res.set({'Cache-Control':'no-store','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'})
 let domain=''
 try{domain=readFileSync('showcase-origin.log','utf8').replace(/^\uFEFF/,'').trim()}catch{}
 const local=req.headers.host==='127.0.0.1:5191'
 if(!local&&(!domain||'https://'+req.headers.host!==domain||req.headers['x-forwarded-proto']!=='https'))return res.sendStatus(403)
 if(req.method==='POST'&&req.headers.origin!==(local?'http://127.0.0.1:5191':domain))return res.sendStatus(403)
 res.locals.local=local
 next()
})
outer.get('/share',(req,res)=>res.type('html').send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rashi Fashion · Private Preview</title>
<style>*{box-sizing:border-box}body{font:16px system-ui;background:#2b091e;color:#fff8ef;display:grid;place-items:center;min-height:100dvh;margin:0}main{padding:30px;max-width:460px;width:100%}small{color:#e2b857;letter-spacing:2px}h1{font:42px Georgia;margin:20px 0 12px}p{color:#e9cedc;line-height:1.6}button{font:600 16px system-ui;border:0;background:#fff7f4;color:#40122b;cursor:pointer;padding:18px;border-radius:12px;display:flex;justify-content:space-between;width:100%;margin:12px 0}button:first-of-type{background:#e2b857}button:after{content:'→'}</style>
<main><small>PRIVATE PREVIEW · SAMPLE DATA</small><h1>Rashi Fashion Group</h1><p>Choose Admin to see 10 salespeople, 2 busy and 8 waiting customers. Return to this link to switch roles. Use sample details only.</p><button id="owner">Superadmin</button><button id="manager">Admin</button><button id="sales">Enduser</button><p id="msg"></p></main>
<script>for(const b of document.querySelectorAll('button'))b.onclick=async()=>{const r=await fetch('/open/'+b.id,{method:'POST',headers:{'X-Preview':location.hash.slice(1)}});if(r.ok)location.replace('/');else document.querySelector('#msg').textContent='Open the complete private link to sign in.'}</script>`))
outer.post('/open/:role',(req,res)=>{
 if(req.get('X-Preview')!==key||!Object.hasOwn(actors,req.params.role))return res.sendStatus(403)
 const opts={secure:!res.locals.local,httpOnly:true,sameSite:'strict',path:'/',maxAge:7200000}
 res.cookie('previewAccess',key,opts)
 res.cookie('previewSession',actors[req.params.role].slice(4),opts)
 res.sendStatus(200)
})
outer.use((req,res,next)=>{
 if(!req.headers.cookie?.split('; ').includes('previewAccess='+key))return res.sendStatus(403)
 next()
})
import {endpoints} from '../src/routes/endpoints.js'
outer.use('/api',express.json({limit:'48kb'}),async(req,res)=>{
 if(req.path!=='/')req.body.action=Object.keys(endpoints).find(action=>'/'+endpoints[action]===req.path)
 if(!['state','report','intake','requirement','assign','release','sale','availability','salesperson','removeSalesperson','branch','unit','photo','finish','logout','add','edit','remove'].includes(req.body?.action))return res.status(403).json({error:'Use the private preview link to switch roles. Account security changes are disabled.'})
 try{
  const result=await fetch(endpoint,{method:'POST',headers:{cookie:'crm='+(req.headers.cookie?.split('; ').find(c=>c.startsWith('previewSession='))?.slice(15)||''),'content-type':'application/json'},body:JSON.stringify(req.body)})
  if(req.body.action==='logout')res.clearCookie('previewSession')
  res.status(result.status).json(await result.json())
 }catch{res.status(503).json({error:'Preview unavailable'})}
})
outer.use(express.static(fileURLToPath(new URL('../../frontend/dist/',import.meta.url))))
const listener=outer.listen(5191,'127.0.0.1',()=>console.log('Open http://127.0.0.1:5191/share#'+key))
setTimeout(async()=>{listener.close();inner.close();await shutdown();process.exit()},7200000)
