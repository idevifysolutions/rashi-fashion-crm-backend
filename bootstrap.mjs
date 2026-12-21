// One-time private console command. Never registered as an HTTP route.
import {randomBytes,randomUUID,scryptSync} from 'node:crypto'
import {createInterface} from 'node:readline/promises'
import {users,shutdown} from './src/config/db.js'
import {enroll} from './src/services/browser-login.js'
const input=createInterface({input:process.stdin,output:process.stdout})
try{
 if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error('Use a private interactive console')
 if(await users.findOne({space:'live',role:'superadmin'}))throw Error('Owner already exists')
 const name=(await input.question('Owner name: ')).trim()
 const phone=(await input.question('Mobile number (10 digits): ')).trim()
 const email=(await input.question('Email (optional): ')).trim().toLowerCase()
 if(!name||name.length>300||!/^\d{10}$/.test(phone)||email&&(email.length>300||!/^\S+@[^@\s]+\.\S+$/.test(email)||email.endsWith('@rashi.local')))throw Error('Invalid owner details')
 const password=randomBytes(9).toString('base64url').slice(0,9),salt=randomBytes(16).toString('hex')
 await users.insertOne({id:randomUUID(),name,phone,...(email?{email}:{}),login:'admin',space:'live',role:'superadmin',active:true,version:0,branch:'All',years:0,salt,hash:scryptSync(password,salt,32).toString('hex'),...await enroll(password)})
 console.log('Owner username admin. Save this one-time display in your password manager and rotate after sign-in.')
 console.log(password)
}finally{input.close();await shutdown()}
