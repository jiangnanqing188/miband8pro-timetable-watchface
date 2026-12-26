// 多份手动保存的作品与单份自动草稿分离。作品编号、版本、名称均不写入导出工程。
const Projects = (() => {
  const gallery = $('#projectGallery'), grid = $('#projectGrid'), save = $('#projectSave');
  const manage = $('#projectManage'), remove = $('#projectDelete'), guard = $('#projectGuard');
  const conflict = '作品已更改或删除，请重新打开「我的表盘」，或另存为副本。';
  const unavailable = '无法访问我的表盘，请检查本机存储，或用「导出工程」备份。';
  const maxBytes = 8 * 1024 * 1024;
  let current, savedRaw, editing, asCopy;

  const dialogs = [remove, manage, save, guard, gallery, $('#paintDialog')];
  if (typeof window.KebiaoApp?.setProjectDialogOpen === 'function') {
    const watcher = new MutationObserver(() => window.KebiaoApp.setProjectDialogOpen(dialogs.some(d => d.open)));
    for (const dialog of dialogs) watcher.observe(dialog, {attributeFilter:['open']});
  }
  function back() {
    const top = dialogs.find(d => d.open);
    if (top && !top.hasAttribute('aria-busy')) top.close();
  }

  function validRef(item) {
    return item && typeof item.id === 'string' && /^[a-f0-9]{32}$/.test(item.id) &&
      Number.isInteger(item.rev) && item.rev > 0 && item.rev <= 2147483647 &&
      typeof item.name === 'string' && item.name.trim() && item.name.length <= 32 && !/[\x00-\x1f]/.test(item.name);
  }
  function validMeta(item) {
    return validRef(item) && Number.isSafeInteger(item.updated) && item.updated > 0 && item.updated <= 8640000000000000 &&
      typeof item.thumb === 'string' && item.thumb.length <= 128*1024 && /^data:image\/jpeg;base64,[a-z0-9+/]+=*$/i.test(item.thumb);
  }
  function checkSize(raw) {
    if (!raw || typeof raw !== 'string') throw new Error('作品内容缺失，未替换当前表盘。');
    if (raw.length > maxBytes || new TextEncoder().encode(raw).length > maxBytes) throw new Error('工程不能超过 8 MB，请先减少图片或动图帧。');
  }

  // 浏览器列表只取摘要。查版本和写入在同一事务中，另一标签页的旧草稿不能覆盖新版。
  function browserStore(action, ref, next, raw) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('kebiao-studio-projects', 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('items', {keyPath:'id'});
        open.result.createObjectStore('designs');
      };
      open.onerror = () => reject(open.error);
      open.onblocked = () => { open.onsuccess = () => open.result.close(); reject(new Error(unavailable)); };
      open.onsuccess = () => {
        const db = open.result;
        try {
          const write = action === 'write' || action === 'delete';
          const tx = db.transaction(['items','designs'], write ? 'readwrite' : 'readonly');
          const items = tx.objectStore('items'), designs = tx.objectStore('designs');
          let result, stale = false;
          tx.onabort = () => reject(stale ? new Error(conflict) : tx.error);
          tx.oncomplete = () => resolve(result?.result);
          if (action === 'list') { result = items.getAll(); return; }
          const get = items.get(ref.id);
          get.onsuccess = () => {
            const old = get.result;
            if (ref.rev === 0 ? old !== undefined : !validMeta(old) || old.rev !== ref.rev) {
              stale = true; tx.abort(); return;
            }
            if (action === 'read') result = designs.get(ref.id);
            else if (action === 'delete') { items.delete(ref.id); designs.delete(ref.id); }
            else {
              items.put(next);
              if (ref.rev === 0) designs.add(raw, ref.id);
              else designs.put(raw, ref.id);
            }
          };
        } catch (err) { reject(err); }
        finally { db.close(); }
      };
    }).catch(err => {
      if (err?.message === conflict) throw err;
      if (err?.name === 'QuotaExceededError') throw new Error('本机空间不足，未保存。请清理空间或导出工程。');
      throw new Error(unavailable);
    });
  }

  async function store(action, ref, next, raw) {
    // WebView 使用 App 私有目录；原生失败时不可悄悄换到另一个库。
    const app = window.KebiaoApp;
    if (!app) return browserStore(action, ref, next, raw);
    let reply;
    try {
      if (action === 'list') reply = app.listProjects();
      else if (action === 'read') reply = app.readProject(ref.id, ref.rev);
      else if (action === 'write') reply = app.writeProject(ref.id, ref.rev, JSON.stringify(next), raw);
      else reply = app.deleteProject(ref.id, ref.rev);
    } catch { throw new Error(unavailable); }
    if (typeof reply !== 'string' || !reply.startsWith('OK:')) {
      throw new Error(typeof reply === 'string' && reply.startsWith('ERR:') ? reply.slice(4) : unavailable);
    }
    if (action !== 'list') return reply.slice(3);
    try { return JSON.parse(reply.slice(3)); }
    catch { throw new Error(unavailable); }
  }

  function reference({id, rev, name}) { return {id, rev, name}; }
  function modified() { return invalidEdit || !!saveTimer || latest.raw !== savedRaw; }
  function mark(dirty = modified()) {
    $('.model').textContent = current?.name || '小米手环 8 Pro';
    $('.model').title = current ? `小米手环 8 Pro · ${current.name}` : '';
    $('#saveProject').classList.toggle('modified', dirty);
    $('#saveProject').setAttribute('aria-label', dirty ? '保存，有修改尚未保存' : '保存');
    $('#saveProject').title = dirty ? '有修改尚未存入我的表盘' : '保存到我的表盘';
  }
  function draft(raw) {
    // 绑定与草稿一次写入，避免配额不足时将旧画面关联到新作品。
    return current ? JSON.stringify({...state, _localProject:{...current, dirty:raw !== savedRaw}}) : raw;
  }
  function resume(ref) {
    if (validRef(ref)) {
      current = reference(ref);
      savedRaw = ref.dirty === false ? latest.raw : null;
    } else savedRaw = JSON.stringify(initial());
    mark();
  }
  function thumbnail() {
    const c = canvas(154,220);
    ctxOf(c).drawImage($('#pv'),0,0,c.width,c.height);
    return c.toDataURL('image/jpeg',.86);
  }
  function newId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
  }
  async function write(ref, name, thumb, raw) {
    checkSize(raw);
    const next = {id:ref.id, rev:ref.rev+1, name, updated:Date.now(), thumb};
    if (!validMeta(next)) throw new Error('请检查表盘名称和缩略图。');
    await store('write', ref, next, raw);
    return reference(next);
  }

  // 确认框每次只消费本次结果，Esc / 返回不会复用上一次的选择。
  function ask(dialog) {
    return new Promise(resolve => {
      dialog.returnValue = '';
      dialog.onclose = () => resolve(dialog.returnValue);
      dialog.showModal();
    });
  }
  async function run(dialog, error, action) {
    if (dialog.hasAttribute('aria-busy')) return;
    dialog.setAttribute('aria-busy','true');
    dialog.oncancel = e => e.preventDefault();
    const controls = dialog.querySelectorAll('button,input');
    controls.forEach(el => el.disabled = true);
    $(error).textContent = '';
    try { await action(); }
    catch (err) { $(error).textContent = err.message; }
    finally {
      controls.forEach(el => el.disabled = false);
      dialog.removeAttribute('aria-busy'); dialog.oncancel = null;
    }
  }
  function saveMode(copy) {
    asCopy = copy;
    const update = current && !copy;
    $('#saveTitle').textContent = copy ? '另存为副本' : update ? '更新表盘' : '保存表盘';
    $('#saveInfo').textContent = copy ? '原作品不变，接下来编辑副本。' : update ? `将更新「${current.name}」的已保存版本。` : '保存在本机的「我的表盘」中。';
    $('#confirmSave').textContent = update ? '更新' : '保存';
    $('#saveAsCopy').hidden = !update;
    $('#saveError').textContent = '';
    $('#faceName').value = copy ? current.name.slice(0,27).replace(/[\uD800-\uDBFF]$/,'') + ' · 副本' : current?.name || $('#bgName').textContent;
  }
  async function saveCurrent() {
    if (saveTimer) persist();
    if (invalidEdit) {
      if (gallery.open) gallery.close();
      tell($('#warning').textContent, true); return false;
    }
    saveMode(false); $('#saveThumb').src = thumbnail();
    const answer = ask(save); $('#faceName').select();
    return await answer === 'saved';
  }
  $('#cancelSave').onclick = () => save.close();
  $('#saveAsCopy').onclick = () => { saveMode(true); $('#faceName').select(); };
  $('#saveForm').onsubmit = e => {
    e.preventDefault();
    run(save, '#saveError', async () => {
      Timetable.validate(state); checkDesign(state.design);
      const ref = current && !asCopy ? current : {id:newId(), rev:0};
      const raw = JSON.stringify(state);
      current = await write(ref, $('#faceName').value.trim(), thumbnail(), raw);
      savedRaw = raw; persist(); save.close('saved');
      tell(`已保存到我的表盘：${current.name}`);
    });
  };
  $('#saveProject').onclick = saveCurrent;
  $('#draftSave').onclick = async () => { if (await saveCurrent()) gallery.close(); };

  async function maySwitch(action) {
    if (saveTimer) persist();
    if (!modified() && !blockedSave) return true;
    $('#guardMessage').textContent = blockedSave ? `${action}将替换无法读取的本机草稿。` :
      `${action}会替换当前草稿。${current ? `「${current.name}」的修改还没有存入作品库。` : '当前表盘还没有保存。'}`;
    const choice = await ask(guard);
    if (choice === 'cancel' && gallery.open) gallery.close();
    if (choice === 'save') return await saveCurrent() && !modified();
    return choice === 'discard';
  }
  function activate(candidate, item, imported = false) {
    // 只在候选工程和全部图片校验完成后，整体替换编辑器；撤销不能串到另一张表盘。
    applyDesign(candidate);
    current = item && reference(item);
    latest = null; past.length = future.length = 0;
    drag = null; viewZoom.value = '1'; viewZoom.onchange();
    refresh(); switchTab(imported ? 'widgets' : 'wall');
    savedRaw = imported ? null : JSON.stringify(state);
    persist();
    if (gallery.open) gallery.close();
    window.scrollTo(0,0);
  }
  async function importFile(file) {
    document.body.inert = true;
    let candidate;
    try { candidate = await readDesign(await file.text()); }
    finally { document.body.inert = false; }
    if (!await maySwitch('导入工程')) return;
    // 文件可能来自别人，只使用编辑数据，绝不信任其中的本机绑定。
    activate(candidate, null, true);
    tell(`已导入工程，包含 ${state.courses.length} 门课`);
  }
  async function openProject(item) {
    const updating = current?.id === item.id && current.rev === item.rev;
    if (!await maySwitch(`打开「${item.name}」`)) return;
    // 点回正在编辑的作品并选择「保存后继续」时，刚保存的版本已取代卡片的旧版本。
    if (updating && current?.id === item.id && current.rev !== item.rev) { gallery.close(); return; }
    await run(gallery, '#galleryError', async () => {
      const before = JSON.stringify(state);
      const raw = await store('read',item);
      checkSize(raw);
      const candidate = await readDesign(raw);
      if (before !== JSON.stringify(state)) throw new Error('当前草稿有新修改，请重新选择表盘。');
      activate(candidate, item);
      tell(`已打开：${item.name}`);
    });
  }
  $('#newProject').onclick = async () => {
    if (await maySwitch('新建表盘')) activate({cfg:initial(),loaded:new Map()}, null);
  };

  function card(item) {
    const row = document.createElement('div'); row.className = 'projectCard';
    row.innerHTML = `<button class="projectOpen"><span class="projectImage"><img loading="lazy" alt=""></span>
      <span class="projectName"></span><small></small></button><button class="projectManage">${icon('moreIcon')}</button>`;
    const open = row.querySelector('.projectOpen'), more = row.querySelector('.projectManage');
    row.querySelector('img').src = item.thumb;
    row.querySelector('.projectName').textContent = item.name;
    const {date:d,hour,minute} = beijingNow(item.updated);
    const day = `${pad(d.getMonth()+1)}/${pad(d.getDate())}`, time = `${pad(hour)}:${pad(minute)}`;
    row.querySelector('small').textContent = d.getFullYear() === beijingNow().date.getFullYear() ? `${day} ${time}` : `${d.getFullYear()}/${day}`;
    row.querySelector('small').title = `${d.getFullYear()}/${day} ${time}（北京时间）`;
    if (current?.id === item.id) open.setAttribute('aria-current','true');
    open.setAttribute('aria-label',`打开 ${item.name}`); open.onclick = () => openProject(item);
    more.setAttribute('aria-label',`管理 ${item.name}`); more.title = '改名或删除';
    more.onclick = () => {
      editing = item; $('#manageThumb').src = item.thumb; $('#manageName').value = item.name;
      $('#manageError').textContent = ''; manage.showModal(); $('#manageName').select();
    };
    return row;
  }
  async function list() {
    $('#draftThumb').src = thumbnail();
    $('#draftTitle').textContent = current?.name || '当前草稿';
    $('#draftInfo').textContent = invalidEdit ? '预览暂停，请检查输入' : modified() ? '有修改尚未保存' : current ? '已保存到我的表盘' : '正在编辑';
    grid.replaceChildren(); $('#projectCount').textContent = '';
    $('#galleryError').textContent = ''; $('#galleryStatus').textContent = '正在读取…';
    try {
      const items = await store('list');
      if (!Array.isArray(items)) throw new Error(unavailable);
      const valid = items.filter(validMeta).sort((a,b) => b.updated - a.updated);
      if (current && !valid.some(item => item.id === current.id && item.rev === current.rev)) {
        $('#draftInfo').textContent = '已保存版本已更改或删除，可另存副本';
      }
      $('#projectCount').textContent = valid.length;
      $('#galleryStatus').textContent = valid.length !== items.length ? '部分作品信息无法读取，已跳过。' : valid.length ? '' : '还没有作品。点「保存当前」存下第一张表盘。';
      grid.replaceChildren(...valid.map(card));
    } catch (err) { $('#galleryStatus').textContent = ''; $('#galleryError').textContent = err.message; }
  }
  $('#openProjects').onclick = () => { gallery.showModal(); list(); };
  $('#galleryClose').onclick = () => gallery.close();
  gallery.onclose = () => { grid.replaceChildren(); editing = null; };
  $('#cancelManage').onclick = () => manage.close();
  $('#manageForm').onsubmit = e => {
    e.preventDefault();
    run(manage,'#manageError',async () => {
      const name = $('#manageName').value.trim();
      if (name === editing.name) { manage.close(); return; }
      const raw = await store('read',editing);
      const changed = await write(editing, name, editing.thumb, raw);
      if (current?.id === editing.id && current.rev === editing.rev) { current = changed; persist(); }
      manage.close(); await list();
    });
  };
  $('#deleteProject').onclick = () => {
    $('#deleteInfo').textContent = `「${editing.name}」将从我的表盘中永久删除。${current?.id === editing.id ? '当前画面仍保留为草稿。' : ''}`;
    $('#deleteError').textContent = ''; remove.showModal();
  };
  $('#cancelDelete').onclick = () => remove.close();
  $('#confirmDelete').onclick = () => run(remove,'#deleteError',async () => {
    await store('delete',editing);
    if (current?.id === editing.id) { current = null; savedRaw = null; persist(); }
    remove.close(); manage.close(); await list();
  });
  return {draft, mark, resume, importFile, back};
})();
