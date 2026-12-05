const express = require('express');
const Database = require('better-sqlite3');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// إنشاء قاعدة البيانات تلقائياً وتخزينها في مجلد بيانات دائم
const dbPath = process.env.DB_PATH || path.join(__dirname, 'data', 'menu_engineering.db');
const fs = require('fs');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS menu_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Main',
    food_cost REAL NOT NULL,
    selling_price REAL NOT NULL,
    units_sold INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

function calculateMetrics(items) {
  if (!items.length) {
    return { items: [], averages: { avgMargin: 0, avgPopularity: 0 } };
  }

  const enriched = items.map((item) => {
    const margin = Number((item.selling_price - item.food_cost).toFixed(2));
    const foodCostPct = item.selling_price > 0
      ? Number(((item.food_cost / item.selling_price) * 100).toFixed(1))
      : 0;
    const totalRevenue = Number((item.selling_price * item.units_sold).toFixed(2));
    const totalProfit = Number((margin * item.units_sold).toFixed(2));
    return { ...item, margin, foodCostPct, totalRevenue, totalProfit };
  });

  const avgMargin =
    enriched.reduce((sum, i) => sum + i.margin, 0) / enriched.length;
  const avgPopularity =
    enriched.reduce((sum, i) => sum + i.units_sold, 0) / enriched.length;

  const classified = enriched.map((item) => {
    const highProfit = item.margin >= avgMargin;
    const highPopularity = item.units_sold >= avgPopularity;

    let classification = 'Dog';
    if (highProfit && highPopularity) classification = 'Star';
    else if (!highProfit && highPopularity) classification = 'Plowhorse';
    else if (highProfit && !highPopularity) classification = 'Puzzle';

    return { ...item, classification };
  });

  return {
    items: classified,
    averages: {
      avgMargin: Number(avgMargin.toFixed(2)),
      avgPopularity: Number(avgPopularity.toFixed(1))
    }
  };
}

app.get('/api/items', (req, res) => {
  const rows = db.prepare('SELECT * FROM menu_items ORDER BY id DESC').all();
  res.json(calculateMetrics(rows));
});

