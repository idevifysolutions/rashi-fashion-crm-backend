import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {unlink} from 'node:fs/promises'
import {backup,restore} from '../archive.mjs'
process.env.TEST_DB='crm_test_'+randomUUID()
const {db,shutdown}=await import('../src/config/db.js')
const file=join(tmpdir(),randomUUID()+'.gz')
try{
 const target=db.client.db('rashi_restore_fixture')
 await db.collection('users').insertOne({space:'live',id:'owner',name:'Preview',role:'superadmin',login:'admin'})
 await db.collection('visits').insertMany(Array.from({length:503},(_,i)=>({space:'live',id:String(i),date:new Date(),phone:'0000000000',notes:'रेशम',budget:4500.50})))
 await db.collection('reports').insertOne({space:'live',day:'2026-12-17',sales:500.21})
 const counts=await backup(db,file)
 assert.deepEqual(await restore(target,file),counts)
 for(const key in counts)assert.deepEqual(await target.collection(key).find().sort({_id:1}).toArray(),await db.collection(key).find().sort({_id:1}).toArray())
 await assert.rejects(restore(target,file),/empty/)
 await assert.rejects(restore(db,file),/empty/)
 await assert.rejects(backup(db,file),{code:'EEXIST'})
 console.log('PASS archive round trip, non-empty target and overwrite protection',counts)
}finally{
 await shutdown()
 await unlink(file).catch(()=>{})
}
