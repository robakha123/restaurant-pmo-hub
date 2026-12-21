const express = require('express');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '5mb', verify: (req, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));
app.use(express.static(__dirname));
const verifiedPayments = new Set(); // قائمة الحوالات المؤكدة في الذاكرة (ممكن ربطها بملف JSON أو قاعدة بيانات)

// 1. استقبال إشعار الحوالة من موبايلك / n8n
app.post('/api/payments/incoming', express.json(), (req, res) => {
  const { reference, text, secret } = req.body || {};
  // This integration is disabled unless a real secret is configured in the deployment environment.
  const expectedSecret = process.env.PAYMENTS_INCOMING_SECRET || '';
  if (!expectedSecret) {
    return res.status(503).json({ ok: false, error: 'incoming_payments_not_configured' });
  }
  const supplied = Buffer.from(String(secret || ''));
  const expected = Buffer.from(expectedSecret);
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  const refToSave = String(reference || text || '').trim().toLowerCase();
  if (refToSave) {
    verifiedPayments.add(refToSave);
  }
  res.json({ ok: true, saved: refToSave });
});

// 2. التحقق التلقائي من المرجع من واجهة التطبيق
app.get('/api/payments/verify', (_req, res) => {
  // Legacy public reference matching relied on in-memory, unsigned notification text.
  // Disable it: CliQ payments now require an authenticated request and manual review.
  return res.status(410).json({ matched: false, error: 'legacy_verification_disabled' });
});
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
  CREATE TABLE IF NOT EXISTS consultations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    restaurant_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    note TEXT,
    email_sent INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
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
// 6. حفظ طلب جلسة استشارية في قاعدة البيانات (وإرسال بريد إن توفر RESEND_API_KEY)
app.post('/api/consultations', async (req, res) => {
  const { restaurant_name, phone, note } = req.body || {};
  const cleanName = String(restaurant_name || '').trim();
  const cleanPhone = String(phone || '').trim();
  const cleanNote = String(note || '').trim();

  if (!cleanName || !cleanPhone) {
    return res.status(400).json({ error: 'يرجى إدخال الاسم واسم المطعم ورقم الهاتف أو واتساب.' });
  }

  let emailSent = 0;
  if (process.env.RESEND_API_KEY) {
    try {
      const mailRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: process.env.MAIL_FROM || 'Menu Pro <onboarding@resend.dev>',
          to: [process.env.CONSULTATION_TO || 'apexnorth.hq@gmail.com'],
          subject: `طلب جلسة استشارية جديد - ${cleanName}`,
          text: `الاسم واسم المطعم: ${cleanName}\nرقم الهاتف أو واتساب: ${cleanPhone}\nملاحظة: ${cleanNote || 'لا توجد ملاحظة'}`
        })
      });
      if (mailRes.ok) emailSent = 1;
    } catch (_) {
      emailSent = 0;
    }
  }

  const info = db.prepare(`
    INSERT INTO consultations (restaurant_name, phone, note, email_sent)
    VALUES (?, ?, ?, ?)
  `).run(cleanName, cleanPhone, cleanNote || null, emailSent);

  res.status(201).json({
    ok: true,
    id: info.lastInsertRowid,
    emailSent: Boolean(emailSent)
  });
});

// عرض طلبات الاستشارة للإدارة
app.get('/api/admin/consultations', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'كلمة سر الإدارة غير صحيحة' });
  const consultations = db.prepare(
    'SELECT id, restaurant_name, phone, note, email_sent, created_at FROM consultations ORDER BY id DESC'
  ).all();
  res.json({ consultations });
});
// =========================================================
// ADMIN PANEL (لوحة تحكم الإدارة)
// =========================================================
const ADMIN_KEY = process.env.ADMIN_KEY || '';

function isAdmin(req) {
  const supplied = req.headers['x-admin-key'];
  if (!ADMIN_KEY || typeof supplied !== 'string') return false;
  const suppliedBuffer = Buffer.from(supplied);
  const expectedBuffer = Buffer.from(ADMIN_KEY);
  return suppliedBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(suppliedBuffer, expectedBuffer);
}

app.get('/api/admin/users', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'كلمة سر الإدارة غير صحيحة' });
  const users = db.prepare('SELECT id, restaurant_name, email, plan, created_at FROM users ORDER BY id DESC').all();
  res.json({ users });
});

