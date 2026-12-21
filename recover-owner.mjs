import {users,shutdown} from './db.mjs'
import {issue} from './recovery.mjs'
try{
 if(!process.stdout.isTTY||!process.stdin.isTTY)throw Error('Use a private interactive terminal')
 const user=await users.findOne({space:'live',role:'superadmin',active:true})
 if(!user)throw Error('No active Superadmin')
 console.log('Private recovery key expires in 15 minutes')
 console.log(await issue(user))
}finally{await shutdown()}
