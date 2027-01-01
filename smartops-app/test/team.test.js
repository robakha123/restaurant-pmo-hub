'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../database');
const { createApp } = require('../server');
const { hashPassword, verifyPassword } = require('../credentials');

const PASS = 'Team tests only passphrase 52!';
const NEW = 'Different test passphrase 91!';
let folder, db, server, url, owner, manager, staff, externalStaff, externalId, ownId, externalSession;

async function call(method, route, cookie = '', body, headers={}) {
  return fetch(url + route,{method,headers:{'Content-Type':'application/json','X-SmartOps-Request':'1',...(cookie?{Cookie:cookie}:{}),...headers},
    ...(body === undefined ? {} : {body:JSON.stringify(body)})});
}
async function login(code,password=PASS) {
  const response=await call('POST','/api/login','',{employee_code:code,pin_code:password});
  assert.equal(response.status,200);
  return response.headers.get('set-cookie').split(';')[0];
}
const data = (overrides={}) => ({employee_code:'TEST-NEW',full_name:'Test employee',role:'staff',section:'Kitchen',branch_id:1,password:PASS,...overrides});
before(async()=>{
  folder=fs.mkdtempSync(path.join(os.tmpdir(),'smartops-team-'));
  db=openDatabase(folder);
  db.prepare("INSERT INTO branches(name,city,status) VALUES ('Test Branch 1','Irbid','active'),('Test Branch 2','Amman','active'),('Inactive','Irbid','inactive')").run();
  const add=db.prepare('INSERT INTO users(full_name,employee_code,pin_code,role,branch_id,section) VALUES(?,?,?,?,?,?)');
  add.run('Owner','TEAM-HQ',await hashPassword(PASS),'hq_owner',1,'Management');
  add.run('Manager','TEAM-MGR',await hashPassword(PASS),'branch_manager',1,'Management');
  add.run('Employee','TEAM-STAFF',await hashPassword(PASS),'staff',1,'Kitchen');
  add.run('Other branch','TEAM-OTHER',await hashPassword(PASS),'staff',2,'Service');
  await new Promise(resolve=>{server=createApp(db,{production:false}).listen(0,'127.0.0.1',resolve);});
  url='http://127.0.0.1:'+server.address().port;
  owner=await login('TEAM-HQ');manager=await login('TEAM-MGR');staff=await login('TEAM-STAFF');externalStaff=await login('TEAM-OTHER');
});
after(async()=>{
  if(server)await new Promise(resolve=>server.close(resolve));
  if(db)db.close();
  if(folder)fs.rmSync(folder,{recursive:true,force:true});
});

