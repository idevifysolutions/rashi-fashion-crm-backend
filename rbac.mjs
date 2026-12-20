const shared=['state','logout']
const management=['add','edit','remove','otp','reset']
const desk=['intake','release','finish']
const permissions=new Map([
 ['guest',new Set(['state','login','loginSalt','browserLogin','otp','reset','logout'])],
 ['superadmin',new Set([...shared,...management,'branch','unit','photo','password','changePhone','confirmPhone'])],
 ['admin',new Set([...shared,...management,...desk,'password','requirement','report','assign','salesperson','removeSalesperson','availability','sale'])],
 ['enduser',new Set([...shared,...desk])]
])
export function authorize(user,action){
 if(!permissions.get(user ? user.role : 'guest')?.has(action)){
  throw Object.assign(Error(user?'This action is not available for your role.':'Sign in to continue.'),{expected:true,status:user?403:401})
 }
}