app.post('/api/admin/users/:id/plan', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'غير مصرح' });
  const { plan } = req.body || {};
  if (!['free', 'pro', 'enterprise'].includes(plan)) {
    return res.status(400).json({ error: 'باقة غير صالحة' });
  }
  db.prepare('UPDATE users SET plan = ? WHERE id = ?').run(plan, Number(req.params.id));
  res.json({ ok: true });
});

app.get('/admin', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>إدارة منيو برو | Admin</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;700;900&display=swap" rel="stylesheet">
  <style>body { font-family: 'Cairo', sans-serif; }</style>
</head>
<body class="bg-[#F7F7F8] text-[#18181B] min-h-screen p-4 sm:p-8">
  <div class="max-w-4xl mx-auto space-y-6">
    <div class="bg-gradient-to-l from-[#4A0404] to-[#8E110B] text-white rounded-3xl p-6 flex items-center justify-between shadow-lg">
      <div>
        <h1 class="text-2xl font-black">لوحة إدارة منيو برو</h1>
        <p class="text-xs text-white/80 mt-1">تفعيل وإدارة اشتراكات المطاعم</p>
      </div>
      <span id="total-count" class="bg-white/20 px-4 py-1.5 rounded-full text-xs font-bold">0 مطعم</span>
    </div>

    <div id="login-box" class="bg-white rounded-3xl p-6 border border-[#E5E7EB] max-w-md mx-auto space-y-4 shadow-sm">
      <h2 class="text-base font-bold">تسجيل دخول الإدارة</h2>
      <input id="admin-key-input" type="password" placeholder="أدخل كلمة سر الإدارة" class="w-full border border-[#D4D4D8] rounded-xl px-4 py-2.5 text-sm" />
      <p id="err-msg" class="hidden text-xs text-red-600 font-bold"></p>
      <button onclick="loadUsers()" class="w-full bg-[#8E110B] hover:bg-[#4A0404] text-white font-bold py-2.5 rounded-xl text-sm">دخول</button>
    </div>

    <div id="users-box" class="hidden bg-white rounded-3xl p-5 border border-[#E5E7EB] shadow-sm overflow-x-auto">
      <table class="w-full text-right text-sm">
        <thead>
          <tr class="border-b border-[#E5E7EB] text-[#52525B] text-xs">
            <th class="py-3 px-2">المطعم</th>
            <th class="py-3 px-2">الإيميل</th>
            <th class="py-3 px-2">تاريخ التسجيل</th>
            <th class="py-3 px-2">الباقة الحالية</th>
            <th class="py-3 px-2">تغيير الباقة</th>
          </tr>
        </thead>
        <tbody id="users-tbody" class="divide-y divide-[#E5E7EB]"></tbody>
      </table>
    </div>
    <div id="cliq-box" class="hidden bg-white rounded-3xl p-5 border border-[#E5E7EB] shadow-sm overflow-x-auto space-y-3">
      <div class="flex items-center justify-between gap-3"><h2 class="font-black">طلبات CliQ بانتظار المراجعة</h2><button onclick="loadCliqRequests()" class="text-xs font-bold border rounded-lg px-3 py-2">تحديث</button></div>
      <p class="text-xs text-[#71717A]">تحقق من وصول المبلغ فعلياً قبل الاعتماد. الاعتماد يفعّل الباقة للمستخدم.</p>
      <table class="w-full text-right text-sm"><thead><tr class="border-b text-xs text-[#52525B]"><th class="py-3 px-2">المطعم / البريد</th><th class="py-3 px-2">الباقة</th><th class="py-3 px-2">المبلغ</th><th class="py-3 px-2">مرجع التحويل</th><th class="py-3 px-2">التاريخ</th><th class="py-3 px-2">الإجراء</th></tr></thead><tbody id="cliq-tbody" class="divide-y"></tbody></table>
      <p id="cliq-empty" class="hidden text-sm text-[#71717A] py-3">لا توجد طلبات معلّقة حالياً.</p>
    </div>
  </div>

  <script>
    let adminKey = '';
    function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])); }

    async function loadUsers() {
      adminKey = document.getElementById('admin-key-input').value.trim();
      const err = document.getElementById('err-msg');
      err.classList.add('hidden');

      const res = await fetch('/api/admin/users', { headers: { 'x-admin-key': adminKey } });
      if (!res.ok) {
        err.textContent = 'كلمة السر غير صحيحة';
        err.classList.remove('hidden');
        return;
      }
      const data = await res.json();
      document.getElementById('login-box').classList.add('hidden');
      document.getElementById('users-box').classList.remove('hidden');
      document.getElementById('total-count').textContent = data.users.length + ' مطعم';
      document.getElementById('cliq-box').classList.remove('hidden');
      await loadCliqRequests();

      const labels = { free: 'مجانية', pro: 'الأعمال (Pro)', enterprise: 'المؤسسات (Enterprise)' };
      document.getElementById('users-tbody').innerHTML = data.users.map(u => \`
        <tr>
          <td class="py-3 px-2 font-bold">\${u.restaurant_name}</td>
          <td class="py-3 px-2 text-xs text-[#52525B]">\${u.email}</td>
          <td class="py-3 px-2 text-xs text-[#52525B]">\${u.created_at.slice(0, 10)}</td>
          <td class="py-3 px-2"><span class="px-2.5 py-1 rounded-full text-xs font-bold bg-[#F7F7F8] border">\${labels[u.plan] || u.plan}</span></td>
          <td class="py-3 px-2">
            <select onchange="changePlan(\${u.id}, this.value)" class="border border-[#D4D4D8] rounded-lg px-2 py-1 text-xs font-bold">
              <option value="free" \${u.plan === 'free' ? 'selected' : ''}>مجانية (Free)</option>
              <option value="pro" \${u.plan === 'pro' ? 'selected' : ''}>الأعمال (Pro)</option>
              <option value="enterprise" \${u.plan === 'enterprise' ? 'selected' : ''}>المؤسسات (Enterprise)</option>
            </select>
          </td>
        </tr>
      \`).join('');
    }

    async function loadCliqRequests() {
      const res = await fetch('/api/admin/cliq/requests', { headers: { 'x-admin-key': adminKey } });
      if (!res.ok) return;
      const data = await res.json();
      const rows = data.requests || [];
      document.getElementById('cliq-empty').classList.toggle('hidden', rows.length > 0);
      document.getElementById('cliq-tbody').innerHTML = rows.map(r => \`
        <tr>
          <td class="py-3 px-2"><strong>\${escapeHtml(r.restaurant_name)}</strong><div class="text-xs text-[#71717A]">\${escapeHtml(r.email)}</div></td>
          <td class="py-3 px-2">\${escapeHtml(r.plan_key)}</td><td class="py-3 px-2" dir="ltr">\${escapeHtml(r.amount_jod)} JOD</td>
          <td class="py-3 px-2">\${escapeHtml(r.sender_reference)}</td><td class="py-3 px-2 text-xs">\${escapeHtml(r.created_at)}</td>
          <td class="py-3 px-2"><button onclick="approveCliqRequest(\${Number(r.id)}, this)" class="bg-[#166534] text-white rounded-lg px-3 py-2 text-xs font-bold">اعتماد بعد التحقق</button></td>
        </tr>\`).join('');
    }

    async function approveCliqRequest(id, button) {
      if (!confirm('هل تحققت من وصول المبلغ فعلياً وتريد تفعيل الباقة؟')) return;
      button.disabled = true;
      const res = await fetch('/api/admin/cliq/requests/' + id + '/approve', { method: 'POST', headers: { 'x-admin-key': adminKey } });
      if (!res.ok) { button.disabled = false; alert('تعذر اعتماد الطلب. حدّث الصفحة وحاول مجدداً.'); return; }
      await loadCliqRequests();
      await loadUsers();
    }

    async function changePlan(id, plan) {
      await fetch('/api/admin/users/' + id + '/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify({ plan })
      });
      loadUsers();
    }
  </script>
</body>
</html>`);
});
const payDb = db;

