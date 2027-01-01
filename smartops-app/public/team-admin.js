'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const roleNames = {staff:'موظف',supervisor:'مشرف قسم',branch_manager:'مدير فرع'};
  const roleHints = {staff:'مهام الفرع والقسم المحددين.',supervisor:'إنشاء ومتابعة مهام القسم المحدد.',branch_manager:'متابعة الفرع وإدارة موظفيه ومشرفيه.'};
  let data = null, busy = false, resetTarget = null;
  const node = (tag, className, value) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined) element.textContent = String(value);
    return element;
  };
  async function api(path, method = 'GET', body) {
    const res = await fetch(path, {method, credentials:'same-origin',
      headers:{'Content-Type':'application/json','X-SmartOps-Request':'1'},
      ...(body === undefined ? {} : {body:JSON.stringify(body)})});
    const result = await res.json();
    if (res.status === 401) throw new Error('انتهت جلسة الدخول. سجلي الدخول مجدداً.');
    if (!res.ok) throw new Error(result.error || 'تعذر إتمام الطلب.');
    return result;
  }
  function feedback(text, type = '') {
    const el = $('feedback'); el.textContent = text;
    el.className = 'feedback' + (type ? ' '+type : '');
    el.hidden = !text;
  }
  function controls() {
    $('refresh').disabled = busy;
    const allowed = !!data && data.branches.length > 0 && data.roles.length > 0;
    $('create-form').querySelectorAll('input,select,button').forEach(el=>{el.disabled = busy || !allowed;});
    document.querySelectorAll('#accounts button,#search,#branch-filter,#status-filter').forEach(el=>{el.disabled=busy || !data;});
    $('reset-submit').disabled=busy;
    $('reset-cancel').disabled=busy;
    $('reset-password').disabled=busy;
  }
  function option(value, text) {
    const el = node('option','',text); el.value=String(value); return el;
  }
  function selectOptions(select, options, previous) {
    select.replaceChildren(...options);
    if ([...select.options].some(o=>o.value===previous)) select.value=previous;
  }
  function renderOptions() {
    selectOptions($('branch'),data.branches.map(b=>option(b.id,b.name)), $('branch').value);
    selectOptions($('role'),data.roles.map(r=>option(r,roleNames[r] || r)), $('role').value);
    selectOptions($('branch-filter'),[option('','كل الفروع المتاحة'), ...data.branches.map(b=>option(b.id,b.name))], $('branch-filter').value);
    $('role-hint').textContent=roleHints[$('role').value] || '';
    if (!data.branches.length) $('branch').append(option('','لا يوجد فرع نشط'));
    const sections = new Set(['المطبخ','الصالة','الاستقبال','الباريستا','الإدارة', ...data.users.map(u=>u.section).filter(Boolean)]);
    $('section-options').replaceChildren(...[...sections].map(s=>option(s,s)));
  }
  function renderAccounts() {
    const list=$('accounts');list.replaceChildren();
    if(!data){$('count').textContent='—';list.append(node('p','empty','تعذر تحميل الحسابات. اضغطي تحديث الفريق.'));controls();return;}
    const search=$('search').value.trim().toLowerCase(), branch=$('branch-filter').value, status=$('status-filter').value;
    const users=data.users.filter(u=>(!branch || String(u.branch_id)===branch) &&
      (!status || (status==='reset'?u.needs_reset:status==='active'?u.active:!u.active)) &&
      (!search || [u.full_name,u.employee_code,u.section,u.branch_name].some(v=>String(v ?? '').toLowerCase().includes(search))));
    $('count').textContent=users.length+' حساب معروض · '+data.users.filter(u=>u.active && !u.needs_reset).length+' حساب جاهز للدخول';
    if(!users.length)list.append(node('p','empty',data.users.length?'لا توجد نتائج مطابقة.':'لم تضيفي أي موظف بعد.'));
    for(const u of users) {
      const card=node('div','account'), header=node('div','row'), identity=node('div');
      identity.append(node('p','name',u.full_name),node('p','muted',u.employee_code+' · '+u.branch_name+' · '+u.section));
      const labels=node('div','row');
      labels.append(node('span','tag',roleNames[u.role]||u.role),node('span','tag '+(u.needs_reset?'reset':u.active?'active':'inactive'),u.needs_reset?'يحتاج كلمة مرور':u.active?'نشط':'موقوف'));
      header.append(identity,labels);
      const actions=node('div','account-actions');
      const state=node('button',u.active?'danger':'',u.active?'إيقاف الحساب':'تفعيل الحساب');
      state.type='button';state.setAttribute('aria-label',(u.active?'إيقاف حساب ':'تفعيل حساب ')+u.full_name);
      state.addEventListener('click',()=>{
        if(!window.confirm(u.active?'إيقاف هذا الحساب وإنهاء جلسات دخوله؟':'تفعيل الحساب بكلمة المرور الحالية؟'))return;
        run(async()=>{
          await api('/api/team/'+encodeURIComponent(u.id)+'/status','PATCH',{active:!u.active});
          try{await load();}catch{feedback('حُفظ تغيير الحساب، لكن تعذر تحديث القائمة. اضغطي تحديث الفريق.','error');return;}
          feedback(u.active?'تم إيقاف الحساب.':'تم تفعيل الحساب.','success');
        });
      });
      const reset=node('button','','تعيين كلمة مرور');
      reset.type='button';reset.setAttribute('aria-label','تعيين كلمة مرور لـ '+u.full_name);
      reset.addEventListener('click',()=>{
        resetTarget=u.id;
        $('reset-user').textContent=u.full_name+' · '+u.employee_code;
        $('reset-form').reset();
        $('reset-error').hidden=true;
        $('reset-dialog').showModal();
      });
      actions.append(state,reset); card.append(header,actions);list.append(card);
    }
    controls();
  }
  async function load() {
    try{data=await api('/api/team');renderOptions();renderAccounts();}
    catch(error){data=null;renderAccounts();throw error;}
  }
  async function run(callback) {
    if(busy)return;
    busy=true;controls();feedback('');
    try{await callback();}catch(error){feedback(error.message||'تعذر إتمام العملية.','error');}
    finally{busy=false;controls();}
  }
  $('refresh').addEventListener('click',()=>run(async()=>{await load();feedback('تم تحديث الفريق.','success');}));
  $('search').addEventListener('input',renderAccounts);
  $('branch-filter').addEventListener('change',renderAccounts);
  $('status-filter').addEventListener('change',renderAccounts);
  $('role').addEventListener('change',()=>{$('role-hint').textContent=roleHints[$('role').value]||'';});
  $('create-form').addEventListener('submit',event=>{
    event.preventDefault(); if(!data)return;
    run(async()=>{
      const branch=$('branch').value, role=$('role').value;
      const result=await api('/api/team','POST',{full_name:$('full-name').value,employee_code:$('employee-code').value,
        branch_id:Number(branch),section:$('section').value,role,password:$('password').value});
      // The initial password stays only in the input; clear it after successful saving.
      $('create-form').reset();
      $('branch').value=branch;$('role').value=role;
      try{await load();}catch{feedback('أُنشئ الحساب '+result.user.employee_code+'، لكن تعذر تحديث القائمة. اضغطي تحديث الفريق.','error');return;}
      feedback('أُنشئ حساب '+result.user.employee_code+' بنجاح.','success');
    });
  });
  $('reset-cancel').addEventListener('click',()=>{$('reset-dialog').close();});
  $('reset-dialog').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  $('reset-dialog').addEventListener('close',()=>{$('reset-form').reset();resetTarget=null;$('reset-error').hidden=true;});
  $('reset-form').addEventListener('submit',event=>{
    event.preventDefault(); if(busy||resetTarget===null)return;
    busy=true;controls();$('reset-error').hidden=true;
    (async()=>{
      try{
        await api('/api/team/'+encodeURIComponent(resetTarget)+'/reset-password','POST',{password:$('reset-password').value});
        $('reset-dialog').close();
        try{await load();}catch{feedback('تم تعيين كلمة المرور، لكن تعذر تحديث القائمة.','error');return;}
        feedback('تم تعيين كلمة المرور وإنهاء جلسات الدخول السابقة.','success');
      }catch(error){$('reset-error').textContent=error.message;$('reset-error').hidden=false;}
      finally{busy=false;controls();}
    })();
  });
  run(load);
})();
