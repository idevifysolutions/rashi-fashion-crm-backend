import {seedOwner} from './owner-fixture.mjs'
await seedOwner('Before123')
if(!process.env.QA_WEB_URL)process.env.QA_UI='1'
await import('../start.mjs')

if(process.env.TEST_RECOVERY==='1'){
 const {users}=await import('../db.mjs')
 const {issue}=await import('../recovery.mjs')
 await new Promise(r=>setTimeout(r,200))
 console.log(await issue(await users.findOne({role:'superadmin'})))
}
