'use strict';
const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { openDatabase } = require('./database');
const { normalizeCode, validPassword, verifyPassword, hashToken, isCredential } = require('./credentials');

function createApp(db, { production = process.env.NODE_ENV === 'production' } = {}) {
  const app = express();
  // Only set when the hosting topology is known and the app is not directly reachable.
  const proxyHops = process.env.SMARTOPS_TRUST_PROXY_HOPS;
  if (proxyHops && /^[1-9][0-9]?$/.test(proxyHops)) app.set('trust proxy', Number(proxyHops));
  // =========================================================
  // 3. الوسائط (Middleware) والمصادقة
  // =========================================================
  app.disable('x-powered-by');
  app.use(express.json({ limit: '128kb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (req.get('X-SmartOps-Request') !== '1') return res.status(403).json({ error: 'الطلب غير مسموح' });
      if (!req.get('Origin')) return next();
      const expected = process.env.SMARTOPS_PUBLIC_ORIGIN ||
        (production ? 'https://' : req.protocol + '://') + req.get('host');
      if (req.get('Origin') !== expected) {
        return res.status(403).json({ error: 'الطلب غير مسموح من هذا المصدر' });
      }
    }
    next();
  });
  app.use(express.static(path.join(__dirname, 'public')));

  const SESSION_MS = 12 * 60 * 60 * 1000;
  const WINDOW_MS = 15 * 60 * 1000;
  const COOKIE = 'smartops_session';
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: production, path: '/api' };
  function tokenFromRequest(req) {
    const match = (req.headers.cookie || '').match(/(?:^|;\s*)smartops_session=([a-f0-9]{64})(?:;|$)/);
    return match ? match[1] : '';
  }
  function authRequired(req, res, next) {
    const token = tokenFromRequest(req);
    if (!token) return res.status(401).json({ error: 'غير مصرح بالدخول' });
    const tokenHash = hashToken(token);
    const session = db.prepare('SELECT user_id FROM sessions WHERE token = ? AND expires_at > ?')
      .get(tokenHash, Date.now());
    if (!session) return res.status(401).json({ error: 'انتهت الجلسة، يرجى تسجيل الدخول' });
    const user = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(session.user_id);
    if (!user || !isCredential(user.pin_code)) return res.status(401).json({ error: 'الحساب غير فعال' });
    req.user = user;
    req.token = tokenHash;
    next();
  }
  function consumeLimit(bucket, limit) {
    const now = Date.now();
    return db.transaction(() => {
      db.prepare('DELETE FROM login_limits WHERE expires_at <= ?').run(now);
      const row = db.prepare('SELECT hits, expires_at FROM login_limits WHERE bucket = ?').get(bucket);
      if (row && row.hits >= limit) return Math.max(1, Math.ceil((row.expires_at - now) / 1000));
      if (row) db.prepare('UPDATE login_limits SET hits = hits + 1 WHERE bucket = ?').run(bucket);
      else db.prepare('INSERT INTO login_limits (bucket, hits, expires_at) VALUES (?, 1, ?)').run(bucket, now + WINDOW_MS);
      return 0;
    })();
  }
  function publicUser(user) {
    const branch = db.prepare('SELECT * FROM branches WHERE id = ?').get(user.branch_id);
    return { id: user.id, full_name: user.full_name, employee_code: user.employee_code,
      role: user.role, section: user.section, branch_id: user.branch_id,
      branch_name: branch ? branch.name : 'الفرع الرئيسي' };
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
  app.post('/api/login', async (req, res, next) => {
    try {
      const retryIp = consumeLimit('ip:' + hashToken(req.ip), 100);
      if (retryIp) return res.set('Retry-After', String(retryIp)).status(429).json({ error: 'محاولات كثيرة، يرجى المحاولة لاحقاً' });
      const { employee_code, pin_code } = req.body || {};
      const code = normalizeCode(employee_code);
      if (!code || !validPassword(pin_code)) {
        return res.status(400).json({ error: 'أدخل الرقم الوظيفي وكلمة المرور (15 حرفاً على الأقل)' });
      }
      const accountBucket = 'account:' + hashToken(code);
      const retryAccount = consumeLimit(accountBucket, 5);
      if (retryAccount) return res.set('Retry-After', String(retryAccount)).status(429).json({ error: 'محاولات كثيرة، يرجى المحاولة لاحقاً' });
      const user = db.prepare('SELECT * FROM users WHERE UPPER(employee_code) = ? AND active = 1').get(code);
      if (!(await verifyPassword(pin_code, user?.pin_code)) || !user) {
        return res.status(401).json({ error: 'الرقم الوظيفي أو كلمة المرور غير صحيحة' });
      }
      // A reset/deactivation during the asynchronous password check must invalidate this login.
      const latest = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(user.id);
      if (!latest || latest.pin_code !== user.pin_code) return res.status(401).json({ error: 'يرجى إعادة تسجيل الدخول' });
      const token = crypto.randomBytes(32).toString('hex');
      const previousToken = tokenFromRequest(req);
      db.transaction(() => {
        db.prepare('DELETE FROM login_limits WHERE bucket = ?').run(accountBucket);
        db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
        if (previousToken) db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(previousToken));
        db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
          .run(hashToken(token), user.id, Date.now() + SESSION_MS);
      })();
      res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS });
      res.json({ user: publicUser(latest) });
    } catch (error) { next(error); }
  });
  app.get('/api/me', authRequired, (req, res) => res.json({ user: publicUser(req.user) }));
  app.post('/api/logout', (req, res) => {
    const token = tokenFromRequest(req);
    if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(token));
    res.clearCookie(COOKIE, cookieOptions);
    res.json({ ok: true });
  });

  // =========================================================
  // 5. مسارات التشغيل اليومي (المهام، الشفتات، البلاغات، الـ SOPs)
  // =========================================================
  // Department names are shared by provisioned accounts and assigned tasks.
  // For this checkpoint staff/supervisors operate on their assigned department;
  // branch managers operate on their branch and HQ on this installation.
  const departmentKey = value => String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  const sectionScoped = user => ['staff', 'supervisor'].includes(user.role);
  function canAccessTask(user, task) {
    if (user.role === 'hq_owner') return true;
    if (task.branch_id !== user.branch_id) return false;
    if (user.role === 'branch_manager') return true;
    return sectionScoped(user) && departmentKey(task.section) === departmentKey(user.section);
  }
  function tasksForBranch(user, branchId) {
    return db.prepare('SELECT * FROM tasks WHERE branch_id = ? ORDER BY id ASC')
      .all(branchId).filter(task => canAccessTask(user, task));
  }

  app.get('/api/my-tasks', authRequired, requireRole('staff', 'supervisor', 'branch_manager', 'hq_owner'), (req, res) => {
    const tasks = tasksForBranch(req.user, req.user.branch_id);
    res.json({
      user: publicUser(req.user),
      tasks,
      totals: { all: tasks.length, done: tasks.filter(task => task.status === 'done').length }
    });
  });

  app.get('/api/overview', authRequired, requireRole('hq_owner', 'branch_manager'), (req, res) => {
    // Every number comes from persisted records. The owner sees branches in
    // this installation only; a branch manager sees their assigned branch.
    const all = req.user.role === 'hq_owner';
    const branches = db.prepare(`
      SELECT b.id, b.name, b.city, b.status,
        (SELECT COUNT(*) FROM tasks t WHERE t.branch_id = b.id) AS task_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.branch_id = b.id AND t.status = 'done') AS completed_count,
        (SELECT COUNT(*) FROM logs l WHERE l.branch_id = b.id AND l.status = 'open') AS open_log_count,
        (SELECT COUNT(*) FROM users u WHERE u.branch_id = b.id AND u.active = 1) AS active_user_count
      FROM branches b
      WHERE (? = 1 OR b.id = ?)
      ORDER BY b.id
    `).all(all ? 1 : 0, req.user.branch_id);
    const totals = branches.reduce((sum, branch) => ({
      branches: sum.branches + 1,
      tasks: sum.tasks + branch.task_count,
      completed: sum.completed + branch.completed_count,
      open_logs: sum.open_logs + branch.open_log_count,
      active_users: sum.active_users + branch.active_user_count
    }), { branches: 0, tasks: 0, completed: 0, open_logs: 0, active_users: 0 });
    res.json({ branches, totals });
  });

  app.get('/api/dashboard', authRequired, (req, res) => {
    const branchId = req.user.role === 'hq_owner' && req.query.branch_id
      ? Number(req.query.branch_id)
      : req.user.branch_id;

    if (!Number.isSafeInteger(branchId) || branchId < 1) return res.status(400).json({ error: 'الفرع غير صالح' });
    if (!db.prepare('SELECT id FROM branches WHERE id = ?').get(branchId)) {
      return res.status(404).json({ error: 'الفرع غير موجود' });
    }
    const branches = req.user.role === 'hq_owner' ? db.prepare('SELECT * FROM branches').all() : db.prepare('SELECT * FROM branches WHERE id = ?').all(branchId);
    const tasks = tasksForBranch(req.user, branchId);
    const limited = sectionScoped(req.user);
    const logs = db
      .prepare(
        `SELECT logs.*, users.full_name AS user_name
         FROM logs LEFT JOIN users ON logs.user_id = users.id
         WHERE logs.branch_id = ? AND (? = 0 OR logs.user_id = ?) ORDER BY logs.id DESC LIMIT 30`
      )
      .all(branchId, limited ? 1 : 0, req.user.id);
    const shifts = db
      .prepare(
        `SELECT shifts.*, users.full_name AS user_name
         FROM shifts LEFT JOIN users ON shifts.user_id = users.id
         WHERE shifts.branch_id = ? AND (? = 0 OR shifts.user_id = ?) ORDER BY shifts.id DESC LIMIT 15`
      )
      .all(branchId, limited ? 1 : 0, req.user.id);
    const sops = db.prepare('SELECT * FROM sops').all().map((s) => ({
      ...s,
      steps: JSON.parse(s.steps_json || '[]')
    }));

    res.json({ branches, tasks, logs, shifts, sops });
  });

  app.post('/api/tasks/:id/toggle', authRequired, (req, res) => {
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(req.params.id));
    if (!task || !canAccessTask(req.user, task)) return res.status(404).json({ error: 'المهمة غير موجودة' });

    const nextStatus = task.status === 'done' ? 'pending' : 'done';
    db.prepare(`UPDATE tasks SET status = ?, completed_by = ?,
      completed_at = CASE WHEN ? = 'done' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = ?`)
      .run(nextStatus, nextStatus === 'done' ? req.user.id : null, nextStatus, task.id);

    res.json({ ok: true, status: nextStatus });
  });

  app.patch('/api/tasks/:id/status', authRequired, (req, res) => {
    const id = Number(req.params.id);
    const status = req.body?.status;
    if (!Number.isSafeInteger(id) || id < 1 || !['done', 'pending'].includes(status)) {
      return res.status(400).json({ error: 'حالة المهمة غير صالحة' });
    }
    const result = db.transaction(() => {
      const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
      if (!task || !canAccessTask(req.user, task)) return null;
      // An explicit status, rather than a toggle, makes repeated requests safe.
      if (task.status !== status) {
        db.prepare(`UPDATE tasks SET status = ?, completed_by = ?,
          completed_at = CASE WHEN ? = 'done' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = ?`)
          .run(status, status === 'done' ? req.user.id : null, status, id);
      }
      return { ok: true, status };
    })();
    if (!result) return res.status(404).json({ error: 'المهمة غير موجودة' });
    res.json(result);
  });

  app.post('/api/tasks', authRequired, requireRole('supervisor', 'branch_manager', 'hq_owner'), (req, res) => {
    const { branch_id, section, title, priority = 'normal', due_time = '' } = req.body || {};
    const branchId = branch_id === undefined ? req.user.branch_id : Number(branch_id);
    if (!Number.isSafeInteger(branchId) || branchId < 1) return res.status(400).json({ error: 'الفرع غير صالح' });
    if (req.user.role !== 'hq_owner' && branchId !== req.user.branch_id) {
      return res.status(403).json({ error: 'لا يمكنك إضافة مهمة لهذا الفرع' });
    }
    if (!db.prepare("SELECT id FROM branches WHERE id = ? AND status = 'active'").get(branchId)) {
      return res.status(404).json({ error: 'الفرع غير موجود أو غير نشط' });
    }
    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    const cleanSection = typeof section === 'string' && section.trim() ? section.trim() : String(req.user.section || 'عام');
    if (!cleanTitle || cleanTitle.length > 200 || cleanSection.length > 80 ||
        !['normal', 'high'].includes(priority) ||
        typeof due_time !== 'string' || (due_time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(due_time))) {
      return res.status(400).json({ error: 'تحقق من عنوان المهمة والقسم والأولوية والوقت' });
    }
    if (req.user.role === 'supervisor' && departmentKey(cleanSection) !== departmentKey(req.user.section)) {
      return res.status(403).json({ error: 'يمكن للمشرف إضافة مهام لقسمه فقط' });
    }
    const result = db.prepare('INSERT INTO tasks (branch_id, section, title, priority, due_time) VALUES (?, ?, ?, ?, ?)')
      .run(branchId, cleanSection, cleanTitle, priority, due_time);
    res.status(201).json({ ok: true, id: Number(result.lastInsertRowid) });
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

  app.use('/api', (req, res) => res.status(404).json({ error: 'المسار غير موجود' }));

  app.get('*', (req, res) => {
    const indexPath = path.join(__dirname, 'public', 'index.html');
    if (fs.existsSync(indexPath)) {
      return res.sendFile(indexPath);
    }
    res.send('<h1>SmartOps Backend is Running</h1>');
  });

  app.use((err, req, res, next) => {
    console.error('SmartOps request failed:', err.name);
    if (res.headersSent) return next(err);
    res.status(err.status === 400 ? 400 : err.status === 413 ? 413 : 500)
      .json({ error: err.status === 400 ? 'بيانات غير صالحة' : 'حدث خطأ، يرجى المحاولة لاحقاً' });
  });
  return app;
}

if (require.main === module) {
  const db = openDatabase();
  const app = createApp(db);
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log('SmartOps server running on port ' + port));
}
module.exports = { createApp };
