import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {db,users,visits} from '../src/config/db.js'

// A disposable store day. Only prior history and timestamps are fixtures.
// Intake, assignment, grading and recommendations use the normal CRM paths.
export async function showroomDay(api,admin,seller,unit){
 if(db.databaseName!==process.env.TEST_DB||!db.databaseName.startsWith('crm_test_')||process.env.NODE_ENV==='production')throw Error('Isolated test database required')
 const retail='Saree retail',wholesale='Saree wholesale',wedding='Wedding / Basta'
 const staff=[
  ['Asha',8,wedding,100,48],['Meera',7,wedding,100,6],
  ['Kavita',9,wholesale,100,37],['Nisha',8,retail,100,65],
  ['Ravi',5,'Lehenga',40,35],['Pooja',5,'Suit',40,29],
  ['Farah',4,retail,40,18],['Neha',1,retail,6,26],
  ['Kiran',2,'Suit',6,12],['Dev',2,'Other',6,55]]
 const now=Date.now(),ago=m=>new Date(now-m*60000)
 const profile={}
 for(const [name,years,expertise,count,idle] of staff){
  await api(admin,'salesperson',{unit,name,years:String(years),expertise})
  const p=await users.findOne({role:'salesperson',name,unit})
  profile[name]=p.id
  await users.updateOne({_id:p._id},{$set:{created:ago(150*1440),freeSince:ago(idle)}})
  const history=Array.from({length:count},(_,i)=>{
   const sold=i%2===0,amount=count===100?24000:count===40?11000:3200
   const start=(i+1)*1440+60
   return {id:randomUUID(),branch:p.branch,space:p.space,unit,staff:p.id,agent:name,name:'Past visit '+name+' '+(i+1),
    phone:'0000000000',category:expertise,budget:amount,created:ago(start),assigned:ago(start-3),released:ago(start-30),closed:ago(start-31),
    status:sold?'Purchased':'Left without buying',...(sold?{sales:amount,profit:amount*.2}:{reason:'Comparing options'}),
    feedbackBy:'Preview Admin',feedbackRole:'admin',enteredBy:'Preview Admin'}
  })
  await visits.insertMany(history)
 }
 const cases=[
  ['Anjali',82500,retail,'Nisha'],['Deepa',24500,'Suit','Pooja'],
  ['Ritu',165000,wedding,'Asha'],['Manish',110000,wholesale,'Kavita'],
  ['Simran',32000,'Lehenga','Ravi'],['Arjun',22000,retail,'Farah'],
  ['Isha',4800,retail,'Neha'],['Sonal',9500,'Suit','Kiran'],
  ['Gita',3500,'Other','Dev'],['Zoya',54000,retail,'Asha']]
 for(const [i,[name,budget,category,expected]] of cases.entries()){
  await api(i%2?admin:seller,'intake',{unit,name,category,budget:String(budget),phone:'00000000'+String(i+10)})
  if(i<2){
   const row=await visits.findOne({name,status:'Waiting'})
   await api(admin,'assign',{id:row.id,staff:profile[expected]})
   await visits.updateOne({id:row.id},{$set:{created:ago(24-i*9),assigned:ago(22-i*9)}})
  }
 }
 const {team,visits:list}=(await api(admin,'state')).body
 assert.equal(team.length,10)
 assert.equal(team.filter(p=>p.busySince).length,2)
 for(const [name,budget,category,expected] of cases.slice(2)){
  const row=list.find(v=>v.name===name)
  const selected=team.find(p=>p.id===row.suggestion.id)
  assert.equal(selected.name,expected,name)
  console.log(name,budget,category,selected.name,selected.grade)
 }
 assert.equal(list.find(v=>v.name==='Ritu').suggestion.longestFree,true)
}
