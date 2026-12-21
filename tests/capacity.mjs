import {fork} from 'node:child_process'
import {randomBytes,randomUUID,scryptSync,createSecretKey} from 'node:crypto'
import {once} from 'node:events'
import http from 'node:http'
import jwt from 'jsonwebtoken'
import {writeFileSync} from 'node:fs'
import {setTimeout as pause} from 'node:timers/promises'
const browser=process.argv.includes('--browser')
const authentication=browser||process.argv.includes('--login')
const count=10000
const population=process.argv.includes('--million')?1000000:count
if(process.argv.includes('--fixture')){
 if(!process.env.TEST_DB?.startsWith('crm_test_')||!process.send)throw Error('Test process only')
 const {app,shutdown}=await import('../server.mjs')
 const {users,visits,branches,db}=await import('../src/config/db.js')
 if(db.databaseName!==process.env.TEST_DB)throw Error('Not a test database')
 // Simulate a distributed chain with one cashier per unit.
 for(let i=0;i<500;i++)branches['Lab '+i]=Array.from({length:20},(_,j)=>'Unit '+j)
 const accounts=Array.from({length:count},(_,i)=>({space:'live',id:randomUUID(),role:i===0?'superadmin':i%500===0?'admin':'enduser',name:'Load '+i,login:'test'+i,version:0,active:true,years:4,branch:'Lab '+Math.floor(i/20),unit:'Unit '+i%20}))
 if(browser){
  const {digest}=await import('../src/services/browser-login.js')
  let index=0
  const {browserCredential}=await import('../../frontend/src/services/login.js')
  await Promise.all(Array.from({length:8},async()=>{
   while(index<count){
    const i=index++, account=accounts[i]
    const salt=randomBytes(24).toString('hex')
    const credential=await browserCredential(process.env.LOAD_PASSWORD+i,salt)
    account.browserSalt=salt
    account.browserVerifier=digest(Buffer.from(credential,'hex'))
    if(i%1000===0)console.log('Prepared unique browser credentials',i)
    process.send({fixture:i,salt,credential})
   }
  }))
 }else if(authentication){
  // Reuse fixture hashes only during seeding. Every HTTP login runs real scrypt.
  const pairs=Array.from({length:100},(_,i)=>{
   const salt=randomBytes(16).toString('hex')
   return {salt,hash:scryptSync(process.env.LOAD_PASSWORD+i,salt,32).toString('hex')}
  })
  accounts.forEach((a,i)=>Object.assign(a,pairs[i%pairs.length]))
 }
 await users.insertMany(accounts)
 for(let offset=count;offset<population;offset+=5000){
  await users.insertMany(Array.from({length:5000},(_,j)=>{
   const i=offset+j
   return {space:'live',id:randomUUID(),role:'enduser',name:'Registered '+i,login:'user'+i+'@rashi.local',phone:String(8000000000+i),salt:randomBytes(16).toString('hex'),hash:randomBytes(32).toString('hex'),version:0,active:true,years:i%10,branch:'Lab '+(i%500),unit:'Unit '+i%20}
  }),{ordered:false})
  if((offset+5000)%100000===0)console.log('Seeded',offset+5000)
 }
 if(await users.countDocuments()!==population)throw Error('Wrong population')
 await visits.insertMany(accounts.filter(a=>a.role==='enduser').map(a=>({space:'live',branch:a.branch,id:randomUUID(),unit:a.unit,agent:"Consultant",staff:randomUUID(),name:'Visit',category:'Saree retail',budget:8000,status:'Serving',created:new Date(),closed:null})))
 const server=app.listen(0,'127.0.0.1',16384)
 server.keepAliveTimeout=authentication?630000:30000
 await once(server,'listening')
 process.send({port:server.address().port,accounts:accounts.map(({id,role,unit})=>({id,role,unit}))})
 process.on('message',async()=>{server.close();server.closeAllConnections();await shutdown();process.exit()})
}else{
 const secret=randomBytes(48).toString('hex'),key=createSecretKey(Buffer.from(secret))
 const password=randomBytes(16).toString('hex')
 const child=fork(new URL(import.meta.url),['--fixture',...process.argv.slice(2)],{env:{...process.env,UV_THREADPOOL_SIZE:'8',TEST_DB:'crm_test_'+Date.now(),JWT_SECRET:secret,LOAD_PASSWORD:password}})
 try{
 const fixtures=[]
 const {port,accounts}=await new Promise((resolve,reject)=>{
  child.on('message',m=>{if(m.port)resolve(m);else fixtures[m.fixture]=m})
  child.once('exit',code=>reject(Error('Fixture exited '+code)))
 })
 const agents=accounts.map(()=>new http.Agent({keepAlive:true,maxSockets:1}))
 const tokens=authentication?[]:accounts.map(a=>jwt.sign({sub:a.id,role:a.role,space:'live',v:0},key,{expiresIn:'1h'}))
 const revisions=[],results=[]
 const rounds=Number(process.env.SOAK_ROUNDS||60)
 const clientMs=Number(process.env.CLIENT_MS||0)
 const loginTrials=Number(process.env.LOGIN_TRIALS||(browser?3:1))
 let round=0
 const modes=authentication?['connect',...Array(loginTrials).fill(['login','refresh']).flat(),...Array(rounds).fill('usage'),'refresh']:['initial','poll','mixed','poll','burst','refresh','burst']
 for(const mode of modes){
  if(mode==='usage')round++
  if(mode==='login')tokens.length=0
  const start=performance.now(),durations=[],errors={},jobs=[]
  let writes=0,active=0,peak=0
  function hit(i){
   const t=mode==='login'?start:performance.now()
   active++;peak=Math.max(active,peak)
   const change=(mode==='mixed'&&i%50===1)||(mode==='usage'&&i%50===round%50&&accounts[i].role==='enduser')
   if(change)writes++
   return new Promise(resolve=>{
    let done=false
    function finish(error){
     if(done)return
     done=true;active--
     if(error)errors[error]=(errors[error]||0)+1
     durations.push(performance.now()-t);resolve()
    }
    function post(saltPhase){
    const req=http.request({host:'127.0.0.1',port,method:'POST',path:'/api',agent:agents[i],headers:{'Content-Type':'application/json',Cookie:tokens[i]?'crm='+tokens[i]:''}},res=>{
     let body='';res.on('data',c=>body+=c);res.on('error',e=>finish(e.code))
     res.on('end',()=>{
      if(res.statusCode!==200)return finish(res.statusCode)
      try{
       const json=JSON.parse(body)
       if(mode==='connect')return finish(json.setup===false?null:'unexpected setup')
       if(mode==='login'&&saltPhase){
        if(json.salt!==fixtures[i].salt)return finish('wrong salt')
        return setTimeout(()=>post(false),clientMs)
       }
       if(mode==='login'){
        if(browser&&(json.u?.id!==accounts[i].id||json.u.role!==accounts[i].role))return finish('incorrect initial dashboard')
        if(browser&&json.u.role==='enduser'&&(json.visits?.length!==1||json.visits[0].unit!==accounts[i].unit))return finish('wrong assignment')
        tokens[i]=res.headers['set-cookie']?.[0].split(';')[0].slice(4)
        if((durations.length+1)%1000===0)console.log('Logins completed',durations.length+1)
        return finish(tokens[i]?null:'missing cookie')
       }
       if(mode==='usage'&&change)return finish(json.error)
       if(mode==='refresh'&&round&&accounts[i].role==='enduser'&&accounts[i].expected&&json.visits?.[0]?.special!==accounts[i].expected)return finish('write mismatch')
       if(change){accounts[i].closed=true;return finish(json.error)}
       if(mode==='refresh'&&accounts[i].closed&&json.visits?.[0]?.status!=='Complete')return finish('missing write')
       if(json.unchanged&&revisions[i]&&mode!=="refresh")return finish()
       if(json.u?.id!==accounts[i].id)return finish('identity')
       accounts[i].visit=json.visits?.[0]?.id;revisions[i]=json.revision;finish()
      }catch{finish('invalid response')}
     })
    })
    req.on('error',e=>finish(e.code||'network'))
    req.setTimeout(mode==='login'?615000:20000,()=>req.destroy())
    if(browser&&mode==='login')return req.end(JSON.stringify(saltPhase?{action:'loginSalt',login:'test'+i}:{action:'browserLogin',login:'test'+i,credential:fixtures[i].credential}))
    if(mode==='login')return req.end(JSON.stringify({action:'login',login:'test'+i,password:password+i%100}))
    if(change&&mode==='usage'){
     accounts[i].expected='Round '+round
     return req.end(JSON.stringify({action:'intake',name:'Visit',phone:'0000000000',category:'Saree retail',budget:'8000',special:accounts[i].expected}))
    }
    req.end(JSON.stringify(change?{action:'finish',id:accounts[i].visit,status:'Purchased',feedback:'Test'}:{action:'state',revision:mode==='refresh'?undefined:revisions[i]}))
    }
    post(browser&&mode==='login')
   })
  }
  for(let i=0;i<count;i+=20){
   const ms=start+i*(mode==='connect'?3:mode==='initial'?1:['burst','refresh','login'].includes(mode)?0:0.5)-performance.now()
   if(ms>0)await pause(ms)
   for(let j=i;j<i+20;j++)jobs.push(hit(j))
  }
  await Promise.all(jobs)
  durations.sort((a,b)=>a-b)
  const seconds=(performance.now()-start)/1000
  const connected=agents.filter(a=>Object.values(a.freeSockets).some(list=>list.length>0)).length
  const result={maxMs:Math.ceil(durations.at(-1)),over5s:durations.filter(d=>d>5000).length,modeledClientMs:browser&&mode==='login'?clientMs:0,round,population,mode,count,writes,connected,peak,errors,seconds:+seconds.toFixed(2),rps:Math.round(count/seconds),p95ms:Math.ceil(durations[9500]),p99ms:Math.ceil(durations[9900])}
  results.push(result)
  if(mode!=='usage'||round%10===0||Object.keys(errors).length)console.log(JSON.stringify(result))
  if(authentication){
   writeFileSync(browser?'tests/cashier-api-load.json':'tests/login-result.json',JSON.stringify(results,null,2))
   if(Object.keys(errors).length){process.exitCode=1;break}
  }
  if(Object.keys(errors).length)process.exitCode=1
 }
 if(!authentication)writeFileSync(population>count?'tests/million-result.json':'tests/capacity-result.json',JSON.stringify(results,null,2))
 agents.forEach(a=>a.destroy())
 }finally{child.send('stop')}
}
