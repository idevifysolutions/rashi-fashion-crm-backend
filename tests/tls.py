"""Browser authentication over HTTPS on two different local test sites."""
import os,ssl,subprocess,shutil
from pathlib import Path
from threading import Thread
from tempfile import TemporaryDirectory
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
web=Path(__file__).resolve().parents[2]/'frontend'
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
with TemporaryDirectory() as tmp:
 folder=Path(tmp)
 key,cert=folder/'key.pem',folder/'cert.pem'
 openssl=shutil.which('openssl') or 'C:/Program Files/Git/usr/bin/openssl.exe'
 subprocess.run([openssl,'req','-x509','-nodes','-newkey','rsa:2048','-days','1','-keyout',key,'-out',cert,'-subj','/CN=store.test','-addext','subjectAltName=DNS:store.test,DNS:service.test'],check=True,stderr=subprocess.DEVNULL)
 subprocess.run(['node','node_modules/vite/bin/vite.js','build','--outDir',folder/'site'],cwd=web,env=dict(os.environ,VITE_API_URL='https://service.test:4451'),check=True,stdout=subprocess.DEVNULL)
 with ThreadingHTTPServer(('127.0.0.1',4450),partial(Quiet,directory=str(folder/'site'))) as static:
  tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
  tls.load_cert_chain(cert,key)
  static.socket=tls.wrap_socket(static.socket,server_side=True)
  Thread(target=static.serve_forever,daemon=True).start()
  server=subprocess.Popen(['node','tests/tls-fixture.mjs',key,cert],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
  try:
   assert 'ready' in server.stdout.readline()
   with sync_playwright() as pw:
    b=pw.chromium.launch(args=['--no-proxy-server','--host-resolver-rules=MAP store.test 127.0.0.1, MAP service.test 127.0.0.1'])
    p=b.new_page(ignore_https_errors=True)
    p.set_default_timeout(10000)
    p.goto('https://store.test:4450')
    p.locator('[name=login]').fill('admin')
    p.locator('[name=password]').fill('Sample123')
    p.get_by_role('button',name='Sign in',exact=True).click()
    for i in range(2):
     p.get_by_text('Branch Overview',exact=True).first.wait_for()
     if i==0:
      p.evaluate('document.fonts.ready');p.wait_for_load_state('networkidle');p.reload()
    c=next(c for c in p.context.cookies() if c['name']=='crm')
    assert c['secure'] and c['httpOnly'] and c['sameSite']=='None' and c.get('partitionKey')
    p.locator('#profileMenuBtn').click()
    p.get_by_role('button',name='Sign out').click()
    p.get_by_text('Staff sign in',exact=True).wait_for()
    assert not any(c['name']=='crm' for c in p.context.cookies())
    print('PASS separate HTTPS sites, Secure HttpOnly Partitioned cookie, reload and logout')
    b.close()
  finally:
   static.shutdown()
   if server.poll() is None:server.communicate('stop',timeout=20)
