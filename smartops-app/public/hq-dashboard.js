'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const branchSelect = $('branch-select');
  const form = $('task-form');
  const tasks = $('tasks');
  let busy = false;
  let available = false;
  const node = (tag, className, value) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value !== undefined) el.textContent = String(value);
    return el;
  };
  async function request(path, method = 'GET', body) {
    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-SmartOps-Request': '1' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const data = await response.json();
    if (response.status === 401) throw new Error('انتهت جلسة الدخول. أعيدي فتح التطبيق وسجلي الدخول.');
    if (!response.ok) throw new Error(data.error || 'تعذر الاتصال بقاعدة البيانات.');
    return data;
  }
  function feedback(message, type = '') {
    const el = $('feedback');
    el.textContent = message;
    el.className = 'feedback' + (type ? ' ' + type : '');
    el.hidden = !message;
  }
  function setBusy(value) {
    busy = value;
    $('refresh').disabled = value;
    branchSelect.disabled = value || !available;
    for (const el of form.querySelectorAll('input,select,button')) el.disabled = value || !available;
    for (const el of tasks.querySelectorAll('button')) el.disabled = value;
  }
  function pct(completed, total) {
    return total ? Math.round(completed / total * 100) + '%' : '—';
  }
  function renderOverview(data, preferred) {
    const { branches, totals } = data;
    $('branch-count').textContent = totals.branches;
    $('user-count').textContent = 'الحسابات النشطة: ' + totals.active_users;
    $('completion').textContent = pct(totals.completed, totals.tasks);
    $('task-count').textContent = totals.tasks ? totals.completed + ' من ' + totals.tasks + ' مكتملة' : 'لا توجد مهام بعد';
    $('log-count').textContent = totals.open_logs;
    const list = $('branches');
    list.replaceChildren();
    branchSelect.replaceChildren();
    for (const b of branches) {
      const item = node('div', 'branch');
      const row = node('div', 'row');
      row.append(node('strong', '', b.name), node('span', 'number', pct(b.completed_count, b.task_count)));
      item.append(row, node('p', 'muted', b.city || 'المدينة غير محددة'));
      if (b.task_count) {
        const progress = node('progress');
        progress.max = b.task_count;
        progress.value = b.completed_count;
        progress.setAttribute('aria-label', 'إنجاز مهام ' + b.name);
        item.append(progress);
      }
      item.append(node('p', 'muted', b.completed_count + ' / ' + b.task_count + ' مهام مكتملة · ' + b.active_user_count + ' حسابات نشطة'));
      list.append(item);
      if (b.status === 'active') {
        const option = node('option', '', b.name);
        option.value = String(b.id);
        branchSelect.append(option);
      }
    }
    if (!branches.length) list.append(node('p', 'empty', 'لا توجد فروع مسجلة بعد.'));
    available = branchSelect.options.length > 0;
    if (available && Array.from(branchSelect.options).some(o => o.value === preferred)) branchSelect.value = preferred;
    if (!available) {
      const option = node('option', '', 'لا يوجد فرع نشط');
      option.value = '';
      branchSelect.append(option);
    }
  }
  function renderTasks(data) {
    tasks.replaceChildren();
    $('task-list-count').textContent = data.length + ' مهمة';
    if (!data.length) tasks.append(node('p','empty','لا توجد مهام لهذا الفرع. أضيفي أول مهمة من الأعلى.'));
    for (const t of data) {
      const completed = t.status === 'done';
      const item = node('div', 'task' + (completed ? ' done' : ''));
      const content = node('div');
      content.append(node('p', 'task-title', t.title), node('p', 'muted', [t.section, t.priority === 'high' ? 'أولوية عالية' : 'أولوية عادية', t.due_time].filter(Boolean).join(' · ')));
      const button = node('button', '', completed ? 'إعادة فتح' : 'إكمال');
      button.type = 'button';
      button.setAttribute('aria-label', (completed ? 'إعادة فتح ' : 'إكمال ') + t.title);
      button.addEventListener('click', () => run(async () => {
        await request('/api/tasks/' + encodeURIComponent(t.id) + '/status', 'PATCH', { status: completed ? 'pending' : 'done' });
        try { await loadAll(branchSelect.value); }
        catch { feedback('حُفظ تغيير المهمة، لكن تعذر تحديث العرض. اضغطي تحديث البيانات.', 'error'); return; }
        feedback(completed ? 'تمت إعادة فتح المهمة.' : 'تم إكمال المهمة وحفظها.', 'success');
      }));
      item.append(content, button);
      tasks.append(item);
    }
  }
  async function loadTasks() {
    if (!available) {
      tasks.replaceChildren(node('p','empty','أضيفي فرعاً نشطاً أولاً.'));
      $('task-list-count').textContent = '';
      return;
    }
    tasks.replaceChildren(node('p','empty','جاري تحميل المهام…'));
    $('task-list-count').textContent = '';
    try {
      const data = await request('/api/dashboard?branch_id=' + encodeURIComponent(branchSelect.value));
      renderTasks(data.tasks);
    } catch (error) {
      tasks.replaceChildren(node('p','empty','تعذر تحميل المهام. استخدمي تحديث البيانات.'));
      throw error;
    }
  }
  async function loadAll(preferred = branchSelect.value) {
    const data = await request('/api/overview');
    renderOverview(data, preferred);
    await loadTasks();
  }
  async function run(callback) {
    if (busy) return;
    setBusy(true);
    feedback('');
    try { await callback(); }
    catch (error) { feedback(error.message || 'تعذر إتمام الطلب. حاولي التحديث.', 'error'); }
    finally { setBusy(false); }
  }
  $('refresh').addEventListener('click', () => run(async () => { await loadAll(); feedback('تم تحديث البيانات.', 'success'); }));
  branchSelect.addEventListener('change', () => run(loadTasks));
  form.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      await request('/api/tasks', 'POST', {
        branch_id: Number(branchSelect.value),
        title: $('task-title').value,
        section: $('task-section').value,
        priority: $('task-priority').value,
        due_time: $('task-due').value
      });
      form.reset();
      try { await loadAll(branchSelect.value); }
      catch { feedback('حُفظت المهمة، لكن تعذر تحديث العرض. اضغطي تحديث البيانات قبل إضافة مهمة أخرى.', 'error'); return; }
      feedback('تم حفظ المهمة في قاعدة البيانات.', 'success');
    });
  });
  run(async () => { await loadAll(); feedback(''); });
})();
