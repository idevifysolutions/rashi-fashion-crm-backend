// Isolated HTTPS test. No production URI, account or certificate is used.
import {MongoMemoryServer} from 'mongodb-memory-server-core'
import {binary} from '../local-binary.mjs'
import {randomBytes,scryptSync} from 'node:crypto'
import {createServer} from 'node:https'
import {readFileSync} from 'node:fs'
const mongo=await MongoMemoryServer.create({binary,instance:{ip:'127.0.0.1'}})
Object.assign(process.env,{MONGODB_URI:mongo.getUri('qa_tls'),JWT_SECRET:randomBytes(48).toString('hex'),NODE_ENV:'production',TEST_DB:'',DEV_OTP:'',SMS_STUB:'',FRONTEND_ORIGIN:'https://store.test:4450',PUBLIC_ORIGIN:'https://service.test:4451',CROSS_SITE_COOKIE:'true'})
const {app,shutdown}=await import('../server.mjs')
const {users}=await import('../db.mjs')
const {enroll}=await import('../browser-login.mjs')
const password='Sample123',salt=randomBytes(16).toString('hex')
await users.insertOne({space:'live',login:'admin',id:'aa00',version:0,active:true,role:'superadmin',name:'QA',branch:'All',phone:'0000000001',salt,hash:scryptSync(password,salt,32).toString('hex'),...await enroll(password)})
const server=createServer({key:readFileSync(process.argv[2]),cert:readFileSync(process.argv[3])},app)
server.listen(4451,'127.0.0.1',()=>console.log('ready'))
process.stdin.once('data',async()=>{server.close();server.closeAllConnections();await shutdown();await mongo.stop();process.exit()})
