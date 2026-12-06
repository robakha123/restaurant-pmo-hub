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
