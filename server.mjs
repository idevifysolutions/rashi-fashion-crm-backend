import {sendCode,verifyCode,smsAvailable} from './sms.mjs'
import {identity} from './identity.mjs'
import {serial,expand,floor,floorWrite} from './operations.mjs'
import {enroll,verify,byLogin} from './browser-login.mjs'
import {createHmac} from 'node:crypto'
import {promisify} from 'node:util'
import {changed,revision,shared} from './updates.mjs'
import {authorize} from './rbac.mjs'
import {users,visits,reports,branches,registry,shutdown} from './db.mjs'
const day=()=>new Date(Date.now()+19800000).toISOString().slice(0,10)
import {randomUUID,randomBytes,scrypt,createSecretKey,timingSafeEqual} from 'node:crypto'
import express from 'express'
import jwt from 'jsonwebtoken'
const env=process.env,secret=createSecretKey(env.JWT_SECRET?Buffer.from(env.JWT_SECRET):randomBytes(48)),app=express()
const salt=()=>randomBytes(16).toString('hex')
const derive=promisify(scrypt)
let hashing=0
async function hash(password,s){
 if(hashing>=32)throw Object.assign(Error('Sign-in busy. Please retry.'),{expected:true,status:503})
 hashing++
 try{return (await derive(password,s,32)).toString('hex')}finally{hashing--}
}
const matches=async(u,p)=>u?.hash&&timingSafeEqual(Buffer.from(u.hash),Buffer.from(await hash(p,u.salt)))
const projection={_id:0,hash:0,salt:0,browserVerifier:0,browserSalt:0,version:0,space:0,expires:0}
function check(ok,message='Permission denied or invalid input'){
 if(!ok)throw Object.assign(Error(message),{expected:true})
}
const codes=new Map(),attempts=new Map()
function limit(key,n,ms){
 let entry=attempts.get(key)
 if(!entry||entry.end<Date.now())attempts.set(key,entry={count:0,end:Date.now()+ms})
 check(++entry.count<=n,'Too many attempts. Try again later.')
}
setInterval(()=>{for(const map of [codes,attempts])for(const [k,v] of map)if(v.end<Date.now())map.delete(k)},60000).unref()
const production=env.NODE_ENV==='production'
const webOrigin=env.FRONTEND_ORIGIN||(production?env.PUBLIC_ORIGIN:'http://localhost:5173')
if(new URL(webOrigin).origin!==webOrigin||(production&&!webOrigin.startsWith('https://')))throw Error('FRONTEND_ORIGIN must be an exact origin without a trailing slash')
const crossSite=production&&env.CROSS_SITE_COOKIE==='true'
const cookie={httpOnly:true,sameSite:crossSite?'none':'strict',path:'/',secure:production,...(crossSite?{partitioned:true}:{})}
function auth(req,name){
 const pair=req.headers.cookie?.split('; ').find(x=>x.startsWith(name+'='))
 try{return jwt.verify(pair.split('=')[1],secret,{algorithms:['HS256']})}catch{return null}
}
function sign(res,u,remember=true){
 const name='crm'
 res.cookie(name,jwt.sign({sub:u.id,role:u.role,space:u.space,v:u.version},secret,{expiresIn:'12h'}),remember?{...cookie,maxAge:43200000}:cookie)
 return {}
}
async function api(req,res){
 const b=req.body,a=b.action
 check(!req.get('X-Demo')||req.get('X-Demo')==='0','Refresh the CRM to sign in.')
 const claims=auth(req,'crm')
 const space='live',base={space}
 const u=claims?.space===space&&(a==='state'?await identity(claims):await users.findOne({space,id:claims.sub,role:claims.role,active:true,version:claims.v},{projection:['password','changePhone'].includes(a)?{}:{hash:0,salt:0}}))
 const allowed=v=>v&&(v.role==='superadmin'||(typeof v.branch==='string'&&Object.hasOwn(branches,v.branch)&&(v.role==='admin'||(v.role==='enduser'&&branches[v.branch].includes(v.unit)))))
 if(u&&!allowed(u)){
  if(a==='state'||a==='logout'){res.clearCookie('crm',cookie);return {sms:smsAvailable(),setup:false}}
  check(false,'Account no longer active')
 }
 authorize(u,a)
 if(u&&u.role!=='superadmin'&&a!=='logout'&&Object.hasOwn(b,'branch')&&b.branch!==u.branch)
  throw Object.assign(Error('Access limited to your assigned branch'),{expected:true,status:403})
 const owner=u?.role==='superadmin',manager=u?.role==='admin'
 function str(k,optional=false){
  const v=b[k]??''
  check(typeof v==='string'&&(optional||v.trim())&&v.length<=300,'Check '+k)
  return v.trim()
 }
 function num(k,max=1e10,min=0){
  const n=Number(str(k));check(Number.isFinite(n)&&n>=min&&n<=max&&Math.abs(n*100-Math.round(n*100))<.0001,'Check '+k);return n
 }
 function phone(optional=false){const p=str('phone',optional);check(!p||/^\d{10}$/.test(p),'Enter a 10-digit phone number');return p}
 async function account(batched=false){
  const login=str('login').toLowerCase()
  const key=login.replace(/[ ()-]/g,'').replace(/^\+91/,'')
  if(batched&&(!login.includes('@')||login.endsWith('@rashi.local'))&&!/^\d{10}$/.test(key))return byLogin(login)
  if(!/^\d{10}$/.test(key))return users.findOne({space,active:true,$or:[{login},{email:login}]})
  const records=await users.find({space,active:true,phone:key}).limit(2).toArray()
  check(records.length<2,'Shared mobile number. Please use your username.')
  return records[0]
 }
 function password(){let p=str('password');check(p.length===9&&p===b.password,'Use exactly 9 characters without surrounding spaces');return p}
 async function create(role,name,phone,branch,unit){
  const login=str('username',true).toLowerCase()||role+'.'+salt().slice(0,12)+'@rashi.local'
  check(/^[a-z][a-z0-9._-]{2,49}$/.test(login)||(!b.username&&login.endsWith('@rashi.local')),'Username must start with a letter and use 3–50 letters, digits, dots, hyphens or underscores')
  const p=str('password',true)?password():randomBytes(9).toString('base64url').slice(0,9)
  const s=salt()
  await users.insertOne({...base,role,name,phone,branch,unit,login,salt:s,hash:await hash(p,s),active:true,version:0,id:randomUUID(),...await enroll(p)})
  changed(role==='admin'?'owner':'branch:'+branch)
  return {login,password:p}
 }
 async function replace(v,p){
  const s=salt()
  check((await users.updateOne({space,id:v.id,version:v.version},{$set:{salt:s,hash:await hash(p,s),...await enroll(p)},$inc:{version:1}})).matchedCount)
  codes.delete(v.id);changed(v.id)
 }
 if(a==='loginSalt'){
  const v=await account(true)
  if(allowed(v)&&!v.browserSalt)return {legacy:true}
  return {salt:(allowed(v)&&v.browserSalt)||createHmac('sha256',secret).update('unknown:'+str('login').toLowerCase()).digest('hex').slice(0,48)}
 }
 if(a==='browserLogin'){
  limit('login:'+str('login').toLowerCase(),15,60000)
  const v=await account(true)
  check(allowed(v)&&verify(v,str('credential')),'Invalid username or password')
  const initial=await dashboard(v)
  sign(res,v,b.remember==='on')
  return initial
 }
 if(a==='login'){
  limit('login:'+str('login').toLowerCase(),15,60000)
  const v=await account()
  check(allowed(v)&&await matches(v,str('password')),'Invalid username or password')
  if(!v.browserSalt)await users.updateOne({_id:v._id,version:v.version,browserSalt:{$exists:false}},{$set:await enroll(str('password'))})
  return sign(res,v,b.remember==='on')
 }
 if(a==='logout'){res.clearCookie('crm',cookie);return {}}
 if(a==='state'&&!u)return {sms:smsAvailable(),setup:false}
 if(a==='otp'||a==='reset'){
  const v=await account()
  check(allowed(v),'Account unavailable')
  if(u)check(owner&&v.role==='admin'||manager&&v.role==='enduser'&&v.branch===u.branch)
  if(a==='otp'){
   limit('sms'+v.id,4,600000)
   const prior=codes.get(v.id)
   check(!prior||Date.now()>=prior.retry,'Wait 30 seconds before requesting another code.')
   const ticket={retry:Date.now()+30000,end:Date.now()+300000,left:5,version:v.version,actor:u?.id}
   codes.set(v.id,ticket)
   try{Object.assign(ticket,await sendCode(v.phone))}
   catch(e){if(codes.get(v.id)===ticket)codes.delete(v.id);throw e}
   return {last:v.phone.slice(-2)}
  }
  const item=codes.get(v.id)
  const p=u?randomBytes(9).toString('base64url').slice(0,9):password()
  check(u||p===str('confirm'),'Passwords do not match')
  check(item&&(item.sid||item.digest)&&item.actor===u?.id&&item.end>Date.now()&&item.left-->0&&item.version===v.version,'Invalid or expired OTP')
  check(await verifyCode(item,str('code'))&&codes.get(v.id)===item,'Invalid or expired OTP')
  codes.delete(v.id)
  await replace(v,p);return u?{login:v.login,password:p}:{}
 }
 check(u,'Sign in again')
 const branch=owner?b.branch:u.branch
 if(['branch','unit'].includes(a))return serial('registry',()=>expand({a,str,check,photo:b.photo??''}))
 if(a==='changePhone'){
  limit('change:'+u.id,5,600000)
  check(await matches(u,str('current')),'Incorrect password')
  const number=phone()
  check(!await users.findOne({space,active:true,phone:number}),'This number is already registered')
  const ticket=await sendCode(number)
  codes.set('mobile:'+u.id,{...ticket,number,version:u.version,left:5,end:Date.now()+300000})
  return {last:number.slice(-2)}
 }
 if(a==='confirmPhone'){
  const key='mobile:'+u.id,item=codes.get(key)
  check(item&&item.left-->0&&item.version===u.version&&item.end>Date.now()&&await verifyCode(item,str('code'))&&codes.get(key)===item,'Invalid or expired OTP')
  codes.delete(key)
  check((await users.updateOne({space,id:u.id,version:u.version},{$set:{phone:item.number},$inc:{version:1}})).matchedCount)
  codes.delete(u.id);changed('owner',u.id)
  res.clearCookie('crm',cookie)
  return {}
 }
 if(a==='password'){
  check(await matches(u,str('current')),'Incorrect password')
  await replace(u,password());return {}
 }
 if(a==='state')return dashboard(u)
 async function dashboard(u){
  const owner=u.role==='superadmin',manager=u.role==='admin',branch=u.branch
  const after=str('after',true),lookup=str('lookup',true).toLowerCase()
  const rev=revision(u)+JSON.stringify([after,lookup])
  if(b.revision===rev)return {unchanged:true}
  const payload=await shared(rev,async()=>{
  const people=owner||manager?await users.find({space,active:true,...(owner?{role:'admin',branch:{$ne:'Online'}}:{branch,role:'enduser',unit:{$type:'string'}}),...(lookup?{login:lookup}:after?{login:{$gt:after}}:{})},{projection}).sort({login:1}).limit(201).toArray():[]
  const more=people.length>200
  if(more)people.pop()
  const profile=owner?await users.findOne({space,id:u.id},{projection:{_id:0,phone:1,login:1}}):{}
  const today=day()
  const todaySales=manager?await reports.find({space,branch,day:today},{projection:{_id:0,unit:1,sales:1,gp:1}}).toArray():undefined
  const photos=owner?Object.fromEntries((await registry.find({name:{$ne:'Online'},photos:{$exists:true}}).toArray()).flatMap(r=>Object.entries(r.photos).map(([unit,url])=>[JSON.stringify([r.name,unit]),url]))):undefined
  return {revision:rev,u:{...profile,name:u.name,role:u.role,branch:u.branch,unit:u.unit,id:u.id},photos,today,branches:owner?branches:{[branch]:manager?branches[branch]:[u.unit]},people,
   more,after,lookup,reports:owner?await reports.find({space,branch:{$ne:'Online'}},{projection}).sort({day:-1}).toArray():[],
   managedBranches:owner?await users.distinct('branch',{space,role:'admin',active:true,branch:{$ne:'Online'}}):undefined,
   todaySales,submitted:todaySales?.map(row=>row.unit)||[],
   ...(owner?{visits:[]}:await floor(u,day(),rev))}
  })
  return payload
 }
 if(['add','edit','remove'].includes(a)){
  check(owner||manager)
  const invalidate=()=>changed(owner?'owner':'branch:'+branch,b.id)
  const role=owner?'admin':'enduser',where={space,active:true,role,...(owner?{}:{branch,unit:{$type:'string'}})}
  if(a!=='add'){
   const v=await users.findOne({...where,id:str('id')})
   check(v)
   if(a==='remove'){
    check(!await visits.findOne({space,staff:v.id,status:'Serving'}),'Finish this customer first')
    await users.updateOne({_id:v._id},{$set:{active:false},$inc:{version:1}});invalidate();return {}
   }
  }
  check(typeof branch==='string'&&Object.hasOwn(branches,branch))
  const unit=manager?str('unit'):null
  if(manager)check(branches[branch].includes(unit),'Select a unit in your branch')
  check(!await users.findOne({space,role:'superadmin',phone:phone()}),'This mobile is reserved for the Superadmin')
  if(a==='add')return create(role,str('name'),phone(),branch,unit)
  const changes={name:str('name'),phone:phone(),branch,unit}
  if(str('password',true)){
   const p=password(),s=salt()
   Object.assign(changes,{salt:s,hash:await hash(p,s),...await enroll(p)})
  }
  check((await users.updateOne({...where,id:str('id')},{$set:changes,$inc:{version:1}})).matchedCount)
  invalidate();return {}
 }
 check(!owner)
 const common={...base,id:randomUUID(),branch}
 if(a==='report'){
  const date=str('day'),unit=str('unit'),sales=num('sales'),gp=num('gp',sales,-1e10),cash=num('cash'),upi=num('upi'),card=num('card')
  check(manager&&branches[branch].includes(unit)&&/^\d{4}-\d\d-\d\d$/.test(date)&&date<=day()&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().startsWith(date))
  function count(key){
   if(!str(key,true))return null
   const value=num(key)
   check(Number.isInteger(value),'Enter a whole number for '+key)
   return value
  }
  const daily={bills:count('bills'),returns:count('returns'),customers:count('customers'),returnReason:str('returnReason',true),good:str('good',true),bad:str('bad',true)}
  await reports.insertOne({...common,...daily,submittedAt:new Date(),unit,day:date,sales,gp,foot:num('foot',100),cash,upi,card,bank:str('bank',!(upi+card)),author:u.name,authorId:u.id})
  changed('owner','branch:'+branch)
  return {}
 }
 return serial('floor:'+branch,()=>floorWrite({a,b,u,str,num,phone,check,day}))
}
app.disable('x-powered-by')
app.use((req,res,next)=>{
 res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
 'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'"})
 if(production)res.set('Strict-Transport-Security','max-age=31536000')
 next()
})
// Keep MongoDB and heap use bounded when polling clients reconnect together.
function admission(concurrency,waitMs){
 let inflight=0
 const queue=new Set()
 return (req,res,next)=>{
 const reject=()=>res.status(503).set('Retry-After','3').json({error:'Busy, retry shortly.'})
 let timeout
 function enter(){
  clearTimeout(timeout)
  queue.delete(enter)
  inflight++
  res.once('close',()=>{
   inflight--
   const first=queue.values().next().value
   if(first)setImmediate(drain)
  })
  next()
 }
 function drain(){
  while(inflight<concurrency&&queue.size)queue.values().next().value()
 }
 if(inflight<concurrency&&!queue.size)return enter()
 if(queue.size>=10000)return reject()
 queue.add(enter)
 timeout=setTimeout(()=>{queue.delete(enter);reject()},waitMs)
 res.once('close',()=>{queue.delete(enter);clearTimeout(timeout)})
 }
}
const loginGate=admission(12,600000),dashboardGate=admission(384,10000)
app.use('/api',(req,res,next)=>{
 const origin=req.get('origin')
 const own=production?env.PUBLIC_ORIGIN:'http://'+req.headers.host
 const allowedHost=production?new URL(own).host===req.headers.host:['127.0.0.1','localhost','[::1]'].includes(req.hostname)
 res.vary('Origin')
 if(!allowedHost||(origin&&origin!==webOrigin&&origin!==own))return res.status(400).json({error:'Invalid origin'})
 if(origin){
  res.set({'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Credentials':'true','Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'600','Access-Control-Expose-Headers':'Date'})
 }
 if(req.method==='OPTIONS')return res.sendStatus(204)
 next()
})
app.use(express.json({limit:'48kb'}))
app.use('/api',(err,req,res,next)=>{
 if(err.type==='entity.parse.failed')return res.status(400).json({error:'Invalid request format'})
 if(err.type==='entity.too.large')return res.status(413).json({error:'Request exceeds 48 KB'})
 next(err)
})
app.use('/api',(req,res,next)=>(req.body?.action==='login'?loginGate:dashboardGate)(req,res,next))
app.post('/api',async(req,res)=>{
 res.set('Cache-Control','no-store')
 try{
  check(req.is('application/json')&&typeof req.body?.action==='string','Choose an API action')
  res.json(await api(req,res))
 }catch(e){
  if(!e.expected&&e.code!==11000)console.error(e.message)
  res.status(e.status||400).json({error:e.expected?e.message:e.code===11000?(e.message.includes('one_active_manager_per_branch')?'This branch already has an Admin. Edit or remove the current Admin first.':req.body.action==='report'?'This daily report has already been submitted.':'Already assigned or already exists.'):'Request failed. Please retry.'})
 }
})
export {app,shutdown}
