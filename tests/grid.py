"""Synchronized Chromium workers. Only the isolated QA server is forwarded."""
import asyncio,csv,json,re,sys,time,uuid
from pathlib import Path
import argparse

root=Path(__file__).resolve().parents[1]
lab=root/'release/browser-lab'
parser=argparse.ArgumentParser()
parser.add_argument('--hosts',type=Path,help='JSON object of verified SSH aliases and Chromium session counts')
parser.add_argument('--local-check',action='store_true')
args=parser.parse_args()
if args.local_check and not args.hosts:
 plan=[(None,3),(None,3)]
elif args.hosts and not args.local_check:
 plan=list(json.loads(args.hosts.read_text(encoding='utf-8-sig')).items())
 if any(not re.fullmatch('[a-zA-Z0-9][a-zA-Z0-9_.-]*',h) or type(n)!=int or n<1 for h,n in plan) or sum(n for _,n in plan)!=10000:
  raise SystemExit('Provide verified host aliases with capacity for exactly 10,000 sessions')
else:parser.error('Choose --hosts or --local-check')
with (lab/'logins.csv').open(newline='') as f:
 accounts=list(csv.DictReader(f))
if len(accounts)!=10000 or len({a['id'] for a in accounts})!=10000:raise SystemExit('Invalid lab roster')
dest=lab/'grid'/uuid.uuid4().hex
dest.mkdir(parents=True)
print('Evidence',dest,flush=True)

async def main():
 processes=[]
 slots=asyncio.Semaphore(12)
 async def arm(index,host,users):
  cmd=[sys.executable,'-u',str(root/'tests/chromium-burst.py'),'--worker']
  if host:
   cmd=['ssh','-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=12','-o','ExitOnForwardFailure=yes','-R','127.0.0.1:5182:127.0.0.1:5182',host,'python3 -u crm-worker/chromium-burst.py --worker']
  async with slots:
   p=await asyncio.create_subprocess_exec(*cmd,stdin=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE,limit=4194304)
   processes.append(p)
   p.stdin.write(json.dumps(users).encode()+b'\n')
   await p.stdin.drain()
   while line:=await p.stdout.readline():
    if line.strip()==f'ARMED {len(users)}'.encode():
     print('Ready',index,len(users),flush=True)
     return index,p,users
   raise RuntimeError(f'Worker {index} did not prepare all assigned logins')
 async def collect(index,p,users):
  while line:=await p.stdout.readline():
   if not line.startswith(b'RESULT '):continue
   results=json.loads(line[7:])
   if sorted((u['login'],u['role']) for u in users)!=sorted((u['login'],u['role']) for u in results):
    raise RuntimeError('Worker identity mismatch')
   (dest/f'timing-{index:04}.json').write_text(json.dumps(dict(sessions=results)),encoding='utf8')
   if await p.wait()!=0:raise RuntimeError('Worker failed')
   return results
  raise RuntimeError(f'Worker {index} disconnected')
 try:
  jobs=[]
  offset=0
  for index,(host,n) in enumerate(plan):
   jobs.append(arm(index,host,accounts[offset:offset+n]))
   offset+=n
  ready=await asyncio.wait_for(asyncio.gather(*jobs),900)
  deadline=int(time.time()*1000)+(1500 if args.local_check else 15000)
  for _,p,_ in ready:p.stdin.write(f'{deadline}\n'.encode())
  rows=await asyncio.wait_for(asyncio.gather(*(collect(*entry) for entry in ready)),90)
  data=[r for row in rows for r in row]
  if any(r.get('error') for r in data):raise RuntimeError('Browser errors')
  span=max(r['clicked'] for r in data)-min(r['clicked'] for r in data)
  overlap=max(r['clicked'] for r in data)<min(r['clicked']+r['elapsed'] for r in data)
  slow=max(r['elapsed'] for r in data)
  print('Local check' if args.local_check else 'Grid',len(data),'sessions, spread',round(span,2),'ms, max',slow,'ms, overlap',overlap)
  if not overlap or slow>5000:raise RuntimeError('Timing gate failed')
  if not args.local_check:
   check=await asyncio.create_subprocess_exec(sys.executable,str(root/'tests/browser-results.py'),str(dest))
   if await check.wait():raise RuntimeError('Coverage gate failed')
 finally:
  for p in processes:
   if p.returncode is None:p.stdin.close()
  try:
   await asyncio.wait_for(asyncio.gather(*(p.wait() for p in processes)),10)
  except asyncio.TimeoutError:
   for p in processes:
    if p.returncode is None:p.terminate()
   await asyncio.gather(*(p.wait() for p in processes))
asyncio.run(main())