payDb.exec(`
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reference_id TEXT UNIQUE NOT NULL,
    source TEXT NOT NULL DEFAULT 'paypal',
    status TEXT NOT NULL DEFAULT 'verified',
    amount TEXT,
    currency TEXT,
    payer_email TEXT,
    used_by_email TEXT,
    raw_payload TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    used_at TEXT
  )
`);
const existingPaymentColumns = new Set(payDb.prepare('PRAGMA table_info(payments)').all().map(row => row.name));
if (!existingPaymentColumns.has('user_id')) payDb.exec('ALTER TABLE payments ADD COLUMN user_id INTEGER');
if (!existingPaymentColumns.has('plan_key')) payDb.exec('ALTER TABLE payments ADD COLUMN plan_key TEXT');

payDb.exec(`
  CREATE TABLE IF NOT EXISTS cliq_payment_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    plan_key TEXT NOT NULL,
    amount_jod TEXT NOT NULL,
    sender_reference TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    reviewed_by TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )
`);



async function getPayPalAccessToken() {
  const env = String(process.env.PAYPAL_ENV || "").trim().toLowerCase();
  if (env !== "live" && env !== "sandbox") {
    throw new Error("PAYPAL_ENV must be explicitly set to live or sandbox");
  }
  const baseUrl = env === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";

  const clientId = String(process.env.PAYPAL_CLIENT_ID || "").trim();
  const clientSecret = String(process.env.PAYPAL_CLIENT_SECRET || "").trim();
  if (!clientId || !clientSecret) {
    throw new Error("Missing PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET");
  }
  if (env === "live" && !String(process.env.PAYPAL_WEBHOOK_ID || "").trim()) {
    throw new Error("PAYPAL_WEBHOOK_ID is required when PAYPAL_ENV=live");
  }

  const auth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await fetch(`${baseUrl}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`PayPal token error: ${res.status} ${txt}`);
  }
  const data = await res.json();
  return { token: data.access_token, baseUrl };
}

async function verifyPayPalWebhookSignature(req) {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID;
  if (!webhookId) return { ok: false, reason: "missing_webhook_id" };

  const headers = req.headers;
  const transmissionId = headers["paypal-transmission-id"];
  const transmissionTime = headers["paypal-transmission-time"];
  const certUrl = headers["paypal-cert-url"];
  const authAlgo = headers["paypal-auth-algo"];
  const transmissionSig = headers["paypal-transmission-sig"];

  if (
    !transmissionId ||
    !transmissionTime ||
    !certUrl ||
    !authAlgo ||
    !transmissionSig
  ) {
    return { ok: false, reason: "missing_signature_headers" };
  }

  const { token, baseUrl } = await getPayPalAccessToken();
  const verifyRes = await fetch(
    `${baseUrl}/v1/notifications/verify-webhook-signature`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        transmission_id: transmissionId,
        transmission_time: transmissionTime,
        cert_url: certUrl,
        auth_algo: authAlgo,
        transmission_sig: transmissionSig,
        webhook_id: webhookId,
        webhook_event: req.body,
      }),
    }
  );

  if (!verifyRes.ok) {
    return { ok: false, reason: `verify_http_${verifyRes.status}` };
  }

  const verifyData = await verifyRes.json();
  return {
    ok: verifyData.verification_status === "SUCCESS",
    reason: verifyData.verification_status,
  };
}

// Prices are fixed on the server. JOD display prices are converted to a USD checkout amount.
const PAYPAL_PLAN_PRICES_USD = Object.freeze({ pro: '10.01', enterprise: '15.02' });


app.post('/api/payments/cliq/submit', (req, res) => {
  try {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, error: 'authentication_required' });
    const planKey = String(req.body?.plan || '');
    const senderReference = String(req.body?.sender_reference || '').trim().slice(0, 160);
    const prices = { pro: '7.10', enterprise: '10.65' };
    if (!prices[planKey]) return res.status(400).json({ ok: false, error: 'invalid_plan' });
    if (senderReference.length < 3) return res.status(400).json({ ok: false, error: 'invalid_sender_reference' });
    const result = db.prepare(`
      INSERT INTO cliq_payment_requests (user_id, plan_key, amount_jod, sender_reference)
      VALUES (?, ?, ?, ?)
    `).run(user.id, planKey, prices[planKey], senderReference);
    return res.status(201).json({ ok: true, request_id: result.lastInsertRowid, status: 'pending_review' });
  } catch (error) {
    console.error('[CliQ submit]', error);
    return res.status(500).json({ ok: false, error: 'cliq_submission_failed' });
  }
});

app.get('/api/admin/cliq/requests', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'غير مصرح' });
  const requests = db.prepare(`
    SELECT r.id, r.plan_key, r.amount_jod, r.sender_reference, r.status, r.created_at,
           u.email, u.restaurant_name
      FROM cliq_payment_requests r JOIN users u ON u.id = r.user_id
     WHERE r.status = 'pending'
     ORDER BY r.created_at ASC
  `).all();
  res.json({ requests });
});

app.post('/api/admin/cliq/requests/:id/approve', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'غير مصرح' });
  const requestId = Number(req.params.id);
  if (!Number.isSafeInteger(requestId) || requestId <= 0) return res.status(400).json({ error: 'طلب غير صالح' });
  try {
    const approve = db.transaction(() => {
      const request = db.prepare("SELECT * FROM cliq_payment_requests WHERE id = ? AND status = 'pending'").get(requestId);
      if (!request) return false;
      db.prepare('UPDATE users SET plan = ? WHERE id = ?').run(request.plan_key, request.user_id);
      db.prepare("UPDATE cliq_payment_requests SET status = 'approved', reviewed_by = 'admin', reviewed_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'").run(requestId);
      return true;
    });
    if (!approve()) return res.status(404).json({ error: 'الطلب غير موجود أو تمت مراجعته' });
    return res.json({ ok: true });
  } catch (error) {
    console.error('[CliQ approve]', error);
    return res.status(500).json({ error: 'تعذر اعتماد الطلب' });
  }
});

app.post('/api/payments/paypal/create-order', async (req, res) => {
  try {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, error: 'authentication_required' });
    const planKey = String(req.body?.plan || '');
    const amount = PAYPAL_PLAN_PRICES_USD[planKey];
    if (!amount) return res.status(400).json({ ok: false, error: 'invalid_plan' });
    if (user.plan === planKey) return res.status(409).json({ ok: false, error: 'plan_already_active' });

    const { token, baseUrl } = await getPayPalAccessToken();
    const paypalResponse = await fetch(`${baseUrl}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'PayPal-Request-Id': crypto.randomUUID()
      },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{
          reference_id: String(user.id),
          custom_id: `${user.id}:${planKey}`,
          description: `Menu Pro ${planKey} subscription`,
          amount: { currency_code: 'USD', value: amount }
        }],
        application_context: {
          brand_name: 'Menu Pro',
          user_action: 'PAY_NOW',
          return_url: 'https://menupro.getmenupro.com/?paypal=success',
          cancel_url: 'https://menupro.getmenupro.com/?paypal=cancel'
        }
      })
    });
    const order = await paypalResponse.json();
    if (!paypalResponse.ok) {
      console.error('[PayPal create order]', paypalResponse.status, order);
      return res.status(502).json({ ok: false, error: 'paypal_order_creation_failed' });
    }
    const approval = (order.links || []).find(link => link.rel === 'approve');
    if (!order.id || !approval?.href) return res.status(502).json({ ok: false, error: 'paypal_approval_link_missing' });

    payDb.prepare(`
      INSERT INTO payments (reference_id, source, status, amount, currency, user_id, plan_key, raw_payload)
      VALUES (?, 'paypal', 'pending', ?, 'USD', ?, ?, ?)
      ON CONFLICT(reference_id) DO NOTHING
    `).run(order.id, amount, user.id, planKey, JSON.stringify({ order_id: order.id }));
    return res.json({ ok: true, approval_url: approval.href, order_id: order.id });
  } catch (error) {
    console.error('[PayPal create order]', error);
    return res.status(500).json({ ok: false, error: 'order_creation_error' });
  }
});

