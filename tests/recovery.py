import subprocess,os,time
from pathlib import Path
from playwright.sync_api import sync_playwright
server=subprocess.Popen(['node','--import','./tests/sms-fixture.mjs','tests/fixture-server.mjs'],env=dict(os.environ,TEST_DB='crm_test_'+str(time.time_ns()),PORT=os.environ.get('QA_API_PORT','4186')),stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
try:
 assert 'ready' in server.stdout.readline()
 with sync_playwright() as pw:
  exe=next((Path.home()/'AppData/Local/ms-playwright').glob('chromium_headless_shell-*/**/chrome-headless-shell.exe'),None)
  browser=pw.chromium.launch(executable_path=exe)
  p=browser.new_page(viewport={'width':1280,'height':1024})
  p.set_default_timeout(6000)
  errors=[]
  p.on('pageerror',lambda e:errors.append(str(e)))
  def click(s):p.get_by_role('button',name=s,exact=True).click()
  def wait(s):p.get_by_text(s,exact=True).first.wait_for()
  def fill(key,value):(p.locator('dialog[open]') if p.locator('dialog[open]').count() else p).locator('[name="'+key+'"]').fill(value)
  def logout():
   p.locator('#profileMenuBtn').click();click('Sign out');wait('Staff sign in')
  def login(login,password):
   fill('login',login);fill('password',password);click('Sign in')
  p.goto(os.environ.get('QA_WEB_URL','http://127.0.0.1:4186'))
  wait('Staff sign in')
  assert not p.get_by_text('Owner Sign Up').count()
  p.screenshot(path='tests/portal.png')
  fill('login','owner@example.test');click('Forgot password?');click('Send OTP to registered phone')
  wait('6-digit OTP')
  code=server.stdout.readline().strip().split()[-1]
  assert len(code)==6
  fill('code','000000');fill('password','After1234');fill('confirm','Wrong1234')
  click('Reset password');wait('Passwords do not match')
  fill('confirm','After1234');click('Reset password');wait('Invalid or expired OTP')
  fill('code',code);click('Reset password');wait('Password updated');click('Back to sign in')
  assert not p.request.post('http://127.0.0.1:'+os.environ.get('QA_API_PORT','4186')+'/api',data={'action':'reset','login':'admin','code':code,'password':'Other1234','confirm':'Other1234'}).ok
  login('admin','Before123');wait('Invalid username or password')
  import json
  def timed_login(account):
   fill('login',account);fill('password','After1234')
   t=time.monotonic()
   with p.expect_response(lambda response:response.url.endswith('/api') and response.request.post_data_json.get('action')=='browserLogin') as pending:
    click('Sign in')
   wait('Branch Overview')
   elapsed=round(1000*(time.monotonic()-t))
   assert pending.value.json()['u']['role']=='superadmin'
   print('Chromium submit to dashboard',elapsed,'ms')
   return elapsed
  desktop=timed_login('owner@example.test');logout()
  p.set_viewport_size({'width':390,'height':844})
  p.screenshot(path='tests/portal-mobile.png')
  assert p.evaluate('document.documentElement.scrollWidth<=390')
  mobile=timed_login('+91 9000000001')
  Path('tests/real-login.json').write_text(json.dumps({'desktopMs':desktop,'mobileViewportMs':mobile}),encoding='utf8')
  assert not errors,errors
  print('PASS: browser recovery with simulated Twilio, mismatch, incorrect OTP, replay, old password denied, new email and mobile login.')
  browser.close()
finally:
 if server.poll() is None:server.communicate('stop\n',timeout=15)
