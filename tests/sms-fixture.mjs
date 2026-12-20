import {randomInt} from 'node:crypto'
if(!process.env.TEST_DB?.startsWith('crm_test_'))throw Error('Test database required')
process.env.SMS_STUB='1'
process.env.DEV_OTP='0'
process.env.TWILIO_ACCOUNT_SID='AC_fixture'
process.env.TWILIO_AUTH_TOKEN='fixture'
process.env.TWILIO_VERIFY_SERVICE_SID='VA_fixture'
let otp
globalThis.fetch=async(url,options)=>{
 if(!url.startsWith('https://verify.twilio.com/v2/Services/VA_fixture/')||
 options.headers.Authorization!=='Basic '+Buffer.from('AC_fixture:fixture').toString('base64'))throw Error('Invalid provider request')
 const fields=options.body
 if(url.endsWith('/Verifications')&&fields.get('To')==='+919000000001'&&fields.get('Channel')==='sms'){
  otp=String(randomInt(100000,1000000))
  console.log('Test inbox:',otp)
  return Response.json({sid:'VE_fixture',status:'pending'})
 }
 if(url.endsWith('/VerificationCheck')&&fields.get('VerificationSid')==='VE_fixture'){
  const ok=otp&&fields.get('Code')===otp
  if(ok)otp=null
  return Response.json({sid:'VE_fixture',status:ok?'approved':'pending'})
 }
 throw Error('Unexpected SMS request')
}
