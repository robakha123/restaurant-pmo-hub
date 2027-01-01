'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { createApp } = require('../server');
const { openDatabase } = require('../database');
const { hashPassword, hashToken, verifyPassword } = require('../credentials');

const PASSWORD = 'Test-only passphrase 49!';
let folder, db, server, url, staffCookie, otherStaffCookie;
async function request(method, route, body, cookie = '', headers = {}) {
  return fetch(url + route, { method, headers: {
    ...(body !== undefined ? { 'Content-Type': 'application/json', 'X-SmartOps-Request': '1' } : {}),
    ...(cookie ? { Cookie: cookie } : {}), ...headers
  }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
}
async function signIn(code, password = PASSWORD, headers = {}) {
  return request('POST', '/api/login', { employee_code: code, pin_code: password }, '', headers);
}
const sessionCookie = res => res.headers.get('set-cookie').split(';')[0];

before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'smartops-auth-'));
  db = openDatabase(folder);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM users').get().c, 0, 'Fresh install has no seeded accounts');
  db.prepare('INSERT INTO branches (name) VALUES (?)').run('Test Branch 1');
  db.prepare('INSERT INTO branches (name) VALUES (?)').run('Test Branch 2');
  const insert = db.prepare("INSERT INTO users (full_name, employee_code, pin_code, role, branch_id, section) VALUES (?, ?, ?, ?, ?, 'Test')");
  insert.run('Test User A', 'TEST-A', await hashPassword(PASSWORD), 'staff', 1);
  insert.run('Test User B', 'TEST-B', await hashPassword(PASSWORD), 'staff', 2);
  insert.run('Test Owner', 'TEST-HQ', await hashPassword(PASSWORD), 'hq_owner', 1);
  db.prepare('INSERT INTO tasks (branch_id, section, title) VALUES (?, ?, ?)').run(1, 'Test', 'Task A');
  db.prepare('INSERT INTO tasks (branch_id, section, title) VALUES (?, ?, ?)').run(2, 'Test', 'Task B');
  await new Promise(resolve => { server = createApp(db, { production: false }).listen(0, '127.0.0.1', resolve); });
  url = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (db) db.close();
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
});

test('passwords are salted, not stored as raw text, and verify correctly', async () => {
  const first = await hashPassword(PASSWORD);
  const second = await hashPassword(PASSWORD);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(PASSWORD, first), true);
  assert.equal(await verifyPassword('incorrect password', first), false);
  assert.equal(await verifyPassword(PASSWORD, 'RESET_REQUIRED'), false);
});
test('unauthenticated requests and an old demo code cannot access the app', async () => {
  assert.equal((await request('GET','/api/me')).status, 401);
  assert.equal((await signIn('HQ999','9999')).status, 400);
  assert.equal((await signIn('HQ999')).status, 401);
});
test('login returns HttpOnly cookie and stores only the token hash', async () => {
  const res = await signIn('test-a');
  assert.equal(res.status, 200);
  const set = res.headers.get('set-cookie');
  assert.match(set, /HttpOnly/i); assert.match(set, /SameSite=Strict/i);
  const body = await res.json();
  assert.equal(body.user.role, 'staff');
  assert.equal(body.token, undefined);
  assert.equal(body.user.pin_code, undefined);
  staffCookie = sessionCookie(res);
  const raw = staffCookie.split('=')[1];
  assert.equal(db.prepare('SELECT token FROM sessions WHERE token = ?').get(raw), undefined);
  assert.ok(db.prepare('SELECT token FROM sessions WHERE token = ?').get(hashToken(raw)));
  const me = await request('GET','/api/me', undefined, staffCookie);
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.employee_code, 'TEST-A');
});
test('cross-origin mutation is blocked; own-branch tasks are accessible', async () => {
  const other = await signIn('TEST-B');
  assert.equal(other.status, 200);
  otherStaffCookie = sessionCookie(other);
  const dashboard = await request('GET','/api/dashboard', undefined, staffCookie);
  const data = await dashboard.json();
  assert.deepEqual(data.branches.map(x=>x.id), [1]);
  assert.deepEqual(data.tasks.map(x=>x.title), ['Task A']);
  assert.equal((await request('POST','/api/tasks/1/toggle', {}, staffCookie, { Origin: 'https://untrusted.invalid' })).status, 403);
  assert.equal((await request('POST','/api/tasks/1/toggle', {}, staffCookie, { 'X-SmartOps-Request': '0' })).status, 403);
  assert.equal((await request('POST','/api/tasks/2/toggle', {}, staffCookie)).status, 404);
  assert.equal((await request('POST','/api/tasks/1/toggle', {}, staffCookie)).status, 200);
  assert.equal((await request('POST','/api/tasks/2/toggle', {}, otherStaffCookie)).status, 200);
  assert.equal((await request('POST','/api/tasks/1/toggle', {}, staffCookie)).status, 200);
  const reopened = db.prepare('SELECT * FROM tasks WHERE id=1').get();
  assert.equal(reopened.completed_by, null);
  assert.equal(reopened.completed_at, null);
});
test('expired and logged-out sessions cannot be reused', async () => {
  const entry = await signIn('TEST-A');
  const cookie = sessionCookie(entry);
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(Date.now()-1, hashToken(cookie.split('=')[1]));
  assert.equal((await request('GET','/api/me', undefined, cookie)).status, 401);
  const logged = await request('POST','/api/logout', {}, staffCookie);
  assert.equal(logged.status, 200);
  assert.equal((await request('GET','/api/me', undefined, staffCookie)).status, 401);
});
test('login throttles repeated attempts by account and reports retry time', async () => {
  for (let i=0; i<5; i++) assert.equal((await signIn('TEST-HQ', 'incorrect password')).status, 401);
  const blocked = await signIn('TEST-HQ');
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
});
test('legacy database migration revokes unsafe logins without deleting users or tasks', async () => {
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartops-legacy-'));
  try {
    const old = new Database(path.join(legacyDir,'smartops.db'));
    old.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, pin_code TEXT NOT NULL); CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP); INSERT INTO users VALUES(1,'1111'); INSERT INTO sessions (token,user_id) VALUES('old-token',1);");
    old.close();
    const migrated = openDatabase(legacyDir);
    assert.deepEqual(migrated.prepare('SELECT id,pin_code FROM users').get(), { id: 1, pin_code:'RESET_REQUIRED' });
    assert.equal(migrated.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 0);
    migrated.close();
  } finally { fs.rmSync(legacyDir,{recursive:true,force:true}); }
});
