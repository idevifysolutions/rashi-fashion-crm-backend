"""Publish a read-only local QA summary, excluding credentials and raw identities."""
from pathlib import Path
from datetime import datetime
import json

root=Path(__file__).resolve().parents[1]
out=root/'release'
lab=out/'browser-lab'
load=lambda f:json.loads(f.read_text(encoding='utf-8-sig'))
api=load(root/'tests/cashier-api-load.json')
usage=[a for a in api if a['mode']=='usage']
login=[a for a in api if a['mode']=='login']
assert len(login)==3 and len(usage)>=2 and api[-1]['mode']=='refresh'
assert all(a['population']==1000000 and a['count']==10000 for a in api)
def browser(folder):
 rows=[r for f in (lab/folder).glob('timing-*.json') for r in load(f)['sessions']]
 assert rows
 ok=[r for r in rows if not r.get('error') and r.get('elapsed',0)>0]
 assert ok
 t=[r['clicked'] for r in ok]
 by_role=[]
 for role,name in [('superadmin','Owner'),('admin','Manager'),('enduser','Cashier')]:
  times=[r['elapsed'] for r in ok if r['role']==role]
  if times:by_role.append((name,len(times),max(times)))
 return dict(count=len(rows),unique=len(set(r['login'] for r in rows)),success=len(ok),maximum=max(r['elapsed'] for r in ok),over5=sum(r['elapsed']>5000 for r in ok),spread=round(max(t)-min(t),2),overlap=max(t)<min(r['clicked']+r['elapsed'] for r in ok),roles=by_role)
desktop=browser('cashier-run')
mobile=browser('cashier-mobile')
def card(name,d):
 table=''.join(f'<tr><td>{role}</td><td>{n}</td><td>{ms} ms</td></tr>' for role,n,ms in d['roles'])
 return f"""<section><h2>{name}</h2><strong>{d['success']} / {d['count']} rendered</strong><p>Clicks spanned {d['spread']} ms. All sessions overlapped {"✓" if d['overlap'] else "✗"}</p>
 <table><tr><th>Role</th><th>Sessions</th><th>Slowest</th></tr>{table}</table></section>"""
failures=sum(sum(a['errors'].values()) for a in api)
writes=sum(a['writes'] for a in usage)
seconds=sum(a['seconds'] for a in usage)
passed=desktop['unique']==desktop['success']==desktop['count']==10000 and desktop['overlap'] and not desktop['over5']
results=''.join(f"<tr><td>{i}</td><td>{a['peak']:,}</td><td>{a['p95ms']} ms</td><td>{a['maxMs']} ms</td><td>{a['over5s']}</td></tr>" for i,a in enumerate(login,1))
page=f"""<!DOCTYPE html><html lang="en"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Rashi Fashion Group · Browser test</title>
<style>
*{{box-sizing:border-box}} body{{margin:0;background:#fcf8f2;color:#39162b;font:16px/1.6 system-ui}}main{{max-width:980px;margin:auto;padding:24px 14px}}header,section{{border-radius:18px;padding:clamp(15px,3vw,32px);margin-bottom:16px}}header{{background:linear-gradient(120deg,#2d0a20,#631840);color:#fff9ef;border:1px solid #d4aa56}}small{{color:#ffe19c;letter-spacing:.12em;font-weight:bold}}h1,h2{{font-family:Georgia,serif;line-height:1.2}}h1{{font-size:clamp(28px,4vw,44px)}}h2{{margin-top:0}}section{{background:white;border:1px solid #e5d6c6;overflow:auto}}.pair{{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:0 16px}}table{{width:100%;text-align:right;border-collapse:collapse;font-variant-numeric:tabular-nums}}th,td{{padding:10px 6px;border-bottom:1px solid #ede5da}}td:first-child,th:first-child{{text-align:left}}th{{font-size:13px}}strong{{font-size:21px}}p{{margin:10px 0}}a{{color:#6e1647}}@media(max-width:480px){{table{{font-size:13px}}td,th{{padding:8px 3px}}}}
</style><main>
<header><small>RASHI FASHION GROUP · {datetime.now():%d %b %Y}</small>
<h1>Browser target {"met" if passed else "unverified"}</h1>
<strong>{desktop['unique']:,} of 10,000 simultaneous desktop sessions measured</strong>
<p>Every user must see a complete dashboard within five seconds. The desktop and mobile runs are separate. The test worker stopped opening pages at its memory reserve.</p></header>
<div class="pair">{card('Chromium · desktop',desktop)}{card('Chromium · mobile emulation',mobile)}</div>
<section><h2>Server load · 1,000,000 test accounts</h2><p>Three waves of 10,000 API sign-ins on existing local connections. Client credentials were precomputed. Browser processing, rendering and real network latency are excluded.</p>
<table><tr><th>Wave</th><th>Peak</th><th>p95</th><th>Max</th><th>Over 5s</th></tr>{results}</table>
<p>{len(usage)} rounds of continuous use over {seconds:.1f} seconds · {len(usage)*10000:,} requests · {writes:,} writes · {failures:,} errors across all phases.</p><p>Peak simultaneous requests during usage rounds reached {max(a['peak'] for a in usage):,}. The usage requests were staggered across each round.</p></section>
<section><h2>How timing works</h2><p>Each Chromium session signs in through the UI. The clock runs from a trusted click until the correct role dashboard appears, fonts and images load, finite animations finish and two frames render. Identity is checked against the account used.</p>
<a href="CRM-checklist.md">Full checklist</a></section></main></html>"""
(out/'CRM-performance.html').write_text(page,encoding='utf8')
print(json.dumps(dict(desktop=desktop,mobile=mobile,usageSeconds=round(seconds,2),writes=writes,errors=failures,passed=passed)))
