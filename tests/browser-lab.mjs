// Dedicated loopback-only dataset. Never import production data or send SMS.
import {randomBytes,randomUUID,scrypt} from 'node:crypto'
import {promisify} from 'node:util'
import {mkdirSync,writeFileSync,existsSync,readFileSync} from 'node:fs'
import {resolve} from 'node:path'
if(process.env.NODE_ENV==='production')throw Error('Local lab only')
const dir=resolve('release/browser-lab'),file=resolve(dir,'logins.csv')
mkdirSync(dir,{recursive:true})
Object.assign(process.env,{MONGODB_URI:'mongodb://127.0.0.1:27017/rashi_browser_lab',PORT:'5182',TEST_DB:'',TWILIO_ACCOUNT_SID:'',SMS_URL:'',JWT_SECRET:randomBytes(48).toString('hex')})
const {users,visits,db,branches}=await import('../db.mjs')
const {enroll}=await import('../browser-login.mjs')
const derive=promisify(scrypt)
if(db.databaseName!=='rashi_browser_lab')throw Error('Wrong database')
let rows=[]
if(existsSync(file)){
 rows=readFileSync(file,'utf8').trim().split(/\r?\n/).slice(1).map(line=>line.split(','))
 if(rows.length!==10000||rows.some(([login],i)=>login!=='lab'+String(i).padStart(5,'0')))throw Error('Unexpected fixture manifest')
}else{
 if(await users.countDocuments())throw Error('Lab already exists, no matching manifest')
 rows=Array.from({length:10000},(_,i)=>['lab'+String(i).padStart(5,'0'),randomBytes(9).toString('base64url').slice(0,9),i===0?'superadmin':i<=4?'admin':'enduser',i===0?'All':Object.keys(branches)[(i-1)%4],randomUUID()])
 writeFileSync(file,'login,password,role,branch,id\n'+rows.map(r=>r.join(',')).join('\n')+'\n',{flag:'wx',mode:0o600})
}
const existing=new Set(await users.distinct('id'))
const jobs=rows.filter(r=>!existing.has(r[4]))
const people=async ([login,password,role,branch,id])=>{
 const salt=randomBytes(16).toString('hex')
 const hash=(await derive(password,salt,32)).toString('hex')
 return {login,role,branch,unit:branches[branch]?.[0],id,hash,salt,name:'QA '+login,phone:'00000'+login.slice(-5),space:'live',active:true,version:0,years:4,...await enroll(password)}
}
for(let i=0;i<jobs.length;){
 const size=i===0?20:100
 let n=i
 const batch=[]
 await Promise.all(Array.from({length:5},async()=>{
  while(n<Math.min(jobs.length,i+size))batch.push(await people(jobs[n++]))
 }))
 await users.insertMany(batch)
 i+=batch.length
 if(i===20||i%1000===20||i===jobs.length)console.log('Provisioned',i,'of',jobs.length)
}
const total=await users.countDocuments()
if(total!==10000)throw Error('Wrong lab size')
for(const [branch,units] of Object.entries(branches)){
 const unit=units[0]
 await users.updateMany({branch,role:'enduser'},{$set:{unit}})
 await visits.updateOne({branch,unit,name:'QA visit'},{$setOnInsert:{id:randomUUID(),space:'live',staff:randomUUID(),agent:'QA consultant',category:'Saree retail',budget:8000,status:'Serving',closed:null,created:new Date()}},{upsert:true})
}
for(let j=0;j<rows.length;j+=20){
 const part=rows.slice(j,j+20)
 writeFileSync(resolve(dir,'group-'+String(j/20).padStart(3,'0')+'.csv'),'login,password,role,branch,id\n'+part.map(r=>r.join(',')).join('\n')+'\n',{mode:0o600})
}
process.env.QA_UI='1'
await import('../start.mjs')
