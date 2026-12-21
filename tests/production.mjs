import {binary} from '../local-binary.mjs'
import assert from 'node:assert/strict'
import {randomBytes,scryptSync} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import http from 'node:http'
import {MongoMemoryServer} from 'mongodb-memory-server-core'
import {MongoClient} from 'mongodb'
import {browserCredential} from './credential-fixture.mjs'
import {fileURLToPath} from 'node:url'
const uriHost='crm.example.invalid'
const origin='https://'+uriHost
const secret=randomBytes(48).toString('hex')
const dbServer=await MongoMemoryServer.create({binary,instance:{ip:'127.0.0.1'}})
const uri=dbServer.getUri('production_validation')
const db=new MongoClient(uri)
let app
try{
 const env={...process.env,NODE_ENV:'production',PORT:'4197',PUBLIC_ORIGIN:origin,FRONTEND_ORIGIN:origin,JWT_SECRET:secret,MONGODB_URI:uri,TEST_DB:'',CONTAINER_NETWORK:'0'}
 const invalid=spawn(process.execPath,['start.mjs'],{env:{...env,JWT_SECRET:'short'},stdio:'ignore'})
 assert.notEqual((await once(invalid,'exit'))[0],0)
 app=spawn(process.execPath,['start.mjs'],{env,stdio:['ignore','pipe','inherit']})
 const ready=await Promise.race([once(app.stdout,'data'),once(app,'exit')])
 assert.match(String(ready[0]),/CRM ready/)
 const get=path=>fetch('http://127.0.0.1:4197'+path)
 assert.equal((await get('/health/live')).status,200)
 assert.equal((await get('/health/ready')).status,503)
 function api(body,headers={}){
  return new Promise((resolve,reject)=>{
   const req=http.request({port:4197,host:'127.0.0.1',method:'POST',path:'/api',headers:{host:uriHost,origin,'content-type':'application/json',...headers}},res=>{
    let data=''
    res.on('data',chunk=>data+=chunk)
    res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(data)}))
   })
   req.on('error',reject)
   req.end(JSON.stringify(body))
  })
 }
 assert.equal((await api({action:'setup',phone:'0000000001',name:'Owner',password:secret})).status,401)
 assert.equal((await api({action:'state'},{origin:'https://other.invalid'})).status,400)
 assert.equal((await api({action:'state'},{host:'other.invalid'})).status,400)
 const salt=randomBytes(16).toString('hex')
 const password=randomBytes(18).toString('hex')
 await db.db().collection('users').insertOne({id:'a001',login:'admin',active:true,version:0,space:'live',role:'superadmin',branch:'All',salt,hash:scryptSync(password,salt,32).toString('hex')})
 assert.equal((await get('/health/ready')).status,200)
 const result=await api({action:'login',login:'admin',password})
 assert.equal(result.status,200)
 const cookie=result.headers['set-cookie'][0]
 for(const key of ['Secure','HttpOnly','SameSite=Strict'])assert.ok(cookie.includes(key))
 const state=await api({action:'state'},{cookie:cookie.split(';')[0]})
 assert.equal(state.body.u.role,'superadmin')
 assert.equal(state.headers['cache-control'],'no-store')
 const saltReply=await api({action:'loginSalt',login:'admin'})
 const credential=await browserCredential(password,saltReply.body.salt)
 const fresh=await api({action:'browserLogin',login:'admin',credential})
 assert.equal(fresh.body.u.role,'superadmin')
 assert.ok(!JSON.stringify(fresh.body).includes('browserVerifier'))
 assert.ok(fresh.headers['set-cookie'][0].includes('Secure'))
 const change=await api({action:'password',current:password,password:randomBytes(9).toString('base64url').slice(0,9)},{cookie:cookie.split(';')[0]})
 assert.equal(change.status,200)
 assert.equal((await api({action:'browserLogin',login:'admin',credential})).status,400)
 assert.equal((await api({action:'state'},{cookie:cookie.split(';')[0]})).body.u,undefined)
 console.log('PASS legacy enrollment, browser sign-in, password rotation and session invalidation')
 console.log('PASS production startup guards, health probes, private bootstrap policy, origin, HTTPS cookie and role state')
}finally{
 if(app&&app.exitCode===null){app.kill();await once(app,'exit')}
 await db.close()
 await dbServer.stop()
}
