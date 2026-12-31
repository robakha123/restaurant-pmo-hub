'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../database');
const { createApp } = require('../server');
const { hashPassword } = require('../credentials');

let folder, db, appServer, url, owner, manager, staff;
const PASS = 'Operation test passphrase 29!';
async function call(method, route, cookie = '', body) {
  return fetch(url + route, {
    method, headers: {
      'Content-Type': 'application/json', 'X-SmartOps-Request': '1',
      ...(cookie ? { Cookie: cookie } : {})
    }, ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
}
async function login(code) {
  const res = await call('POST','/api/login','',{employee_code:code,pin_code:PASS});
  assert.equal(res.status,200);
  return res.headers.get('set-cookie').split(';')[0];
}
before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(),'smartops-ops-'));
  db = openDatabase(folder);
  db.prepare("INSERT INTO branches(name,city) VALUES ('Test 1','Irbid'),('Test 2','Amman')").run();
  const user = db.prepare('INSERT INTO users(full_name,employee_code,pin_code,role,branch_id) VALUES (?,?,?,?,?)');
  user.run('Test Owner','OPS-OWNER',await hashPassword(PASS),'hq_owner',1);
  user.run('Test Manager','OPS-MGR',await hashPassword(PASS),'branch_manager',1);
  user.run('Test Staff','OPS-STAFF',await hashPassword(PASS),'staff',2);
  db.prepare("INSERT INTO logs(branch_id,user_id,log_type,description) VALUES (1,1,'incident','Test log')").run();
  await new Promise(resolve => {appServer = createApp(db,{production:false}).listen(0,'127.0.0.1',resolve);});
  url = 'http://127.0.0.1:' + appServer.address().port;
  owner = await login('OPS-OWNER');
  manager = await login('OPS-MGR');
  staff = await login('OPS-STAFF');
});
after(async () => {
  if (appServer) await new Promise(resolve => appServer.close(resolve));
  if (db) db.close();
  if (folder) fs.rmSync(folder,{recursive:true,force:true});
});

test('overview uses real empty counts and scoped branch summaries', async () => {
  assert.equal((await call('GET','/api/overview')).status,401);
  assert.equal((await call('GET','/api/overview',staff)).status,403);
  const data = await (await call('GET','/api/overview',owner)).json();
  assert.deepEqual(data.totals,{branches:2,tasks:0,completed:0,open_logs:1,active_users:3});
  assert.deepEqual(data.branches.map(b=>[b.id,b.task_count,b.completed_count]),[[1,0,0],[2,0,0]]);
  const scoped = await (await call('GET','/api/overview',manager)).json();
  assert.deepEqual(scoped.branches.map(b=>b.id),[1]);
  assert.equal(scoped.totals.active_users,2);
});
test('owner creates a task in chosen branch, invalid and unauthorized creation rejected', async () => {
  const input = {branch_id:2,title:'Check cooler',section:'Kitchen',priority:'high',due_time:'08:30'};
  assert.equal((await call('POST','/api/tasks',staff,input)).status,403);
  assert.equal((await call('POST','/api/tasks',manager,input)).status,403);
  assert.equal((await call('POST','/api/tasks',owner,{...input,title:'   '})).status,400);
  assert.equal((await call('POST','/api/tasks',owner,{...input,due_time:'99:99'})).status,400);
  assert.equal((await call('POST','/api/tasks',owner,{...input,branch_id:1000})).status,404);
  const response = await call('POST','/api/tasks',owner,input);
  assert.equal(response.status,201);
  const {id} = await response.json();
  assert.equal(db.prepare('SELECT branch_id FROM tasks WHERE id = ?').get(id).branch_id,2);
  assert.equal((await call('GET','/api/dashboard?branch_id=1000',owner)).status,404);
  const selected = await (await call('GET','/api/dashboard?branch_id=2',owner)).json();
  assert.deepEqual(selected.tasks.map(t=>t.title),['Check cooler']);
  const own = await (await call('GET','/api/dashboard?branch_id=2',manager)).json();
  assert.deepEqual(own.tasks,[]);
});
test('explicit task completion is scoped and idempotent, updates actual overview', async () => {
  const id = db.prepare("SELECT id FROM tasks WHERE title='Check cooler'").get().id;
  assert.equal((await call('PATCH','/api/tasks/'+id+'/status',manager,{status:'done'})).status,404);
  assert.equal((await call('PATCH','/api/tasks/'+id+'/status',owner,{status:'invalid'})).status,400);
  assert.equal((await call('PATCH','/api/tasks/'+id+'/status',staff,{status:'done'})).status,200);
  const completed = db.prepare('SELECT status,completed_by,completed_at FROM tasks WHERE id=?').get(id);
  assert.equal(completed.status,'done');
  assert.equal((await call('PATCH','/api/tasks/'+id+'/status',owner,{status:'done'})).status,200);
  assert.deepEqual(db.prepare('SELECT status,completed_by,completed_at FROM tasks WHERE id=?').get(id),completed);
  const overview = await (await call('GET','/api/overview',owner)).json();
  assert.equal(overview.totals.tasks,1);
  assert.equal(overview.totals.completed,1);
  const scoped = await (await call('GET','/api/overview',manager)).json();
  assert.equal(scoped.totals.tasks,0);
  assert.equal((await call('PATCH','/api/tasks/'+id+'/status',owner,{status:'pending'})).status,200);
  assert.deepEqual(db.prepare('SELECT status,completed_by,completed_at FROM tasks WHERE id=?').get(id),{status:'pending',completed_by:null,completed_at:null});
});