app.post('/api/items', (req, res) => {
  const { name, category, food_cost, selling_price, units_sold } = req.body;
  if (!name || food_cost == null || selling_price == null || units_sold == null) {
    return res.status(400).json({ error: 'بيانات الصنف غير مكتملة' });
  }

  const stmt = db.prepare(`
    INSERT INTO menu_items (name, category, food_cost, selling_price, units_sold)
    VALUES (?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    String(name).trim(),
    String(category || 'General').trim(),
    Number(food_cost),
    Number(selling_price),
    Number(units_sold)
  );

  res.status(201).json({ id: info.lastInsertRowid });
});

app.delete('/api/items/:id', (req, res) => {
  db.prepare('DELETE FROM menu_items WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

app.get('*', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Menu Engineering — هندسة المنيو</title>
  <style>
    :root {
      --bg: #08070b;
      --card: rgba(24, 21, 36, 0.78);
      --border: rgba(255, 255, 255, 0.1);
      --text: #f5f4f8;
      --muted: #a5a0b8;
      --accent: #9b7bff;
      --star: #22c55e;
      --plowhorse: #eab308;
      --puzzle: #38bdf8;
      --dog: #ef4444;
    }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body {
      margin: 0;
      background: radial-gradient(circle at top, #2e135c 0%, var(--bg) 55%);
      color: var(--text);
      min-height: 100vh;
      padding: 24px;
    }
    .container { max-width: 980px; margin: 0 auto; }
    h1 { margin: 0 0 6px; font-size: 26px; }
    p.sub { margin: 0 0 24px; color: var(--muted); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; margin-bottom: 20px; }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 16px;
      backdrop-filter: blur(14px);
    }
    .kpi-label { color: var(--muted); font-size: 13px; }
    .kpi-val { font-size: 22px; font-weight: 700; margin-top: 6px; }
    form { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
    input, select, button {
      padding: 11px 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: rgba(12, 11, 18, 0.9);
      color: var(--text);
      font-size: 14px;
    }
    button {
      background: var(--accent);
      color: #09080d;
      font-weight: 700;
      cursor: pointer;
      border: none;
    }
    button.del {
      background: rgba(239, 68, 68, 0.18);
      color: #fca5a5;
      padding: 6px 10px;
      font-size: 12px;
    }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 14px; }
    th, td { padding: 12px 10px; text-align: right; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; }
    .badge {
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      display: inline-block;
    }
    .Star { background: rgba(34, 197, 94, 0.18); color: #86efac; }
    .Plowhorse { background: rgba(234, 179, 8, 0.18); color: #fde047; }
    .Puzzle { background: rgba(56, 189, 248, 0.18); color: #7dd3fc; }
    .Dog { background: rgba(239, 68, 68, 0.18); color: #fca5a5; }
  </style>
</head>
<body>
  <div class="container">
    <h1>Menu Engineering — هندسة المنيو</h1>
    <p class="sub">إدخال الأصناف والتكاليف وحساب الربحية وتصنيف الأطباق تلقائياً</p>

    <div class="grid">
      <div class="card">
        <div class="kpi-label">متوسط هامش الربح</div>
        <div class="kpi-val" id="avgMargin">0.00</div>
      </div>
      <div class="card">
        <div class="kpi-label">متوسط المبيعات (وحدة)</div>
        <div class="kpi-val" id="avgPop">0</div>
      </div>
      <div class="card">
        <div class="kpi-label">عدد الأصناف</div>
        <div class="kpi-val" id="itemCount">0</div>
      </div>
    </div>

    <div class="card" style="margin-bottom: 20px;">
      <form id="itemForm">
        <input type="text" id="name" placeholder="اسم الصنف (مثال: Waffle Classic)" required />
        <input type="text" id="category" placeholder="القسم (مثال: Desserts)" value="Desserts" required />
        <input type="number" step="0.01" id="food_cost" placeholder="تكلفة المكونات" required />
        <input type="number" step="0.01" id="selling_price" placeholder="سعر البيع" required />
        <input type="number" id="units_sold" placeholder="الكمية المباعة" required />
        <button type="submit">+ إضافة صنف</button>
      </form>
    </div>

    <div class="card">
      <table>
        <thead>
          <tr>
            <th>الصنف</th>
            <th>القسم</th>
            <th>التكلفة</th>
            <th>سعر البيع</th>
            <th>هامش الربح</th>
            <th>نسبة التكلفة</th>
            <th>المبيعات</th>
            <th>التصنيف</th>
            <th></th>
          </tr>
        </thead>
        <tbody id="rows"></tbody>
      </table>
    </div>
  </div>

  <script>
    async function loadData() {
      const res = await fetch('/api/items');
      const data = await res.json();
      document.getElementById('avgMargin').textContent = data.averages.avgMargin.toFixed(2);
      document.getElementById('avgPop').textContent = data.averages.avgPopularity;
      document.getElementById('itemCount').textContent = data.items.length;

      const tbody = document.getElementById('rows');
      tbody.innerHTML = data.items.map(item => \`
        <tr>
          <td><strong>\${item.name}</strong></td>
          <td>\${item.category}</td>
          <td>\${item.food_cost.toFixed(2)}</td>
          <td>\${item.selling_price.toFixed(2)}</td>
          <td>\${item.margin.toFixed(2)}</td>
          <td>\${item.foodCostPct}%</td>
          <td>\${item.units_sold}</td>
          <td><span class="badge \${item.classification}">\${item.classification}</span></td>
          <td><button class="del" onclick="delItem(\${item.id})">حذف</button></td>
        </tr>
      \`).join('');
    }

    document.getElementById('itemForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await fetch('/api/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: document.getElementById('name').value,
          category: document.getElementById('category').value,
          food_cost: document.getElementById('food_cost').value,
          selling_price: document.getElementById('selling_price').value,
          units_sold: document.getElementById('units_sold').value
        })
      });
      e.target.reset();
      loadData();
    });

    async function delItem(id) {
      await fetch('/api/items/' + id, { method: 'DELETE' });
      loadData();
    }

    loadData();
  </script>
</body>
</html>`);
});

app.listen(PORT, () => {
  console.log('Server running on port ' + PORT);
});