app.post('/api/payments/paypal/capture-order', async (req, res) => {
  try {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, error: 'authentication_required' });
    const orderId = String(req.body?.order_id || '').trim();
    if (!orderId || orderId.length > 128) return res.status(400).json({ ok: false, error: 'invalid_order_id' });

    const payment = payDb.prepare(
      "SELECT * FROM payments WHERE reference_id = ? AND source = 'paypal' AND user_id = ?"
    ).get(orderId, user.id);
    if (!payment) return res.status(404).json({ ok: false, error: 'payment_order_not_found' });
    if (payment.status === 'completed') {
      return res.json({ ok: true, status: 'activated', plan: payment.plan_key, already_captured: true });
    }
    if (payment.status !== 'pending') return res.status(409).json({ ok: false, error: 'payment_not_pending' });

    const { token, baseUrl } = await getPayPalAccessToken();
    const captureResponse = await fetch(`${baseUrl}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'PayPal-Request-Id': `menu-pro-capture-${orderId}`
      },
      body: '{}'
    });
    const capture = await captureResponse.json();
    if (!captureResponse.ok) {
      // PayPal may report that the order was already captured; never activate based on this error alone.
      console.error('[PayPal capture]', captureResponse.status, capture);
      return res.status(502).json({ ok: false, error: 'paypal_capture_failed' });
    }

    const unit = capture.purchase_units?.[0];
    const captureInfo = unit?.payments?.captures?.[0];
    const expectedCustomId = `${user.id}:${payment.plan_key}`;
    if (capture.status !== 'COMPLETED' || captureInfo?.status !== 'COMPLETED' ||
        unit?.custom_id !== expectedCustomId ||
        captureInfo?.amount?.currency_code !== 'USD' ||
        captureInfo?.amount?.value !== payment.amount) {
      return res.status(400).json({ ok: false, error: 'payment_details_mismatch' });
    }

    const activate = db.transaction(() => {
      const updated = payDb.prepare(`
        UPDATE payments
           SET status = 'completed', payer_email = ?, raw_payload = ?, used_by_email = ?, used_at = CURRENT_TIMESTAMP
         WHERE reference_id = ? AND user_id = ? AND status = 'pending'
      `).run(capture.payer?.email_address || null, JSON.stringify(capture), user.email, orderId, user.id);
      if (updated.changes !== 1) throw new Error('payment_already_processed');
      db.prepare('UPDATE users SET plan = ? WHERE id = ?').run(payment.plan_key, user.id);
    });
    activate();
    return res.json({ ok: true, status: 'activated', plan: payment.plan_key, amount: payment.amount, currency: 'USD' });
  } catch (error) {
    console.error('[PayPal capture order]', error);
    return res.status(500).json({ ok: false, error: 'capture_error' });
  }
});


app.post("/api/payments/paypal-webhook", async (req, res) => {
  try {
    const event = req.body || {};
    const eventType = event.event_type;
    console.log("[PayPal Webhook] Received:", eventType, event.id);

    const sigCheck = await verifyPayPalWebhookSignature(req);
    if (!sigCheck.ok) {
      console.warn("[PayPal Webhook] Signature failed:", sigCheck.reason);
      return res.status(401).json({ ok: false, error: "invalid_signature" });
    }

    if (eventType === "PAYMENT.CAPTURE.COMPLETED") {
      const resource = event.resource || {};
      const orderId = resource.supplementary_data?.related_ids?.order_id;
      const amount = resource.amount?.value || null;
      const currency = resource.amount?.currency_code || null;
      const payerEmail = resource.payer?.email_address || null;

      if (orderId && amount && currency === 'USD') {
        const payment = payDb.prepare(
          "SELECT * FROM payments WHERE reference_id = ? AND source = 'paypal'"
        ).get(String(orderId));
        if (payment && payment.status === 'pending' &&
            payment.amount === amount && payment.currency === currency) {
          const activateFromWebhook = db.transaction(() => {
            const changed = payDb.prepare(`
              UPDATE payments
                 SET status = 'completed', payer_email = ?, raw_payload = ?, used_at = CURRENT_TIMESTAMP
               WHERE reference_id = ? AND status = 'pending'
            `).run(payerEmail, JSON.stringify(event), String(orderId));
            if (changed.changes === 1) {
              db.prepare('UPDATE users SET plan = ? WHERE id = ?').run(payment.plan_key, payment.user_id);
            }
          });
          activateFromWebhook();
          console.log('[PayPal Webhook] Verified capture and activated plan for order:', orderId);
        } else {
          console.warn('[PayPal Webhook] No matching pending order or amount mismatch:', orderId);
        }
      }
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[PayPal Webhook] Error:", err);
    return res.status(500).json({ ok: false, error: "webhook_error" });
  }
});

app.post("/api/payments/verify", (req, res) => {
  try {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, error: "authentication_required" });
    const referenceId = String(req.body?.reference_id || "").trim();
    if (!referenceId) return res.status(400).json({ ok: false, error: "reference_required" });
    const payment = payDb.prepare(
      "SELECT * FROM payments WHERE reference_id = ? AND used_by_email IS NULL"
    ).get(referenceId);
    if (!payment) return res.status(404).json({ ok: false, error: "payment_not_found" });
    if (payment.status !== "verified") return res.status(400).json({ ok: false, error: "payment_not_verified" });
    return res.status(403).json({ ok: false, error: "manual_payment_activation_requires_admin_review" });
  } catch (err) {
    console.error("[Verify Payment] Error:", err);
    return res.status(500).json({ ok: false, error: "verify_error" });
  }
});




app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log('Menu Pro server running on port ' + PORT);
});
