// Offline export for an encrypted volume. Only restore into a fresh staging DB.
import {MongoClient,BSON} from 'mongodb'
import {createReadStream,createWriteStream} from 'node:fs'
import {createGzip,createGunzip} from 'node:zlib'
import {pipeline} from 'node:stream/promises'
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'
const collections=['branches','units','users','reports','visits']
const line=data=>BSON.EJSON.stringify(data,{relaxed:false})+'\n'
export async function backup(db,file){
 const totals={}
 async function* records(){
  yield line({format:'rashi-v1'})
  for(const name of collections){
   totals[name]=0
   for await(const row of db.collection(name).find({},{batchSize:500})){
    yield line({name,row})
    totals[name]++
   }
  }
  yield line({totals})
 }
 await pipeline(records(),createGzip(),createWriteStream(file,{flags:'wx',mode:0o600}))
 return totals
}
export async function restore(db,file){
 if(!/^rashi_restore_[a-zA-Z0-9_]+$/.test(db.databaseName)||await db.listCollections().hasNext())throw Error('Restore requires a new empty rashi_restore_* database')
 const totals=Object.fromEntries(collections.map(name=>[name,0]))
 let header=false,complete=false,batch=[],current
 async function flush(){
  if(batch.length)await db.collection(current).insertMany(batch)
  batch=[]
 }
 await pipeline(createReadStream(file),createGunzip(),async stream=>{
  for await(const text of createInterface({input:stream,crlfDelay:Infinity})){
   const rec=BSON.EJSON.parse(text)
   if(!header&&rec.format==='rashi-v1'){header=true;continue}
   if(!header||complete)throw Error('Invalid backup format')
   if(rec.totals){
    await flush()
    for(const name of collections){
     if(rec.totals[name]!==totals[name]||await db.collection(name).countDocuments()!==totals[name])throw Error('Restore count mismatch')
    }
    complete=true
    continue
   }
   if(!collections.includes(rec.name)||!rec.row?._id)throw Error('Unexpected record')
   if(current!==rec.name||batch.length>=500)await flush()
   current=rec.name
   batch.push(rec.row);totals[current]++
  }
 })
 if(!complete)throw Error('Incomplete archive')
 return totals
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [, ,mode,file]=process.argv
 if(!file||!['backup','restore'].includes(mode))throw Error('Expected backup or restore and an archive path')
 const uri=mode==='restore'?process.env.RESTORE_URI:process.env.MONGODB_URI
 if(!uri||mode==='backup'&&process.env.CRM_WRITES_PAUSED!=='yes')throw Error('Check database URI and confirm offline backup')
 const client=new MongoClient(uri)
 try{
  await client.connect()
  const db=client.db()
  if(mode==='backup'&&!await db.collection('users').findOne({role:'superadmin'}))throw Error('No owner in source')
  console.log(await (mode==='backup'?backup:restore)(db,file))
 }finally{await client.close()}
}
