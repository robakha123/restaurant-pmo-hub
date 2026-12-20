const express = require('express');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '5mb' }));
app.use(express.static(__dirname));
const verifiedPayments = new Set(); // قائمة الحوالات المؤكدة في الذاكرة (ممكن ربطها بملف JSON أو قاعدة بيانات)

// 1. استقبال إشعار الحوالة من موبايلك / n8n
app.post('/api/payments/incoming', express.json(), (req, res) => {
  const { reference, text, secret } = req.body || {};
  // حماية بسيطة حتى لا يبعث أحد طلب وهمي
  if (secret !== 'YOUR_SECRET_KEY') {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  const refToSave = String(reference || text || '').trim().toLowerCase();
  if (refToSave) {
    verifiedPayments.add(refToSave);
  }
  res.json({ ok: true, saved: refToSave });
});

// 2. التحقق التلقائي من المرجع من واجهة التطبيق
app.get('/api/payments/verify', (req, res) => {
  const ref = String(req.query.ref || '').trim().toLowerCase();
  if (!ref) return res.json({ matched: false });

  // يفحص إذا المرجع مطابق أو موجود ضمن نص إشعار حوالة وصلت
  let matched = false;
  for (const saved of verifiedPayments) {
    if (saved === ref || saved.includes(ref)) {
      matched = true;
      break;
    }
  }
  res.json({ matched });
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
const ADMIN_KEY = process.env.ADMIN_KEY || 'ApexAdmin2026';

function isAdmin(req) {
  return req.headers['x-admin-key'] === ADMIN_KEY;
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
  </div>

  <script>
    let adminKey = '';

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
const Database = require("better-sqlite3");
const payDb = new Database("./menupro.db");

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

async function getPayPalAccessToken() {
  const env = (process.env.PAYPAL_ENV || "sandbox").toLowerCase();
  const baseUrl =
    env === "live"
      ? "https://api-m.paypal.com"
      : "https://api-m.sandbox.paypal.com";

  const clientId = process.env.PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Missing PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET");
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

app.post("/api/payments/paypal-webhook", async (req, res) => {
  try {
    const event = req.body || {};
    const eventType = event.event_type;
    const env = (process.env.PAYPAL_ENV || "sandbox").toLowerCase();

    console.log("[PayPal Webhook] Received:", eventType, event.id);

    const sigCheck = await verifyPayPalWebhookSignature(req);
    const isSimulatorEvent =
      env !== "live" && sigCheck.reason === "missing_signature_headers";

    if (!sigCheck.ok && !isSimulatorEvent) {
      console.warn("[PayPal Webhook] Signature failed:", sigCheck.reason);
      return res.status(401).json({ ok: false, error: "invalid_signature" });
    }

    if (eventType === "PAYMENT.CAPTURE.COMPLETED") {
      const resource = event.resource || {};
      const referenceId =
        resource.id ||
        resource.supplementary_data?.related_ids?.order_id ||
        event.id;
      const amount = resource.amount?.value || null;
      const currency = resource.amount?.currency_code || null;
      const payerEmail = resource.payer?.email_address || null;

      if (referenceId) {
        payDb
          .prepare(
            `INSERT OR IGNORE INTO payments
              (reference_id, source, status, amount, currency, payer_email, raw_payload)
             VALUES (?, 'paypal', 'verified', ?, ?, ?, ?)`
          )
          .run(
            String(referenceId).trim(),
            amount,
            currency,
            payerEmail,
            JSON.stringify(event)
          );
        console.log("[PayPal Webhook] Saved verified:", referenceId);
      }
    }

    return res.status(200).json({ ok: true, simulator: isSimulatorEvent });
  } catch (err) {
    console.error("[PayPal Webhook] Error:", err);
    return res.status(500).json({ ok: false, error: "webhook_error" });
  }
});

app.post("/api/payments/verify", (req, res) => {
  try {
    const referenceId = String(req.body?.reference_id || "").trim();
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();

    if (!referenceId) {
      return res.status(400).json({ ok: false, error: "reference_required" });
    }

    const payment = payDb
      .prepare(`SELECT * FROM payments WHERE reference_id = ?`)
      .get(referenceId);

    if (!payment) {
      return res.status(404).json({ ok: false, error: "payment_not_found" });
    }

    if (payment.status === "used") {
      return res
        .status(409)
        .json({ ok: false, error: "reference_already_used" });
    }

    if (payment.status !== "verified") {
      return res
        .status(400)
        .json({ ok: false, error: "payment_not_verified" });
    }

    const lockResult = payDb
      .prepare(
        `UPDATE payments
            SET status = 'used',
                used_by_email = ?,
                used_at = CURRENT_TIMESTAMP
          WHERE reference_id = ? AND status = 'verified'`
      )
      .run(email || null, referenceId);

    if (lockResult.changes === 0) {
      return res
        .status(409)
        .json({ ok: false, error: "reference_already_used" });
    }

    return res.status(200).json({
      ok: true,
      status: "activated",
      reference_id: referenceId,
      amount: payment.amount,
      currency: payment.currency,
    });
  } catch (err) {
    console.error("[Verify Payment] Error:", err);
    return res.status(500).json({ ok: false, error: "verify_error" });
  }
});
const sqlite3 = require("sqlite3").verbose();



// إنشاء جدول الدفعات إذا لم يكن موجوداً
dbRun(`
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
`).catch((err) => console.error("DB init error:", err));

// 2) التقاط rawBody قبل express.json() للتحقق من توقيع PayPal
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString("utf8");
    },
  })
);

// مساعد: جلب Access Token من PayPal
async function getPayPalAccessToken() {
  const env = (process.env.PAYPAL_ENV || "sandbox").toLowerCase();
  const baseUrl =
    env === "live"
      ? "https://api-m.paypal.com"
      : "https://api-m.sandbox.paypal.com";

  const clientId = process.env.PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Missing PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET");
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

// مساعد: التحقق من توقيع Webhook عبر PayPal API
async function verifyPayPalWebhookSignature(req) {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID;
  if (!webhookId) return { ok: false, reason: "missing_webhook_id" };

  const headers = req.headers;
  const transmissionId = headers["paypal-transmission-id"];
  const transmissionTime = headers["paypal-transmission-time"];
  const certUrl = headers["paypal-cert-url"];
  const authAlgo = headers["paypal-auth-algo"];
  const transmissionSig = headers["paypal-transmission-sig"];

  // أحداث Webhook Simulator غالباً لا تحمل ترويسات توقيع كاملة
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

// 3) مسار استقبال PayPal Webhook
app.post("/api/payments/paypal-webhook", async (req, res) => {
  try {
    const event = req.body || {};
    const eventType = event.event_type;
    const env = (process.env.PAYPAL_ENV || "sandbox").toLowerCase();

    console.log("[PayPal Webhook] Received:", eventType, event.id);

    const sigCheck = await verifyPayPalWebhookSignature(req);
    const isSimulatorEvent =
      env !== "live" && sigCheck.reason === "missing_signature_headers";

    if (!sigCheck.ok && !isSimulatorEvent) {
      console.warn("[PayPal Webhook] Signature failed:", sigCheck.reason);
      return res.status(401).json({ ok: false, error: "invalid_signature" });
    }

    if (eventType === "PAYMENT.CAPTURE.COMPLETED") {
      const resource = event.resource || {};
      const referenceId =
        resource.id ||
        resource.supplementary_data?.related_ids?.order_id ||
        event.id;
      const amount = resource.amount?.value || null;
      const currency = resource.amount?.currency_code || null;
      const payerEmail = resource.payer?.email_address || null;

      if (referenceId) {
        await dbRun(
          `INSERT OR IGNORE INTO payments
            (reference_id, source, status, amount, currency, payer_email, raw_payload)
           VALUES (?, 'paypal', 'verified', ?, ?, ?, ?)`,
          [
            String(referenceId).trim(),
            amount,
            currency,
            payerEmail,
            JSON.stringify(event),
          ]
        );
        console.log("[PayPal Webhook] Saved verified:", referenceId);
      }
    }

    return res.status(200).json({ ok: true, simulator: isSimulatorEvent });
  } catch (err) {
    console.error("[PayPal Webhook] Error:", err);
    return res.status(500).json({ ok: false, error: "webhook_error" });
  }
});

// 4) مسار التحقق والتفعيل التلقائي + قفل المرجع إلى used
app.post("/api/payments/verify", async (req, res) => {
  try {
    const referenceId = String(req.body?.reference_id || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();

    if (!referenceId) {
      return res.status(400).json({ ok: false, error: "reference_required" });
    }

    const payment = await dbGet(
      `SELECT * FROM payments WHERE reference_id = ?`,
      [referenceId]
    );

    if (!payment) {
      return res.status(404).json({ ok: false, error: "payment_not_found" });
    }

    if (payment.status === "used") {
      return res.status(409).json({ ok: false, error: "reference_already_used" });
    }

    if (payment.status !== "verified") {
      return res.status(400).json({ ok: false, error: "payment_not_verified" });
    }

    // قفل ذرّي لمنع التفعيل المزدوج عند ضغطتين متتاليتين
    const lockResult = await dbRun(
      `UPDATE payments
          SET status = 'used',
              used_by_email = ?,
              used_at = CURRENT_TIMESTAMP
        WHERE reference_id = ? AND status = 'verified'`,
      [email || null, referenceId]
    );

    if (lockResult.changes === 0) {
      return res.status(409).json({ ok: false, error: "reference_already_used" });
    }

    // TODO: فعّلي الباقة/الحساب للمستخدم هنا (مثلاً تحديث جدول users/subscriptions)
    // await activatePlanForUser({ email, amount: payment.amount, currency: payment.currency, referenceId });

    return res.status(200).json({
      ok: true,
      status: "activated",
      reference_id: referenceId,
      amount: payment.amount,
      currency: payment.currency,
    });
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
