import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomBytes,randomUUID} from 'node:crypto'
import {browserCredential} from './credential-fixture.mjs'
process.env.JWT_SECRET=randomBytes(48).toString('hex')
process.env.TEST_DB='crm_test_'+randomUUID()
const {app,shutdown}=await import('../server.mjs')
const server=app.listen(0,'127.0.0.1')
await once(server,'listening')
const url='http://127.0.0.1:'+server.address().port+'/api'
async function call(cookie,action,fields={},expected=200){
 const response=await fetch(url,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({action,...fields})})
 const body=await response.json()
 assert.equal(response.status,expected,action+' '+(body.error||'unexpected success'))
 assert.doesNotMatch(JSON.stringify(body),/"(?:browserVerifier|browserSalt|hash)":/)
 if(action!=='loginSalt')assert.doesNotMatch(JSON.stringify(body),/"salt":/)
 return {body,cookie:response.headers.get('set-cookie')?.split(';')[0]}
}
async function signIn({login,password}){
 const params=await call('','loginSalt',{login})
 const credential=await browserCredential(password,params.body.salt)
 return call('','browserLogin',{login,credential})
}
try{
 for(const [data,status] of [['{',400],['{}',400],[JSON.stringify({action:'state',text:'x'.repeat(50000)}),413]]){
  const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:data})
  assert.equal(response.status,status);assert.ok((await response.json()).error)
 }
 const {seedOwner}=await import('./owner-fixture.mjs')
 const {profiles,recommend,yearsAt}=await import('../src/services/performance.js')
 const person={id:'senior',years:5,since:'2025-09-10',unit:'U'}
 assert.equal(yearsAt(person,'2026-09-09'),5)
 assert.equal(yearsAt(person,'2026-09-10'),6)
 const team=profiles([person,{...person,id:'junior',years:0}],Array(100).fill({staff:'senior',status:'Purchased',closed:new Date(),sales:10000,profit:2000}),'2026-09-10')
 assert.equal(team[0].score,100)
 const mid=profiles([{...person,age:60}],Array(40).fill({staff:'senior',closed:new Date()}),'2026-09-10')[0]
 assert.equal(mid.grade,'B')
 assert.equal(mid.score,35)
 assert.equal(recommend({category:'Other',unit:'U',budget:500},[...team,{...team[1],id:'specialist',expertise:'Other'}]).id,'specialist')
 assert.equal(recommend({unit:'U',budget:500},team.map(p=>({...p,busySince:new Date()}))),null)
 assert.equal(recommend({unit:'U',budget:500},team).id,'junior')
 assert.equal(recommend({unit:'U',budget:50000},team).id,'senior')
 const visit={unit:'U',budget:22000,category:'Lehenga'}
 const worker=(id,minutes,overrides={})=>({id,unit:'U',grade:'B',score:40,expertise:'Lehenga',categories:{},freeSince:new Date(Date.UTC(2026,0,1,12)-minutes*60000),...overrides})
 const longest=worker('longest',45),recent=worker('recent',2,{score:65,categories:{Lehenga:4}})
 assert.equal(recommend(visit,[recent,longest]).id,'longest')
 assert.equal(recommend(visit,[recent,longest]).longestFree,true)
 assert.equal(recommend(visit,[recent,worker('near',3)]).id,'recent')
 for(const change of [{unit:'X'},{busySince:new Date()},{grade:'A'},{expertise:'Other'},{freeSince:null}]){
  assert.equal(recommend(visit,[recent,{...longest,...change}]).id,'recent')
 }
 assert.equal(recommend({...visit,budget:50000},[longest,{...recent,grade:'A'}]).id,'recent')
 assert.equal(recommend({...visit,budget:14999},[longest,{...recent,grade:'C'}]).id,'recent')
 assert.equal(recommend({...visit,budget:null},[recent,longest]).id,'longest')
 assert.equal(recommend(visit,JSON.parse(JSON.stringify([recent,longest]))).id,'longest')
 console.log('PASS idle time, specialist, grade, budget, busy exclusion and unit isolation')
 const password=randomBytes(9).toString('base64url').slice(0,9)
 await seedOwner(password)
 await call('','setup',{},401)
 const owner=(await signIn({login:'admin',password})).cookie
 const jwt=(await import('jsonwebtoken')).default
 const expired=jwt.sign({sub:jwt.verify(owner.slice(4),process.env.JWT_SECRET).sub,space:'live',role:'superadmin',v:0},process.env.JWT_SECRET,{expiresIn:-60})
 assert.equal((await call('crm='+expired,'state')).body.u,undefined)
 await call('crm='+expired,'branch',{branch:'Denied',unit:'Denied'},401)
 for(const invalid of ['12345678','1234567890',' 123456789']){
  await call(owner,'password',{current:password,password:invalid},400)
  await call(owner,'add',{branch:'Nagpur',name:'Invalid',phone:'9000000099',password:invalid},400)
 }
 const state=async c=>(await call(c,'state')).body
 await call(owner,'branch',{branch:'New',unit:'First'})
 await call(owner,'unit',{branch:'New',unit:'Second'})
 await call(owner,'unit',{branch:'New',unit:'second'},400)
 const {branches,today}=await state(owner)
 assert.equal(branches.Online,undefined)
 for(const name of ['Nagpur','Seoni','Chhindwara'])
  assert.equal(branches[name].filter(unit=>unit==='Sitara').length,1)
 let count=0,previous,first
 for(const [branch,units] of Object.entries(branches)){
  const account=async(c,fields)=>(await signIn((await call(c,'add',{name:'QA '+branch,phone:String(9100000000+count++),...fields})).body)).cookie
  const m=await account(owner,{branch,password}),unit=units[0]
  let c=await account(m,{unit})
  const readResource=async(path,cookie)=>fetch(url+'/'+path,{headers:{cookie}})
  assert.equal((await readResource('reports',c)).status,403)
  assert.equal((await readResource('reports',m)).status,200)
  assert.equal((await readResource('visits',c)).status,200)
  assert.equal((await (await readResource('dashboard',m)).json()).u.branch,branch)
  assert.equal((await readResource('visits','')).status,401)
  const managerRow=(await state(owner)).people.find(x=>x.branch===branch)
  assert.ok((await state(owner)).managedBranches.includes(branch))
  const duplicate=await call(owner,'add',{branch,name:'Second',phone:'9100011111'},400)
  assert.match(duplicate.body.error,/already has an Admin/)
  assert.deepEqual((await state(m)).branches,{[branch]:units})
  if(first){
   await call(owner,'edit',{id:managerRow.id,branch:first.branch,name:'Move',phone:managerRow.phone},400)
   await call(m,'state',{branch:first.branch},403)
   await call(m,'intake',{branch:first.branch,unit,name:'Wrong',category:'Other'},403)
   await call(m,'remove',{id:first.cashier},400)
   await call(first.m,'remove',{id:(await state(c)).u.id},400)
  }else first={m,branch,cashier:(await state(c)).u.id}
  if(branch==='Seoni'){
   const person=(await state(m)).people.find(x=>x.unit===unit)
   const target={id:person.id,current:password}
   await call(first.m,'issueKey',target,400)
   await call(c,'issueKey',target,403)
   await call(m,'issueKey',{...target,current:'Wrong1234'},400)
   const {key}= (await call(m,'issueKey',target)).body
   const login=person.login
   await call('','verifyKey',{login,key})
   await call('','reset',{login,key,password,confirm:password})
   assert.equal((await state(c)).u,undefined)
   await call('','verifyKey',{login,key},400)
   const fresh=await signIn({login,password})
   await call(fresh.cookie,'password',{current:password,password:'Changed12'})
   assert.equal((await state(fresh.cookie)).u,undefined)
   c=(await signIn({login,password:'Changed12'})).cookie
   console.log('PASS Enduser recovery, branch restriction, key replay and self-service password change')
  }
  for(const a of ['assign','requirement','sale','report','photo','salesperson','add','availability'])await call(c,a,{},403)
  await call(m,'photo',{},403)
  for(const unit of units){
   const fields={unit,day:today,sales:'100',gp:'15',cash:'80',upi:'20',card:'0',bank:'SBI',foot:'55',bills:'2',customers:'3'}
   await call(owner,'report',{...fields,branch},403)
   await call(owner,'sale',{branch,unit,sales:'100',profit:'15'},403)
   await call(m,'report',{...fields,bills:'1.5'},400)
   await call(m,'report',fields)
   await call(m,'report',fields,400)
  }
  const summary=await state(m)
  assert.equal(summary.todaySales.length,units.length)
  assert.ok(summary.todaySales.every(r=>units.includes(r.unit)&&r.sales===100&&r.gp===15))
  assert.equal((await state(c)).todaySales,undefined)
  const intake={name:'Visitor',phone:'9000000003',category:'Other'}
  if(units.length>1){
   await call(c,'intake',{...intake,unit:units[1]},400)
   await call(m,'intake',{...intake,unit:units[1]})
  }
  await call(m,'salesperson',{unit,name:'Staff',years:'5'})
  const staff=(await state(m)).team[0].id
  await call(m,'salesperson',{unit,id:staff,name:'Staff edited',years:'6',age:'31',expertise:'Other'})
  assert.equal((await state(m)).team[0].years,6)
  assert.equal((await state(m)).team[0].age,31)
  await call(m,'changePhone',{},403)
  if(branch==='New'){
   const {users,visits}=await import('../src/config/db.js')
   const old=randomUUID(),legacy=randomUUID()
   await users.insertOne({space:'live',id:old,role:'enduser',active:true,branch,years:3,name:'Legacy staff',login:'legacyprofile',version:0})
   await visits.insertOne({space:'live',id:legacy,branch,status:'Serving',staff:old,created:new Date(),closed:null,agent:'Legacy staff'})
   await call('','login',{login:'legacyprofile',password},400)
   assert.ok((await state(m)).team.some(x=>x.id===old&&x.visit===legacy))
   assert.ok(!(await state(c)).visits.some(x=>x.id===legacy))
   await call(m,'release',{id:legacy})
   await call(m,'salesperson',{id:old,unit,name:'Legacy staff',years:'3'})
   assert.equal((await users.findOne({id:old})).role,'salesperson')
   assert.equal((await visits.findOne({id:legacy})).staff,old)
   await call(m,'removeSalesperson',{id:old})
  }
  await call(m,'availability',{id:staff,mode:'busy'})
  await call(c,'intake',intake)
  await call(c,'intake',intake)
  if(units.length>1){
   const other=await account(m,{unit:units[1]})
   const snapshots=await Promise.all([state(c),state(other)])
   for(const [i,snap] of snapshots.entries()){
    assert.equal(snap.visits.length,i===0?2:1)
    assert.ok(snap.visits.every(v=>v.unit===units[i]))
   }
  }
  const rows=(await state(c)).visits
  assert.equal(rows.length,2)
  if(first.m!==m){
   await call(first.m,'finish',{id:rows[0].id,status:'Purchased'},400)
   assert.ok(!(await state(first.m)).visits.some(x=>x.id===rows[0].id))
  }
  if(previous)await call(m,'finish',{id:previous,status:'Purchased'},400)
  await call(m,'assign',{id:rows[0].id,staff},400)
  await call(m,'availability',{id:staff,mode:'free'})
  assert.equal((await state(m)).visits.find(v=>v.id===rows[0].id).suggestion.id,staff)
  const race=await Promise.all(rows.map(({id})=>fetch(url,{method:'POST',headers:{cookie:m,'content-type':'application/json'},body:JSON.stringify({action:'assign',id,staff})})))
  assert.deepEqual(race.map(r=>r.status).sort(),[200,400])
  const {visits}=await state(c),id=visits.find(v=>v.status==='Serving').id,next=visits.find(v=>v.status==='Waiting').id
  previous=id
  assert.equal(visits.find(v=>v.id===id).agentInfo.years,6)
  assert.equal(visits.find(v=>v.id===id).agentInfo.expertise,'Other')
  await call(m,'requirement',{...intake,id,category:'Lehenga'})
  assert.equal((await state(c)).visits.find(v=>v.id===id).category,'Lehenga')
  await call(m,'removeSalesperson',{id:staff},400)
  if(units.length>1){
   const peer=await account(m,{unit:units[1]})
   await call(peer,'release',{id},400)
   await call(peer,'finish',{id,status:'Purchased'},400)
   assert.deepEqual((await state(peer)).branches,{[branch]:[units[1]]})
  }
  await call(c,'release',{id})
  await call(m,'assign',{id:next,staff})
  await call(c,'finish',{id,status:'Purchased',feedback:'PRIVATE'})
  await call(c,'finish',{id,status:'Purchased'},400)
  await call(m,'sale',{id,sales:'800',profit:'100'})
  const result=await state(m)
  assert.equal(result.team[0].visit,next)
  assert.equal(result.team[0].profit,100)
  assert.ok(JSON.stringify(result).includes('PRIVATE'))
  assert.doesNotMatch(JSON.stringify(await state(c)),/PRIVATE|Purchased|"profit"|"team"/)
  await call(m,'finish',{id:next,status:'Left without buying',reason:'Price'})
  await call(m,'removeSalesperson',{id:staff})
  if(units.length>1){
   const person=result.people.find(x=>x.unit===unit)
   await call(m,'edit',{id:person.id,unit:units[1],phone:person.phone,name:'Moved',password})
   assert.equal((await state(c)).u,undefined)
   const moved=await signIn({login:person.login,password})
   assert.equal(moved.body.u.unit,units[1])
   assert.ok(moved.body.visits.every(v=>v.unit===units[1]))
   await call(moved.cookie,'release',{id:next},400)
  }
  await call(m,'remove',{id:result.people.find(x=>x.unit===unit).id})
  assert.equal((await state(c)).u,undefined)
 }
 const primary=(await state(owner)).people.find(x=>x.branch===first.branch)
 await call(owner,'remove',{id:primary.id})
 assert.equal((await state(first.m)).u,undefined)
 await call(owner,'add',{branch:first.branch,name:'Replacement',phone:'9100022222'})
 console.log('PASS branch ownership, replacement, scoped sales, cashier isolation and forged requests')
 const reports=(await state(owner)).reports
 assert.equal(reports.length,Object.values(branches).flat().length)
 console.log('PASS grading, assignment races, role boundaries, service, feedback, staff removal and reports',Object.keys(branches).length,'branches',reports.length,'units')
}finally{server.close();await shutdown()}
