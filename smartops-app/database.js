const path = require('node:path');
const fs = require('node:fs');
const Database = require('better-sqlite3');
const { isCredential } = require('./credentials');

function openDatabase(dataDir = process.env.SMARTOPS_DATA_DIR || path.join(__dirname, 'data')) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new Database(path.join(dataDir, 'smartops.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.exec(`
  CREATE TABLE IF NOT EXISTS branches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    city TEXT DEFAULT '',
    status TEXT DEFAULT 'active'
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    employee_code TEXT UNIQUE NOT NULL,
    pin_code TEXT NOT NULL,
    role TEXT NOT NULL,
    section TEXT DEFAULT 'عام',
    branch_id INTEGER DEFAULT 1,
    active INTEGER DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    expires_at INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS shifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    branch_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    shift_type TEXT NOT NULL,
    status TEXT DEFAULT 'open',
    handover_notes TEXT DEFAULT '',
    cash_float REAL DEFAULT 0,
    started_at TEXT DEFAULT CURRENT_TIMESTAMP,
    ended_at TEXT
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    branch_id INTEGER NOT NULL,
    section TEXT NOT NULL,
    title TEXT NOT NULL,
    priority TEXT DEFAULT 'normal',
    due_time TEXT DEFAULT '',
    status TEXT DEFAULT 'pending',
    completed_by INTEGER,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    branch_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    log_type TEXT NOT NULL,
    category TEXT DEFAULT '',
    description TEXT NOT NULL,
    quantity TEXT DEFAULT '',
    estimated_cost REAL DEFAULT 0,
    status TEXT DEFAULT 'open',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role_target TEXT NOT NULL,
    section TEXT NOT NULL,
    title TEXT NOT NULL,
    steps_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_limits (
    bucket TEXT PRIMARY KEY,
    hits INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
`);
  // Legacy PINs (including unsalted SHA-256) are not safe credentials.
  // Preserve user IDs and operational records; require an explicit reset.
  db.transaction(() => {
    const sessionColumns = db.pragma('table_info(sessions)');
    if (!sessionColumns.some(c => c.name === 'expires_at')) {
      db.exec('ALTER TABLE sessions ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0');
    }
    const reset = db.prepare("UPDATE users SET pin_code = 'RESET_REQUIRED' WHERE id = ?");
    const revoke = db.prepare('DELETE FROM sessions WHERE user_id = ?');
    for (const user of db.prepare('SELECT id, pin_code FROM users').all()) {
      if (!isCredential(user.pin_code)) {
        reset.run(user.id);
        revoke.run(user.id);
      }
    }
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  })();
  return db;
}

module.exports = { openDatabase };
