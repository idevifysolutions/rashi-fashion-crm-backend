import {randomBytes,randomUUID,scryptSync} from 'node:crypto'
import {users,db} from '../src/config/db.js'
import {enroll} from '../src/services/browser-login.js'
export async function seedOwner(password){
 if(!db.databaseName.startsWith('crm_test_')||db.databaseName!==process.env.TEST_DB||process.env.NODE_ENV==='production')throw Error('Disposable test database required')
 const salt=randomBytes(16).toString('hex')
 await users.insertOne({id:randomUUID(),space:'live',role:'superadmin',name:'Superadmin',login:'admin',phone:'9000000001',email:'owner@example.test',branch:'All',active:true,version:0,salt,hash:scryptSync(password,salt,32).toString('hex'),...await enroll(password)})
}
