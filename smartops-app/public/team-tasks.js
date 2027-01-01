'use strict';
(() => {
  const $ = id => document.getElementById(id);
  let current = null, allTasks = [], filter = 'all', busy = false, loaded = false;
  const node = (tag, className, value) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined) element.textContent = String(value);
    return element;
  };
  async function api(path, method = 'GET', body) {
    const res = await fetch(path, {
      method, credentials: 'same-origin',
      headers: {'Content-Type':'application/json','X-SmartOps-Request':'1'},
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const data = await res.json();
    if (res.status === 401) throw new Error('انتهت الجلسة. سجلي الدخول من جديد.');
    if (!res.ok) throw new Error(data.error || 'تعذر الاتصال بالتطبيق.');
    return data;
  }
  function message(text, type = '') {
    const el = $('feedback');
    el.textContent = text;
    el.className = 'feedback' + (type ? ' ' + type : '');
    el.hidden = !text;
  }
  function controls() {
    $('refresh').disabled = busy;
    document.querySelectorAll('[data-filter],#tasks button,#create-form input,#create-form select,#create-form button').forEach(el => {
      el.disabled = busy || !loaded;
    });
  }
  function renderTasks() {
    const list = $('tasks');
    list.replaceChildren();
    const visible = allTasks.filter(t => filter === 'all' || (filter === 'done' ? t.status === 'done' : t.status !== 'done'));
    $('count').textContent = loaded ? visible.length + ' مهمة' : '';
    if (!loaded) list.append(node('p','empty','لا تتوفر بيانات المهام. اضغطي تحديث.'));
    else if (!visible.length) list.append(node('p','empty', allTasks.length ? 'لا توجد مهام بهذه الحالة.' : 'لا توجد مهام لقسمك حالياً. يضيفها مسؤول المطعم.'));
    for (const task of visible) {
      const done = task.status === 'done';
      const card = node('div','task' + (done ? ' done' : ''));
      const info = node('div','task-text');
      info.append(node('span','badge' + (task.priority === 'high' ? ' high' : ''), task.priority === 'high' ? 'أولوية عالية' : 'أولوية عادية'));
      info.append(node('p','task-title',task.title));
      info.append(node('p','muted',[task.section, task.due_time ? 'الوقت: '+task.due_time : '', done ? 'مكتملة' : 'متبقية'].filter(Boolean).join(' · ')));
      const button = node('button', done ? 'done' : 'primary', done ? 'إعادة فتح' : 'إكمال');
      button.type = 'button';
      button.setAttribute('aria-label',(done ? 'إعادة فتح ' : 'إكمال ') + task.title);
      button.addEventListener('click', () => run(async () => {
        await api('/api/tasks/'+encodeURIComponent(task.id)+'/status','PATCH',{status:done?'pending':'done'});
        try { await load(); }
        catch { message('تم حفظ التغيير، لكن تعذر تحديث العرض. اضغطي تحديث.', 'error'); return; }
        message(done ? 'أعيد فتح المهمة.' : 'تم إكمال المهمة. يمكن للإدارة رؤية التحديث الآن.', 'success');
      }));
      card.append(info,button);
      list.append(card);
    }
    controls();
  }
  async function load() {
    try {
      const data = await api('/api/my-tasks');
      current = data.user; allTasks = data.tasks; loaded = true;
      $('context').textContent = [current.full_name,current.branch_name,current.section].filter(Boolean).join(' · ');
      $('page-heading').textContent = current.role === 'supervisor' ? 'لوحة مشرف القسم' : 'مهام القسم';
      $('supervisor-panel').hidden = current.role !== 'supervisor';
      $('all').textContent = data.totals.all;
      $('done').textContent = data.totals.done;
      $('pending').textContent = data.totals.all-data.totals.done;
      $('progress').max = data.totals.all || 1;
      $('progress').value = data.totals.done;
      $('progress-caption').textContent = data.totals.all ? Math.round(data.totals.done/data.totals.all*100)+'% من المهام مكتملة' : 'لا توجد مهام بعد';
      renderTasks();
    } catch (error) {
      loaded = false; allTasks = []; current = null;
      $('supervisor-panel').hidden = true;
      $('context').textContent = 'تعذر تحميل الحساب.';
      for (const id of ['all','done','pending']) $(id).textContent = '—';
      $('progress').value = 0; $('progress-caption').textContent = 'تعذر تحميل البيانات.';
      renderTasks();
      throw error;
    }
  }
  async function run(callback) {
    if (busy) return;
    busy = true; controls(); message('');
    try { await callback(); }
    catch (error) { message(error.message || 'تعذر إتمام العملية.', 'error'); }
    finally { busy = false; controls(); }
  }
  $('refresh').addEventListener('click',() => run(async () => { await load(); message('تم تحديث المهام.', 'success'); }));
  document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click',() => {
    filter = button.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.filter === filter)));
    renderTasks();
  }));
  $('create-form').addEventListener('submit',event => {
    event.preventDefault();
    if (!loaded || current?.role !== 'supervisor') return;
    run(async () => {
      await api('/api/tasks','POST',{title:$('title').value,section:current.section,priority:$('priority').value,due_time:$('due').value});
      event.target.reset();
      try { await load(); }
      catch { message('تم حفظ المهمة، لكن تعذر تحديث العرض. اضغطي تحديث.', 'error'); return; }
      message('تم حفظ المهمة لقسمك.', 'success');
    });
  });
  run(load);
})();
