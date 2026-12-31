'use strict';
// Local/operator-only setup. Never expose this script through HTTP.
const { openDatabase } = require('./database');
const { normalizeCode, hashPassword } = require('./credentials');
const ROLES = new Set(['staff', 'supervisor', 'branch_manager', 'hq_owner']);
async function passwordFromStdin() {
  let text = '';
  for await (const chunk of process.stdin) {
    text += chunk.toString();
    if (text.length > 256) throw new Error('Password input is too long.');
  }
  return text.replace(/\r?\n$/, '');
}
async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!['branch', 'create-user', 'reset-user'].includes(command)) {
    throw new Error('Usage: node provision.js branch NAME [CITY] | create-user CODE NAME ROLE BRANCH_ID [SECTION] | reset-user CODE (password on stdin)');
  }
  const db = openDatabase();
  try {
    if (command === 'branch') {
      const [name, city = ''] = args;
      if (!name?.trim() || args.length > 2) throw new Error('Provide branch name and optionally city.');
      const result = db.prepare('INSERT INTO branches (name, city) VALUES (?, ?)').run(name.trim(), city.trim());
      console.log('Branch created. ID: ' + result.lastInsertRowid);
      return;
    }
    const code = normalizeCode(args[0]);
    if (!code) throw new Error('Employee code must contain 3–40 letters, numbers, hyphens or underscores.');
    if (process.stdin.isTTY) throw new Error('Supply the password through stdin, not as a command-line argument. See SETUP.md.');
    if (command === 'create-user') {
      const [, name, role, rawBranch, section = 'عام'] = args;
      const branchId = Number(rawBranch);
      if (!name?.trim() || !ROLES.has(role) || !Number.isSafeInteger(branchId) || !db.prepare('SELECT id FROM branches WHERE id = ?').get(branchId)) {
        throw new Error('Provide a valid name, role and existing branch ID.');
      }
      if (db.prepare('SELECT id FROM users WHERE UPPER(employee_code) = ?').get(code)) throw new Error('Employee code already exists. Use reset-user if appropriate.');
      const hash = await hashPassword(await passwordFromStdin());
      db.prepare('INSERT INTO users (full_name, employee_code, pin_code, role, section, branch_id) VALUES (?, ?, ?, ?, ?, ?)')
        .run(name.trim(), code, hash, role, section.trim(), branchId);
      console.log('User created: ' + code);
    } else {
      if (args.length !== 1) throw new Error('Provide the exact employee code.');
      const user = db.prepare('SELECT id FROM users WHERE UPPER(employee_code) = ?').get(code);
      if (!user) throw new Error('Employee not found.');
      const hash = await hashPassword(await passwordFromStdin());
      db.transaction(() => {
        db.prepare('UPDATE users SET pin_code = ? WHERE id = ?').run(hash, user.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      })();
      console.log('Credential reset and sessions revoked for ' + code);
    }
  } finally { db.close(); }
}
main().catch(err => { console.error(err.message); process.exitCode = 1; });
