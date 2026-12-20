"""Reject missing users, duplicate sessions, non-overlapping waves or missed deadlines."""
from pathlib import Path
import argparse,json
p=argparse.ArgumentParser()
p.add_argument('folder',type=Path)
args=p.parse_args()
sessions=[]
for file in sorted(args.folder.glob('timing-*.json')):
 sessions.extend(json.loads(file.read_text(encoding='utf8'))['sessions'])
if not sessions: raise SystemExit('No browser results')
expected={f'lab{i:05}' for i in range(10000)}
seen={s['login'] for s in sessions}
success=[s for s in sessions if not s.get('error') and 0<s.get('elapsed',0) and s.get('clicked',0)>0]
times=sorted(s['elapsed'] for s in success)
clicks=[s['clicked'] for s in success]
overlap=bool(times) and max(clicks)<min(s['clicked']+s['elapsed'] for s in success)
result=dict(total=len(sessions),unique=len(seen),missing=len(expected-seen),duplicates=len(sessions)-len(seen),
 errors=len(sessions)-len(times),over5s=sum(t>5000 for t in times),maxMs=max(times,default=None),
 clickSpreadMs=round(max(clicks)-min(clicks),2) if clicks else None,allOverlapped=overlap)
result['passed']=len(times)==len(sessions)==10000 and seen==expected and overlap and not result['over5s']
print(json.dumps(result,indent=2))
raise SystemExit(0 if result['passed'] else 1)