test('administrative directory is scoped to manageable roles and branches and excludes credentials',async()=>{
  assert.equal((await call('GET','/api/team')).status,401);
  assert.equal((await call('GET','/api/team',staff)).status,403);
  const hq=await (await call('GET','/api/team',owner)).json();
  assert.deepEqual(hq.branches.map(b=>b.id).sort(),[1,2]);
  assert.deepEqual(hq.roles,['staff','supervisor','branch_manager']);
  assert.deepEqual(hq.users.map(u=>u.employee_code).sort(),['TEAM-MGR','TEAM-OTHER','TEAM-STAFF']);
  for(const u of hq.users){ assert.equal(u.pin_code,undefined);assert.equal(u.password,undefined);assert.equal(u.needs_reset,false); }
  const scoped=await (await call('GET','/api/team',manager)).json();
  assert.deepEqual(scoped.roles,['staff','supervisor']);
  assert.deepEqual(scoped.branches.map(b=>b.id),[1]);
  assert.deepEqual(scoped.users.map(u=>u.employee_code),['TEAM-STAFF']);
});
test('account creation refuses weak, duplicate, out-of-scope or privileged submissions',async()=>{
  assert.equal((await call('POST','/api/team',staff,data())).status,403);
  assert.equal((await call('POST','/api/team',manager,data({role:'hq_owner'}))).status,403);
  assert.equal((await call('POST','/api/team',manager,data({role:'branch_manager'}))).status,403);
  assert.equal((await call('POST','/api/team',owner,data({role:'hq_owner'}))).status,403);
  assert.equal((await call('POST','/api/team',manager,data({branch_id:2}))).status,403);
  assert.equal((await call('POST','/api/team',owner,data({branch_id:3}))).status,404);
  assert.equal((await call('POST','/api/team',owner,data({password:'123'}))).status,400);
  assert.equal((await call('POST','/api/team',owner,data({employee_code:'invalid code'}))).status,400);
  assert.equal((await call('POST','/api/team',owner,data({employee_code:'team-staff'}))).status,409);
  assert.equal((await call('POST','/api/team',owner,data(),{Origin:'https://untrusted.invalid'})).status,403);
});
test('authorized managers create scoped accounts; new employees can log in and see assigned tasks',async()=>{
  let response=await call('POST','/api/team',owner,data({employee_code:'test-remote',branch_id:2,section:'Service'}));
  assert.equal(response.status,201);
  let result=await response.json(); externalId=result.user.id;
  assert.equal(result.user.employee_code,'TEST-REMOTE');assert.equal(result.user.branch_id,2);
  assert.equal(result.user.pin_code,undefined);assert.equal(result.user.password,undefined);
  const stored=db.prepare('SELECT pin_code FROM users WHERE id=?').get(externalId).pin_code;
  assert.notEqual(stored,PASS);assert.equal(await verifyPassword(PASS,stored),true);
  externalSession=await login('TEST-REMOTE');
  assert.equal((await call('POST','/api/tasks',owner,{branch_id:2,title:'Service checklist',section:'Service'})).status,201);
  assert.equal((await call('GET','/api/my-tasks',externalSession)).status,200);
  const taskData=await (await call('GET','/api/my-tasks',externalSession)).json();
  assert.deepEqual(taskData.tasks.map(t=>t.title),['Service checklist']);
  response=await call('POST','/api/team',manager,data({employee_code:'team-local',role:'supervisor'}));
  assert.equal(response.status,201);result=await response.json(); ownId=result.user.id;
  assert.equal(result.user.role,'supervisor');
  assert.equal((await call('POST','/api/team',manager,data({employee_code:'TEAM-LOCAL'}))).status,409);
  assert.equal((await call('GET','/api/me',await login('TEAM-LOCAL'))).status,200);
});
test('deactivation terminates sessions; password reset and activation preserve role scope',async()=>{
  assert.equal((await call('PATCH','/api/team/'+externalId+'/status',manager,{active:false})).status,404);
  assert.equal((await call('POST','/api/team/'+externalId+'/reset-password',manager,{password:NEW})).status,404);
  assert.equal((await call('PATCH','/api/team/1/status',owner,{active:false})).status,404);
  assert.equal((await call('POST','/api/team/1/reset-password',manager,{password:NEW})).status,404);
  assert.equal((await call('PATCH','/api/team/'+ownId+'/status',staff,{active:false})).status,403);
  let response=await call('PATCH','/api/team/'+externalId+'/status',owner,{active:false});
  assert.equal(response.status,200);assert.equal((await response.json()).user.active,false);
  assert.equal((await call('GET','/api/me',externalSession)).status,401);
  assert.equal((await call('POST','/api/login','',{employee_code:'TEST-REMOTE',pin_code:PASS})).status,401);
  assert.equal((await call('POST','/api/team/'+externalId+'/reset-password',owner,{password:NEW})).status,200);
  response=await call('PATCH','/api/team/'+externalId+'/status',owner,{active:true});
  assert.equal(response.status,200);assert.equal((await response.json()).user.active,true);
  assert.equal((await call('POST','/api/login','',{employee_code:'TEST-REMOTE',pin_code:PASS})).status,401);
  const newSession=await login('TEST-REMOTE',NEW);
  assert.equal((await call('GET','/api/me',newSession)).status,200);
  assert.equal((await call('POST','/api/team/'+externalId+'/reset-password',owner,{password:PASS})).status,200);
  assert.equal((await call('GET','/api/me',newSession)).status,401);
  assert.equal((await call('GET','/api/me',externalStaff)).status,200);
});
