// Local manual sign-in exercise, never connect to the application database.
import {randomBytes,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {readFileSync,writeFileSync,mkdirSync,unlinkSync} from 'node:fs'
if(process.env.NODE_ENV==='production')throw Error('Local test only')
Object.assign(process.env,{TEST_DB:'crm_test_'+randomUUID(),JWT_SECRET:randomBytes(48).toString('hex'),TWILIO_ACCOUNT_SID:''})
const stable=process.argv.includes('--stable')
if(stable)Object.assign(process.env,{TEST_DB:'crm_test_showroom',LOCAL_SHOWROOM:'1'})
const {app,shutdown}=await import('../server.mjs')
const {db,users}=await import('../src/config/db.js')
if(stable && await db.collection('preview').findOne({ready:true})){
 process.env.PORT='5182'
 process.env.QA_UI='1'
 await import('../start.mjs')
}else{
const credentials=stable?Object.fromEntries(readFileSync('.local/showroom.txt','utf8').trim().split(/\r?\n/).map(line=>line.split(/\s+/))):null
if(stable && await users.countDocuments())throw Error('Incomplete local preview setup')
const inner=app.listen(0,'127.0.0.1')
await once(inner,'listening')
const endpoint='http://127.0.0.1:'+inner.address().port+'/api'
async function api(cookie,action,fields={}){
 if(stable&&action==='add')fields.password=credentials[fields.username]
 const r=await fetch(endpoint,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({action,...fields})})
 const body=await r.json()
 if(!r.ok)throw Error(action+' '+body.error)
 return {body,cookie:r.headers.get('set-cookie')?.split(';')[0]}
}
const {seedOwner}=await import('./owner-fixture.mjs')
const password=stable?credentials.admin:randomBytes(9).toString('base64url').slice(0,9)
await seedOwner(password)
const owner=(await api('','login',{login:'admin',password})).cookie
const unit='Rashi Fashion'
const manager=(await api(owner,'add',{username:'manager.qa',name:'Preview Admin',branch:'Nagpur',phone:'0000000002'})).body
const admin=(await api('','login',manager)).cookie
const sales=(await api(admin,'add',{username:'cashier.qa',name:'Preview Enduser',unit,phone:'0000000003'})).body
const seller=(await api('','login',sales)).cookie
await api(admin,'salesperson',{name:'Preview Consultant',years:'7',unit})
await api(admin,'salesperson',{unit,name:'Preview Associate',years:'3',phone:'0000000004'})
const today=(await api(admin,'state')).body.today
for(const [unit,amount] of [['Rashi Fashion',162000],['R Studio',48000],['Gurudev',85000]]){
 await api(admin,'report',{unit,day:today,sales:String(amount),gp:String(amount*.22),cash:String(amount/2),upi:String(amount/2),card:'0',foot:'48',bank:'SBI',bills:'20',customers:'33'})
}
await api(seller,'intake',{name:'Sample visit',category:'Wedding / Basta',phone:'0000000011',budget:'65000'})
await api(admin,'intake',{unit,name:'Sample walk-in',category:'Saree retail',phone:'0000000012',budget:'18000'})
const {team,visits}=(await api(admin,'state')).body
await api(admin,'assign',{staff:team[0].id,id:visits[0].id})

const studio=(await api(admin,'add',{username:'cashier.studio',name:'Studio Desk',unit:'R Studio',phone:'0000000005'})).body
const seoni=(await api(owner,'add',{username:'manager.seoni',name:'Seoni Admin',branch:'Seoni',phone:'0000000006'})).body
const second=(await api('','login',seoni)).cookie
const desk=(await api(second,'add',{username:'cashier.seoni',name:'Seoni Desk',unit,phone:'0000000007'})).body
await api(admin,'intake',{unit:'R Studio',name:'Studio visitor',category:'Other',phone:'0000000013'})
await api(second,'intake',{unit,name:'Seoni visitor',category:'Other',phone:'0000000014'})
if(stable)await db.collection('preview').insertOne({ready:true})
process.env.PORT=stable?'5182':process.argv.includes('--alternate')?'5181':'5180'
process.env.QA_UI='1'
await import('../start.mjs')
inner.close()
if(!stable){
mkdirSync('release',{recursive:true})
const file='release/QA-'+randomUUID()+'.txt'
writeFileSync(file,['Local tests only — http://127.0.0.1:'+process.env.PORT, 'Expires '+new Date(Date.now()+7200000).toLocaleString(), ...[{login:'admin',password},manager,sales,studio,seoni,desk].map(x=>x.login+'  '+x.password)].join('\n'),{flag:'wx',mode:0o600})
console.log(file)
process.on('exit',()=>{try{unlinkSync(file)}catch{}})
setTimeout(()=>process.emit('SIGTERM'),7200000)

}
}
