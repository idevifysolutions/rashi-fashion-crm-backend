import {randomInt,createHash,timingSafeEqual} from 'node:crypto'
const env=process.env
const test=env.TEST_DB?.startsWith('crm_test_')
const digest=s=>createHash('sha256').update(s).digest()
const fail=message=>{throw Object.assign(Error(message),{expected:true})}
export function smsAvailable(){
 return !!(env.TWILIO_ACCOUNT_SID&&env.TWILIO_AUTH_TOKEN&&env.TWILIO_VERIFY_SERVICE_SID||env.SMS_URL?.startsWith('https://')&&env.SMS_TOKEN)
}
async function twilio(endpoint,fields){
 const url='https://verify.twilio.com/v2/Services/'+encodeURIComponent(env.TWILIO_VERIFY_SERVICE_SID)+'/'+endpoint
 const credentials=Buffer.from(env.TWILIO_ACCOUNT_SID+':'+env.TWILIO_AUTH_TOKEN).toString('base64')
 let res
 try{
  res=await fetch(url,{method:'POST',headers:{Authorization:'Basic '+credentials},body:new URLSearchParams(fields),signal:AbortSignal.timeout(10000),redirect:'error'})
 }catch{fail('SMS service unreachable. Please try again.')}
 if(res.status===404&&endpoint==='VerificationCheck')return {status:'expired'}
 if(res.status===429)fail('Too many SMS requests. Please wait before retrying.')
 if(!res.ok)fail('SMS service rejected the request. Contact your administrator.')
 return res.json()
}
export async function sendCode(phone){
 const to='+91'+phone
 if(test&&env.DEV_OTP==='1'){
  const code=String(randomInt(100000,1000000))
  console.log('Local OTP:',code)
  return {digest:digest(code)}
 }
 if(test&&process.env.SMS_STUB!=='1')fail('SMS disabled during tests.')
 if(env.TWILIO_VERIFY_SERVICE_SID&&env.TWILIO_ACCOUNT_SID&&env.TWILIO_AUTH_TOKEN){
  const result=await twilio('Verifications',{To:to,Channel:'sms'})
  if(result.status!=='pending'||!result.sid)fail('SMS verification could not be started.')
  return {sid:result.sid}
 }
 if(!env.SMS_URL?.startsWith('https://')||!env.SMS_TOKEN)fail('SMS recovery is not configured. Contact the administrator.')
 const code=String(randomInt(100000,1000000))
 const res=await fetch(env.SMS_URL,{method:'POST',headers:{Authorization:'Bearer '+env.SMS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({to,code}),signal:AbortSignal.timeout(8000),redirect:'error'})
 if(!res.ok)fail('SMS delivery failed.')
 return {digest:digest(code)}
}
export async function verifyCode(ticket,code){
 if(!/^\d{6}$/.test(code))return false
 if(ticket.sid){
  const result=await twilio('VerificationCheck',{VerificationSid:ticket.sid,Code:code})
  return result.status==='approved'&&result.sid===ticket.sid
 }
 return timingSafeEqual(ticket.digest,digest(code))
}
