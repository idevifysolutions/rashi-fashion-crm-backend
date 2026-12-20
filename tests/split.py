"""Run all role workflows with a separately built static site and API."""
from pathlib import Path
from tempfile import TemporaryDirectory
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from functools import partial
from threading import Thread
import os,sys,subprocess
web=Path(__file__).resolve().parents[2]/'frontend'
class Static(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
with TemporaryDirectory() as folder:
 subprocess.run(['node','node_modules/vite/bin/vite.js','build','--outDir',folder],cwd=web,env=dict(os.environ,VITE_API_URL='http://127.0.0.1:4179'),check=True)
 with ThreadingHTTPServer(('127.0.0.1',0),partial(Static,directory=folder)) as server:
  origin='http://127.0.0.1:'+str(server.server_port)
  Thread(target=server.serve_forever,daemon=True).start()
  try:
   for script in ['tests/smoke.py','tests/recovery.py']:
    subprocess.run([sys.executable,'-X','utf8',script],env=dict(os.environ,QA_WEB_URL=origin,QA_API_PORT='4179',FRONTEND_ORIGIN=origin),check=True)
  finally:server.shutdown()
