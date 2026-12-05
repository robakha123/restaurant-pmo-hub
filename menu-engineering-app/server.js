const express = require('express');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '5mb' }));
app.use(express.static(__dirname));

// إعداد قاعدة البيانات في المجلد الدائم
const dbPath = process.env.DB_PATH || path.join(__dirname, 'data', 'menupro.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);

// إنشاء جداول المستخدمين، الجلسات، وبيانات كل مطعم
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    restaurant_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    plan TEXT NOT NULL DEFAULT 'free',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_data (
    user_id INTEGER PRIMARY KEY,
    state_json TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(key, 'hex'), Buffer.from(hash, 'hex'));
}

function getAuthUser(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.restaurant_name, u.email, u.plan
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token);
  return row || null;
}

// 1. إنشاء حساب جديد
app.post('/api/register', (req, res) => {
  const { restaurant_name, email, password } = req.body || {};
  if (!restaurant_name || !email || !password || password.length < 6) {
    return res.status(400).json({ error: 'يرجى إدخال اسم المطعم، الإيميل، وكلمة سر (6 أحرف على الأقل).' });
  }
  const cleanEmail = String(email).trim().toLowerCase();
  try {
    const info = db.prepare(
      'INSERT INTO users (restaurant_name, email, password_hash, plan) VALUES (?, ?, ?, ?)'
    ).run(String(restaurant_name).trim(), cleanEmail, hashPassword(password), 'free');

    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, info.lastInsertRowid);

    res.status(201).json({
      token,
      user: { id: info.lastInsertRowid, restaurant_name: String(restaurant_name).trim(), email: cleanEmail, plan: 'free' }
    });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'هذا الإيميل مسجل مسبقاً، جرّب تسجيل الدخول.' });
    }
    res.status(500).json({ error: 'حدث خطأ أثناء إنشاء الحساب.' });
  }
});

// 2. تسجيل الدخول
app.post('/api/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'يرجى إدخال الإيميل وكلمة السر.' });
  }
  const cleanEmail = String(email).trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'الإيميل أو كلمة السر غير صحيحة.' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, user.id);

  res.json({
    token,
    user: { id: user.id, restaurant_name: user.restaurant_name, email: user.email, plan: user.plan }
  });
});

// 3. تسجيل الخروج
app.post('/api/logout', (req, res) => {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.json({ ok: true });
});

// 4. جلب بيانات الحساب والمنيو المحفوظة
app.get('/api/me', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'غير مسجل الدخول' });

  const dataRow = db.prepare('SELECT state_json FROM user_data WHERE user_id = ?').get(user.id);
  res.json({
    user,
    state: dataRow ? JSON.parse(dataRow.state_json) : null
  });
});

// 5. حفظ بيانات المنيو على السيرفر
app.post('/api/data', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'غير مسجل الدخول' });

  const stateJson = JSON.stringify(req.body.state || {});
  db.prepare(`
    INSERT INTO user_data (user_id, state_json, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id) DO UPDATE SET
      state_json = excluded.state_json,
      updated_at = CURRENT_TIMESTAMP
  `).run(user.id, stateJson);

  res.json({ ok: true });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log('Menu Pro server running on port ' + PORT);
});
