"""One Chromium context per unique QA account. Only for the local browser lab."""
import argparse, asyncio, csv, json, time
from pathlib import Path
from playwright.async_api import async_playwright
import psutil,sys

LAB=Path('release/browser-lab')
URL='http://127.0.0.1:5182'
parser=argparse.ArgumentParser()
parser.add_argument('--group',type=int,default=0)
parser.add_argument('--start-ms',type=int,help='Common UTC Unix millisecond deadline for all prepared workers')
parser.add_argument('--count',type=int,default=20)
parser.add_argument('--offset',type=int,default=0)
parser.add_argument('--mobile',action='store_true',help='Use a 390px-wide Chromium viewport')
parser.add_argument('--worker',action='store_true',help='Read an isolated test shard from the coordinator over stdin')
args=parser.parse_args()
assert 0<=args.group<500 and 0<=args.offset<20 and 1<=args.count<=10000-args.group*20-args.offset
multi=args.offset+args.count>20
source=LAB/('logins.csv' if multi else f'group-{args.group:03}.csv')
first=args.offset+(args.group*20 if multi else 0)
if args.worker:
 accounts=json.loads(sys.stdin.readline())
 args.count=len(accounts)
 if not 1<=args.count<=10000:raise ValueError('Empty or oversized worker assignment')
else:
 with source.open(newline='') as f:
  accounts=list(csv.DictReader(f))[first:first+args.count]
assert len(accounts)==args.count and len(set(a['id'] for a in accounts))==args.count

# Measure in the renderer's monotonic clock from the real mouse click to the
# first frame after the complete role-specific DOM and visible resources settle.
instrument="""({role,login,requireVisit})=>{
 const button=document.querySelector('button.submit');
 if (!button) throw Error('Missing sign-in button');
 window.measured=new Promise(resolve=>{
  button.addEventListener('click',async e=>{
   const start=e.timeStamp, clicked=performance.timeOrigin+start;
   const done=(error=null)=>resolve({clicked,elapsed:Math.ceil(performance.now()-start),error});
   if(!e.isTrusted)return done('untrusted click');
   const deadline=setTimeout(()=>done('dashboard timeout'),30000);
   const rendered=()=>{
    if(!document.querySelector('#profileMenuBtn')||document.querySelector('.portal'))return false;
    if(role==='superadmin')return document.querySelectorAll('.branch-card').length===4 &&
      document.querySelector('#view-overview h1') && document.querySelector('[aria-label="Group Summary"]');

    if(role==='admin')return document.querySelector('.roster') && document.body.innerText.includes('In service');
    return document.body.innerText.includes('Unit desk') &&
      (!requireVisit||document.body.innerText.includes('QA visit'));
   };
   const frame=()=>new Promise(r=>requestAnimationFrame(r));
   while(!rendered()){
    if(document.querySelector('[role=alert]'))return done('UI error');
    if(performance.now()-start>30000)return;
    await frame();
   }
   document.body.getBoundingClientRect();
   await document.fonts.ready;
   try{await Promise.all([...document.images].filter(i=>i.getClientRects().length).map(i=>i.decode()))}
   catch{return done('image failed')}
   await Promise.allSettled(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished));
   await frame();await frame();
   clearTimeout(deadline);
   done(rendered()?null:'dashboard disappeared');
  },{capture:true,once:true});
 });
 const r=button.getBoundingClientRect();
 return [r.left+r.width/2,r.top+r.height/2];
}"""

def free_mb():
 return round(psutil.virtual_memory().available/1048576)

