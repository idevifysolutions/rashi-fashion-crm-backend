import subprocess,os,time
from pathlib import Path
from playwright.sync_api import sync_playwright
server=subprocess.Popen(['node','tests/fixture-server.mjs'],env=dict(os.environ,TEST_DB='crm_test_'+str(time.time_ns()),DEV_OTP='1',PORT='4179'),stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
try:
 assert 'ready' in server.stdout.readline()
 with sync_playwright() as pw:
  exe=next((Path.home()/'AppData/Local/ms-playwright').glob('chromium_headless_shell-*/**/chrome-headless-shell.exe'),None)
  browser=pw.chromium.launch(executable_path=exe)
  p=browser.new_page(viewport={'width':1280,'height':1024})
  p.set_default_timeout(10000)
  errors=[]
  p.on('pageerror',lambda e:errors.append(str(e)))
  import re
  def click(s):
   print(s,flush=True)
   try:p.get_by_role('button',name=re.compile('^'+re.escape(s)+'$',re.I)).first.click()
   except Exception:
    print(errors,p.locator('body').inner_text()[-550:])
    raise
  def wait(s):p.get_by_text(s,exact=True).first.wait_for()
  def fill(key,value):(p.locator('dialog[open]') if p.locator('dialog[open]').count() else p).locator('[name="'+key+'"]').fill(value)
  def logout():
   p.locator('#profileMenuBtn').click();click('Sign out');wait('Staff sign in')
  def login(login,password):
   fill('login',login);fill('password',password);click('Sign in')
  p.goto(os.environ.get('QA_WEB_URL','http://127.0.0.1:4179'))
  wait('Staff sign in')
  if os.environ.get('QA_WEB_URL'):
   api='http://127.0.0.1:4179/api'
   for origin,expected in [(os.environ['QA_WEB_URL'],204),('https://unknown.invalid',400)]:
    res=p.request.fetch(api,method='OPTIONS',headers={'Origin':origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'})
    assert res.status==expected
    if expected==204:
     assert res.headers['access-control-allow-origin']==origin and res.headers['access-control-allow-credentials']=='true'
    else:assert 'access-control-allow-origin' not in res.headers
   assert p.request.post(api,data={'action':'state'},headers={'Origin':'https://unknown.invalid'}).status==400
   assert p.request.get('http://127.0.0.1:4179/').status==404
   print('PASS split API and allowed/blocked origins')
  assert not p.get_by_text('Owner Sign Up').count()
  p.screenshot(path='tests/portal.png')
  url=p.url
  password='Before123'
  def fields(**values):
   for key,value in values.items():fill(key,value)
  def done():p.locator('dialog[open]').wait_for(state='hidden')
  def snap(name):
   p.screenshot(path='tests/'+name+'.png',full_page=True)
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),name
  def create(role,user,number):
   fields(name=user,phone=number,username=user,password=password)
   click('Create '+role);wait('Credentials ready');p.keyboard.press('Escape');done()
  def page(user,width):
   global p
   p=browser.new_page(viewport={'width':width,'height':900},is_mobile=width<700,has_touch=width<700)
   p.on('pageerror',lambda e:errors.append(str(e)))
   p.set_default_timeout(10000)
   p.goto(url);login(user,password);wait('+ Customer intake')
   return p
  owner=p
  login('admin',password);click('+ Add branch');fields(branch='Central',unit='Studio')
  p.locator('input[type=file]').set_input_files('../frontend/public/rf.svg')
  p.get_by_text('Choose a JPG',exact=False).wait_for()
  p.locator('input[type=file]').set_input_files('tests/portal.png')
  p.get_by_alt_text('Unit preview').wait_for();click('Create branch');done()
  click('Add unit to Central');fill('unit','Gallery');click('Create unit');done()
  snap('owner-check')
  p.locator('#openMmgBtn').click();click('+ Add Admin')
  p.locator('select[name=branch]').select_option(label='Central')
  create('Admin','manager1','9100000001')
  manager=page('manager1',1366)
  click('Sales staff')
  for name in ['Senior','Associate']:
   click('+ Add salesperson');fields(name=name,years='4');click('Save salesperson');done()
  timer=p.locator('.available time').first
  start=timer.get_attribute('datetime')
  before=timer.inner_text()
  p.wait_for_function("old=>document.querySelector('.available time').innerText!==old",arg=before)
  p.reload();click('Sales staff')
  assert p.locator('.available time').first.get_attribute('datetime')==start
  click('Endusers');click('+ Add Enduser');create('Enduser','cashier1','9100000002')
  click('Live floor')
  cashier=page('cashier1',390)
  click('+ Customer intake');fields(name='Anita',phone='9200000001',budget='16000',shop='QA Textiles',address='Market Road',area='East',source='Referral',special='Blue silk')
  p.locator('[name=purpose0]').check();p.locator('[name=purpose2]').check()
  p.locator('dialog').evaluate('d=>d.scrollTop=0');snap('intake-mobile')
  click('Add to queue');done()
  p=manager
  wait('Suggested salesman');wait('Customer')
  assert 'Longest free among matches' in p.locator('body').inner_text()
  snap('manager-pick')
  p.get_by_text('Visit details',exact=True).first.click()
  for value in ['QA Textiles','Market Road','East','Referral','Blue silk','New Shop, Marriage']:
   assert value in p.locator('body').inner_text(),value
  dropdown=p.get_by_role('combobox',name='Choose another salesman for Anita')
  dropdown.select_option(label='Associate · Grade C · 4 yrs')
  wait('Selected salesman')
  click('Assign Associate');wait('Mark free');wait('Assigned salesman')
  p.locator('.roster>summary').click()
  serving=p.locator('.team .occupied time').get_attribute('datetime')
  assert serving==p.locator('article .occupied time').get_attribute('datetime')
  assert 'IST' in p.locator('.team .occupied').inner_text()
  snap('manager-check')
  p=cashier
  wait('Mark free');snap('cashier-check')
  click('Mark free');click('Confirm');done()
  click('Give feedback');fill('feedback','Confidential feedback');click('Complete visit');done()
  click('Requirements');wait('Anita');snap('cashier-table');assert 'Confidential feedback' not in p.locator('body').inner_text()
  p=manager
  p.locator('.team .occupied').wait_for(state='detached')
  assert p.locator('.team .available').count()==2
  click('Requirements');p.locator('.serviceRange').first.wait_for()
  assert 'IST' in p.locator('.serviceRange').first.inner_text()
  click('Feedback');wait('Confidential feedback')
  snap('manager-feedback');p.set_viewport_size({'width':390,'height':820});snap('feedback-mobile');p.set_viewport_size({'width':1366,'height':900})
  click('Record sale');fields(sales='16000',profit='4000');click('Save sale');done()
  click('Live floor');click('+ Customer intake');fields(name='Neha',phone='9200000002');click('Add to queue');done()
  click('Accept suggestion');wait('Mark free');click('Give feedback');click('Left without buying')
  fill('reason','Size unavailable');click('Complete visit');done()
  click('Daily report');fields(sales='16000',gp='4000',cash='16000',foot='60',customers='2',bills='1',returns='1',returnReason='Wrong size',good='Helpful staff',bad='Slow billing')
  snap('daily-form');click('Submit daily report')
  p.wait_for_function("document.body.innerText.includes('16,000')")
  p=owner
  p.reload();wait('+ Add branch')
  click('GP & Sales');wait('manager1')
  for value in ['Wrong size','Helpful staff','Slow billing','25.0%','4,000','16,000','Rashi Nagpur','Gurudev','R Studio','Chhindwara','Seoni']:
   assert value in p.locator('body').inner_text(),value
  click('Daily sheet')
  ledger=p.locator('.gpLedger')
  assert '25.00%' in ledger.inner_text()
  assert ledger.locator('tbody td').first.inner_text()!='—'
  assert ledger.locator('tbody td').nth(-2).inner_text()=='16,000'
  with p.expect_download() as sheet:click('Export CSV')
  assert 'Central GP amount' in sheet.value.path().read_text(encoding='utf-8-sig')
  snap('daily-sheet')
  p.pdf(path='.local/sheet-check.pdf',format='A4',landscape=True,print_background=True)
  p.set_viewport_size({'width':390,'height':820})
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
  p.locator('.ledgerScroll').evaluate('e=>e.scrollLeft=e.scrollWidth')
  snap('daily-sheet-mobile')
  p.set_viewport_size({'width':1366,'height':900})
  p.get_by_label('To',exact=True).fill('2000-01-01')
  wait('No showroom reports for these dates.')
  click('All dates');click('Back to GP & Sales')
  click('Back to branches')
  p.get_by_role('button',name='Studio',exact=True).last.click()
  wait('Edit unit photo')
  click('Yesterday');assert 'manager1' not in p.locator('body').inner_text()
  click('All dates');wait('manager1')
  click('Today');wait('manager1')
  p.locator('[data-date-filter=custom]').click()
  assert p.locator('input[type=date]').count()>=2
  presets=p.get_by_label('Select date range')
  for option in presets.locator('option').all():
   presets.select_option(value=option.get_attribute('value'));wait('manager1')
  with p.expect_download() as download:click('Export CSV')
  assert 'manager1' in download.value.path().read_text(encoding='utf8')
  click('Edit unit photo');click('Remove photo');click('Save photo');done()
  click('Edit unit photo');assert not p.get_by_alt_text('Unit preview').count()
  p.keyboard.press('Escape');done()
  p.locator('#profileMenuBtn').click();click('Report history');wait('manager1')
  p.locator('#profileMenuBtn').click();click('Superadmin profile');click('Change mobile')
  fields(current=password,phone='9300000001');click('Verify new mobile');wait('Verification code')
  code=server.stdout.readline().strip().split()[-1]
  fill('code',code);click('Confirm and sign out');wait('Staff sign in')
  login('9300000001',password);wait('+ Add branch')
  p.locator('#profileMenuBtn').click();click('Superadmin profile');click('Change password')
  fields(current=password,password='Fresh1234');click('Save and sign out');wait('Staff sign in')
  login('admin','Fresh1234');wait('+ Add branch')
  p.set_viewport_size({'width':360,'height':820});snap('owner-mobile-check')
  p=manager;p.set_viewport_size({'width':360,'height':820});click('Live floor');snap('manager-mobile-check')
  p=owner
  p.locator('#openMmgBtn').click();p.get_by_text('Remove / Manage',exact=True).click();click('Edit')
  fill('name','Admin edited');click('Save changes');wait('Admin edited')
  click('Reset OTP');click('Send OTP to registered phone');wait('6-digit OTP')
  fill('code',server.stdout.readline().strip().split()[-1]);click('Reset password');wait('Credentials ready')
  fresh=p.locator('dialog code').last.inner_text()
  assert len(fresh)==9
  p.keyboard.press('Escape');done()
  p=manager;p.reload();wait('Staff sign in');login('manager1',fresh);wait('+ Customer intake')
  p=owner;p.locator('#openMmgBtn').click();p.get_by_text('Remove / Manage',exact=True).click();click('Remove');click('Confirm removal')
  wait('Create Admin')
  p=manager;p.reload();wait('Staff sign in')
  assert not errors,errors
  print('PASS owner, photo upload, branch, unit, manager, cashier, staff, intake, manual and suggested assignments, release, outcomes, sale, daily report, mobile OTP')
  browser.close()
finally:
 if server.poll() is None:server.communicate('stop\n',timeout=15)
