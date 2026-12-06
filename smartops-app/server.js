const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3000;

// التأكد من وجود مجلد البيانات الدائم (Persistent Storage)
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new Database(path.join(dataDir, 'smartops.db'));
db.pragma('journal_mode = WAL');

// =========================================================
// 1. إنشاء جداول قاعدة البيانات (SmartOps Schema)
// =========================================================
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
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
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
`);

// =========================================================
// 2. تعبئة بيانات أولية (Seed Data) عند التشغيل الأول
// =========================================================
const branchCount = db.prepare('SELECT COUNT(*) AS c FROM branches').get().c;
if (branchCount === 0) {
  db.prepare('INSERT INTO branches (name, city) VALUES (?, ?)').run('الفرع الرئيسي - عمّان', 'عمّان');
  db.prepare('INSERT INTO branches (name, city) VALUES (?, ?)').run('فرع إربد', 'إربد');

  const insertUser = db.prepare(
    'INSERT INTO users (full_name, employee_code, pin_code, role, section, branch_id) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insertUser.run('أحمد الكيلاني', 'EMP101', '1111', 'staff', 'المطبخ الساخن', 1);
  insertUser.run('سارة المنصور', 'SUP201', '2222', 'supervisor', 'الصالة والباريستا', 1);
  insertUser.run('طارق العبدالله', 'MGR301', '3333', 'branch_manager', 'إدارة الفرع', 1);
  insertUser.run('الإدارة العليا (HQ)', 'HQ999', '9999', 'hq_owner', 'جميع الفروع', 1);

  const insertTask = db.prepare(
    'INSERT INTO tasks (branch_id, section, title, priority, due_time, status) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insertTask.run(1, 'المطبخ الساخن', 'فحص درجات حرارة الثلاجات والمجمدات قبل الفتح', 'high', '08:30', 'done');
  insertTask.run(1, 'المطبخ الساخن', 'تجهيز ميزان التحضير (Prep List) للوردية الصباحية', 'high', '09:30', 'pending');
  insertTask.run(1, 'الصالة والباريستا', 'معايرة مطحنة الإسبريسو وفحص ضغط الماكينة', 'normal', '09:00', 'done');
  insertTask.run(1, 'الصالة والباريستا', 'تعقيم الطاولات وترتيب قائمة الانتظار', 'normal', '10:00', 'pending');
  insertTask.run(1, 'النظافة والسلامة', 'فحص طفايات الحريق ومخارج الطوارئ', 'high', '11:00', 'pending');

  const insertSop = db.prepare(
    'INSERT INTO sops (role_target, section, title, steps_json) VALUES (?, ?, ?, ?)'
  );
  insertSop.run(
    'staff',
    'المطبخ الساخن',
    'إجراءات استلام وفتح المطبخ اليومي',
    JSON.stringify([
      'ارتداء الزي الرسمي الكامل وغطاء الرأس والقفازات قبل دخول منطقة التحضير.',
      'تسجيل قراءة حرارة البرادات (يجب أن تكون بين 1°C و 4°C).',
      'التحقق من تواريخ الصلاحية وتطبيق قاعدة FIFO (الوارد أولاً يُصرف أولاً).',
      'إبلاغ مشرف القسم فوراً عن أي نقص في المواد الأساسية أو عطل في المعدات.'
    ])
  );
  insertSop.run(
    'supervisor',
    'الصالة والباريستا',
    'بروتوكول تسليم الشفت ومراقبة الجودة',
    JSON.stringify([
      'مراجعة جميع مهام الشفت المنتهي والتأكد من إغلاقها بنسبة 100%.',
      'حصر أي هدر أو مرتجعات وتسجيل السبب الدقيق في سجل العمليات.',
      'توقيع محضر الاستلام مع مشرف الشفت التالي وتوثيق الملاحظات العالقة.'
    ])
  );
}

// =========================================================
// 3. الوسائط (Middleware) والمصادقة
// =========================================================
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

function hashPin(pin) {
  return crypto.createHash('sha256').update(String(pin)).digest('hex');
}

function authRequired(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'غير مصرح بالدخول' });

  const session = db.prepare('SELECT user_id FROM sessions WHERE token = ?').get(token);
  if (!session) return res.status(401).json({ error: 'انتهت الجلسة، يرجى تسجيل الدخول' });

  const user = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(session.user_id);
  if (!user) return res.status(401).json({ error: 'الحساب غير فعال' });

  req.user = user;
  req.token = token;
  next();
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'ليس لديك صلاحية للوصول إلى هذا القسم' });
    }
    next();
  };
}

// =========================================================
// 4. مسارات المصادقة (Login / Logout / Me)
// =========================================================
app.post('/api/login', (req, res) => {
  const { employee_code, pin_code } = req.body || {};
  if (!employee_code || !pin_code) {
    return res.status(400).json({ error: 'يرجى إدخال الرقم الوظيفي ورمز الدخول (PIN)' });
  }

  const user = db
    .prepare('SELECT * FROM users WHERE UPPER(employee_code) = UPPER(?) AND active = 1')
    .get(employee_code.trim());

  if (!user || (user.pin_code !== String(pin_code).trim() && user.pin_code !== hashPin(pin_code))) {
    return res.status(401).json({ error: 'الرقم الوظيفي أو رمز الدخول غير صحيح' });
  }

  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, user.id);

  const branch = db.prepare('SELECT * FROM branches WHERE id = ?').get(user.branch_id);
  res.json({
    token,
    user: {
      id: user.id,
      full_name: user.full_name,
      employee_code: user.employee_code,
      role: user.role,
      section: user.section,
      branch_id: user.branch_id,
      branch_name: branch ? branch.name : 'الفرع الرئيسي'
    }
  });
});

app.get('/api/me', authRequired, (req, res) => {
  const branch = db.prepare('SELECT * FROM branches WHERE id = ?').get(req.user.branch_id);
  res.json({
    user: {
      id: req.user.id,
      full_name: req.user.full_name,
      employee_code: req.user.employee_code,
      role: req.user.role,
      section: req.user.section,
      branch_id: req.user.branch_id,
      branch_name: branch ? branch.name : 'الفرع الرئيسي'
    }
  });
});

app.post('/api/logout', authRequired, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.token);
  res.json({ ok: true });
});

// =========================================================
// 5. مسارات التشغيل اليومي (المهام، الشفتات، البلاغات، الـ SOPs)
// =========================================================
app.get('/api/dashboard', authRequired, (req, res) => {
  const branchId = req.user.role === 'hq_owner' && req.query.branch_id
    ? Number(req.query.branch_id)
    : req.user.branch_id;

  const branches = db.prepare('SELECT * FROM branches').all();
  const tasks = db.prepare('SELECT * FROM tasks WHERE branch_id = ? ORDER BY id ASC').all(branchId);
  const logs = db
    .prepare(
      `SELECT logs.*, users.full_name AS user_name
       FROM logs LEFT JOIN users ON logs.user_id = users.id
       WHERE logs.branch_id = ? ORDER BY logs.id DESC LIMIT 30`
    )
    .all(branchId);
  const shifts = db
    .prepare(
      `SELECT shifts.*, users.full_name AS user_name
       FROM shifts LEFT JOIN users ON shifts.user_id = users.id
       WHERE shifts.branch_id = ? ORDER BY shifts.id DESC LIMIT 15`
    )
    .all(branchId);
  const sops = db.prepare('SELECT * FROM sops').all().map((s) => ({
    ...s,
    steps: JSON.parse(s.steps_json || '[]')
  }));

  res.json({ branches, tasks, logs, shifts, sops });
});

app.post('/api/tasks/:id/toggle', authRequired, (req, res) => {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(req.params.id));
  if (!task) return res.status(404).json({ error: 'المهمة غير موجودة' });

  const nextStatus = task.status === 'done' ? 'pending' : 'done';
  db.prepare('UPDATE tasks SET status = ?, completed_by = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(nextStatus, req.user.id, task.id);

  res.json({ ok: true, status: nextStatus });
});

app.post('/api/tasks', authRequired, requireRole('supervisor', 'branch_manager', 'hq_owner'), (req, res) => {
  const { section, title, priority, due_time } = req.body || {};
  if (!title) return res.status(400).json({ error: 'عنوان المهمة مطلوب' });

  db.prepare('INSERT INTO tasks (branch_id, section, title, priority, due_time) VALUES (?, ?, ?, ?, ?)')
    .run(req.user.branch_id, section || req.user.section, title.trim(), priority || 'normal', due_time || '');
  res.json({ ok: true });
});

app.post('/api/logs', authRequired, (req, res) => {
  const { log_type, category, description, quantity, estimated_cost } = req.body || {};
  if (!description) return res.status(400).json({ error: 'وصف السجل مطلوب' });

  db.prepare(
    'INSERT INTO logs (branch_id, user_id, log_type, category, description, quantity, estimated_cost) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    req.user.branch_id,
    req.user.id,
    log_type || 'waste',
    category || 'عام',
    description.trim(),
    quantity || '',
    Number(estimated_cost) || 0
  );
  res.json({ ok: true });
});

app.post('/api/shifts/handover', authRequired, (req, res) => {
  const { shift_type, handover_notes, cash_float } = req.body || {};
  db.prepare(
    'INSERT INTO shifts (branch_id, user_id, shift_type, status, handover_notes, cash_float, ended_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)'
  ).run(
    req.user.branch_id,
    req.user.id,
    shift_type || 'صباحي',
    'handed_over',
    handover_notes || '',
    Number(cash_float) || 0
  );
  res.json({ ok: true });
});

// =========================================================
// 6. البحث التلقائي عن شاشات Stitch وتوجيه الواجهة
// =========================================================
app.get('/stitch-screen/:folder', (req, res) => {
  const folder = req.params.folder.replace(/[^a-zA-Z0-9_-]/g, '');
  const candidates = [
    path.join(__dirname, 'public', folder, 'code.html'),
    path.join(__dirname, 'public', 'stitch_smartops_luxury_mobile_login', folder, 'code.html'),
    path.join(__dirname, 'public', 'stitch', folder, 'code.html')
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      return res.sendFile(filePath);
    }
  }
  res.status(404).send(`<div style="color:#fff;font-family:sans-serif;padding:20px">الشاشة غير موجودة: ${folder}</div>`);
});

app.get('*', (req, res) => {
  const indexPath = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(indexPath)) {
    return res.sendFile(indexPath);
  }
  res.send('<h1>SmartOps Backend is Running</h1>');
});

app.listen(PORT, () => {
  console.log(`SmartOps server running on port ${PORT}`);
});