async def main():
 async with async_playwright() as pw:
  exe=next((Path.home()/'AppData/Local/ms-playwright').glob('chromium_headless_shell-*/**/chrome-headless-shell.exe'),None)
  browser=await pw.chromium.launch(executable_path=exe)
  ready=[]
  async def prepare(user):
   ctx=await browser.new_context(is_mobile=args.mobile,has_touch=args.mobile,viewport={'width':390 if args.mobile else 1280,'height':844})
   p=await ctx.new_page()
   p.set_default_timeout(35000)
   errors=[]
   p.on('pageerror',lambda exc:errors.append(type(exc).__name__))
   await p.goto(URL)
   await p.locator('[name="login"]').fill(user['login'])
   await p.locator('[name="password"]').fill(user['password'])
   await p.evaluate('document.fonts.ready')
   await p.locator('button.submit').scroll_into_view_if_needed()
   point=await p.evaluate(instrument,dict(role=user['role'],login=user['login'],requireVisit=True))
   future=asyncio.get_running_loop().create_future()
   async def inspect(response):
    if not response.url.endswith('/api') or future.done():return
    data=response.request.post_data_json
    if data.get('action')!='browserLogin':return
    try:
     body=await response.json()
     valid=response.ok and body.get('u',{}).get('id')==user['id'] and body['u']['role']==user['role']
     if valid and user['role']=='enduser':
      valid=bool(body['visits']) and body['u']['branch']==user['branch'] and all(v['unit']==body['u']['unit'] and 'feedback' not in v for v in body['visits'])
     future.set_result(valid)
    except Exception:
     if not future.done():future.set_result(False)
   p.on('response',inspect)
   ready.append((user,p,point,future,errors))
  async def measure(entry):
   user,p,point,future,errors=entry
   result={'login':user['login'],'role':user['role']}
   try:
    await p.mouse.click(*point)
    data=await asyncio.wait_for(p.evaluate('window.measured'),35)
    result.update(data)
    if not data['error'] and not await asyncio.wait_for(future,5):result['error']='wrong identity'
    if errors:result['error']='page exception'
   except Exception as exc:result['error']=type(exc).__name__
   return result
  try:
   for i in range(0,len(accounts),2):
    if free_mb()<1700:break
    await asyncio.gather(*(prepare(a) for a in accounts[i:i+2]))
    print('Ready',len(ready),'Free MiB',free_mb(),flush=True)
   if not ready or (args.start_ms and len(ready)!=len(accounts)):raise RuntimeError('Insufficient RAM for this worker')
   if args.worker:
    if len(ready)!=len(accounts):raise RuntimeError('Worker lacks capacity')
    print('ARMED',len(ready),flush=True)
    args.start_ms=int(sys.stdin.readline())
   if args.start_ms:
    delay=args.start_ms/1000-time.time()
    if delay<=0:raise RuntimeError('Missed start time')
    await asyncio.sleep(delay)
   results=await asyncio.gather(*(measure(r) for r in ready))
   times=[x['elapsed'] for x in results if not x.get('error')]
   clicks=[x['clicked'] for x in results if 'clicked' in x]
   summary={'requested':args.count,'opened':len(results),'passed':len(times),'over5s':sum(t>5000 for t in times),
    'slowestMs':max(times,default=None),'clickSpreadMs':round(max(clicks)-min(clicks),2) if clicks else None}
   print(json.dumps(summary),flush=True)
   if args.worker:
    print('RESULT '+json.dumps(results),flush=True)
    return
   dest=LAB/('cashier-mobile' if args.mobile else 'cashier-run')
   dest.mkdir(exist_ok=True)
   out=dest/f"timing-{args.group:03}-{args.offset:02}{'-mobile' if args.mobile else ''}{'-larger' if multi else ''}.json"
   out.write_text(json.dumps({'summary':summary,'sessions':results},indent=2),encoding='utf8')
   for account,page,*_ in ready:
    if account['login'] in ('lab00000','lab00001','lab00005'):
     await page.screenshot(path=LAB/(account['role']+('-mobile' if args.mobile else '')+'.png'))
   if len(times)!=args.count or summary['over5s']:raise RuntimeError('Incomplete or slow browser burst')
  finally:await browser.close()
asyncio.run(main())
