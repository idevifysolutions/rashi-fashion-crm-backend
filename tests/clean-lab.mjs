import {MongoClient} from 'mongodb'
const dbName=process.argv[2]
if(process.env.NODE_ENV==='production'||!['rashi_preview','rashi_browser_lab'].includes(dbName))throw Error('Choose rashi_preview or rashi_browser_lab on local MongoDB only')
const client=new MongoClient('mongodb://127.0.0.1:27017',{directConnection:true,serverSelectionTimeoutMS:2500})
try{
 const db=client.db(dbName)
 for(const {name} of await db.listCollections().toArray())console.log(dbName,name,await db.collection(name).estimatedDocumentCount())
 if(process.argv[3]==='--confirm-drop-'+dbName){
  await db.dropDatabase()
  console.log('Removed local QA database',dbName)
 }else console.log('Dry run only. Stop the lab and review the target before using --confirm-drop-'+dbName)
}finally{await client.close()}
