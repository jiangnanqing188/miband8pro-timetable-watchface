// 多份手动保存的作品与单份自动草稿分离。作品编号、版本、名称均不写入导出工程。
const Projects = (() => {
  const gallery = $('#projectGallery'), grid = $('#projectGrid'), save = $('#projectSave');
  const manage = $('#projectManage'), remove = $('#projectDelete'), guard = $('#projectGuard');
  const conflict = '作品已更改或删除，请重新打开「我的表盘」，或另存为副本。';
  const unavailable = '无法访问我的表盘，请检查本机存储，或用「导出工程」备份。';
  let current, savedRaw, editing, asCopy;

  const batch = $('#batchDialog');
  const dialogs = [remove, manage, save, guard, batch, gallery, $('#paintGuard'), $('#paintDialog')];
  if (typeof window.KebiaoApp?.setProjectDialogOpen === 'function') {
    const watcher = new MutationObserver(() => window.KebiaoApp.setProjectDialogOpen(dialogs.some(d => d.open)));
    for (const dialog of dialogs) watcher.observe(dialog, {attributeFilter:['open']});
  }
  function back() {
    const top = dialogs.find(d => d.open);
    if (!top || top.hasAttribute('aria-busy')) return;
    if (top === $('#paintDialog')) $('#paintCancel').click();
    else top.close();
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
    if (raw.length > PROJECT_BYTES || new TextEncoder().encode(raw).length > PROJECT_BYTES) throw new Error('工程不能超过 8 MiB，请先减少图片或动图帧。');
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
          const write = action === 'write' || action === 'delete' || action === 'restore';
          const tx = db.transaction(['items','designs'], write ? 'readwrite' : 'readonly');
          const items = tx.objectStore('items'), designs = tx.objectStore('designs');
          let result, stale = false;
          tx.onabort = () => reject(stale ? new Error(conflict) : tx.error);
          tx.oncomplete = () => resolve(result?.result);
          if (action === 'list') { result = items.getAll(); return; }
          if (action === 'restore') {
            // 同一事务内只新增。任何一个主键冲突或超出空间都会撤销整批，不触碰原作。
            const all = items.getAll();
            all.onsuccess = () => {
              const used = new Set(all.result.filter(validMeta).map(item=>item.name));
              if (ref.some(({meta}) => used.has(meta.name))) { stale = true; tx.abort(); return; }
              for (const {meta,body} of ref) { items.add(meta); designs.add(body,meta.id); }
            };
            return;
          }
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
    $('#saveProject').setAttribute('aria-label', dirty ? '保存作品，有修改尚未保存' : '保存作品');
    $('#saveProject').title = dirty ? '有修改尚未存入我的表盘' : '保存到我的表盘';
    // 手动保存与草稿分开：草稿空间不足并不意味着已写入的命名作品丢失。
    const saved = current && !dirty;
    const label = saved ? '作品已保存' : !$('#warning').hidden ? '草稿未暂存' :
      saveTimer ? '修改未保存' : dirty ? '仅存草稿' : '';
    $('#status').textContent = label || '仅在本机处理';
    $('.status svg').toggleAttribute('hidden', !saved);
    $('#workState').textContent = label || (handles.inert ? '拖动平移' : '点表盘编辑');
  }
  // 大工程有时能存进作品库，却装不进自动草稿。仅当整张已保存时，才可用同一键原子换成精确版本的引用。
  const savedPrefix = 'kebiao-saved-v1:';
  function savedLink(item) { return savedPrefix + JSON.stringify(reference(item)); }
  function writeDraft(raw) {
    const dirty = raw !== savedRaw;
    const draft = current ? JSON.stringify({...state, _localProject:{...current, dirty}}) : raw;
    try { localStorage.setItem(STORAGE, draft); }
    catch (err) {
      if (err.name !== 'QuotaExceededError' || !current || dirty) throw err;
      localStorage.setItem(STORAGE, savedLink(current));
    }
  }
  async function restoreSaved(ref) {
    // WebView 首次执行脚本时可能尚未获准读文件。只有本地页面加载完成后才取这一份工程。
    const app = window.KebiaoApp;
    if (app?.isPageReady && !app.isPageReady()) {
      await new Promise((resolve, reject) => {
        const ready = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => {
          window.removeEventListener('kebiao-ready', ready);
          reject(new Error(unavailable));
        }, 3000);
        window.addEventListener('kebiao-ready', ready, {once:true});
      });
    }
    const raw = await store('read',ref);
    checkSize(raw);
    await restore(raw);
    return {...reference(ref), dirty:false};
  }
  async function restoreDraft(saved) {
    if (!saved.startsWith(savedPrefix)) return restore(saved);
    const ref = JSON.parse(saved.slice(savedPrefix.length));
    if (!validRef(ref)) throw new Error('作品引用无效');
    try { return await restoreSaved(ref); }
    catch {
      // 作品可能已在另一窗口变更。这里没有独立草稿要保护，不要因此禁用之后的自动暂存。
      tell('未能自动打开上次保存的版本。请到「我的表盘」查看最新作品或恢复备份。',true);
    }
  }
  function resume(ref) {
    if (validRef(ref)) {
      current = reference(ref);
      savedRaw = ref.dirty === false ? latest.raw : null;
    } else savedRaw = JSON.stringify(initial());
    mark();
  }
  function thumbnail(source = $('#pv')) {
    const c = canvas(154,220);
    ctxOf(c).drawImage(source,0,0,c.width,c.height);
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
    // 重核同名冲突时选择可能变成 0 项。只锁整个字段组，不能在结束时强制启用确认按钮。
    const controls = dialog === batch ? [$('#batchControls')] : dialog.querySelectorAll('button,input');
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
    $('#faceName').value = copy ? current.name.slice(0,27).replace(/[\uD800-\uDBFF]$/,'') + ' · 副本' :
      current?.name || templateNames[currentTemplate()] || $('#bgName').textContent;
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
      tell('已保存到「我的表盘」');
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
    refresh(); switchTab(imported ? 'widgets' : item ? 'wall' : 'templates');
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
      const {items:valid, skipped} = await savedItems();
      if (current && !valid.some(item => item.id === current.id && item.rev === current.rev)) {
        savedRaw = null; mark(true);
        $('#draftInfo').textContent = '已保存版本已更改或删除，可另存副本';
      }
      $('#projectCount').textContent = valid.length;
      $('#galleryStatus').textContent = skipped ? '部分作品信息无法读取，已跳过。' : valid.length ? '' : '还没有作品。点「保存当前」存下第一张表盘。';
      grid.replaceChildren(...valid.map(card));
    } catch (err) { $('#galleryStatus').textContent = ''; $('#galleryError').textContent = err.message; }
  }
  $('#openProjects').onclick = () => { $('#galleryReceipt').textContent = ''; gallery.showModal(); list(); };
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
    $('#deleteInfo').textContent = `「${editing.name}」将从我的表盘中永久删除。${current?.id === editing.id ? '当前画面会留在编辑器里，但关闭后可能无法找回。需要保留请先导出工程。' : ''}`;
    $('#deleteError').textContent = ''; remove.showModal();
  };
  $('#cancelDelete').onclick = () => remove.close();
  $('#confirmDelete').onclick = () => run(remove,'#deleteError',async () => {
    await store('delete',editing);
    if (current?.id === editing.id) { current = null; savedRaw = null; persist(); }
    // 大图移除后可能仍然无法暂存。只清除指向这次已删除版本的链接，不能碰另一窗口的草稿。
    try {
      if (localStorage.getItem(STORAGE) === savedLink(editing)) localStorage.setItem(STORAGE,'');
    } catch {
      warning('作品已删除，但无法核对本机草稿。请先导出仍需保留的修改。'); mark();
    }
    remove.close(); manage.close(); await list();
  });

  // 只在用户明确选择后导出已保存版本。备份不携带作品编号、版本、旧缩略图或草稿关联。
  const maxBatch = 20, maxArchive = 16*1024*1024;
  const batchRows = $('#batchRows'), all = $('#batchAll'), skip = $('#batchSkip'), confirm = $('#batchConfirm');
  let restoring, entries, existing;
  async function savedItems() {
    const items = await store('list');
    if (!Array.isArray(items)) throw new Error(unavailable);
    const valid = items.filter(validMeta).sort((a,b) => b.updated-a.updated);
    return {items:valid, skipped:items.length-valid.length};
  }
  function copyName(name, used) {
    if (!used.has(name)) return name;
    for (let i=1; ;i++) {
      const suffix = i === 1 ? '（副本）' : `（副本 ${i}）`;
      const candidate = name.slice(0,32-suffix.length).replace(/[\uD800-\uDBFF]$/,'') + suffix;
      if (!used.has(candidate)) return candidate;
    }
  }
  function selection() {
    const used = new Set(existing), chosen = [];
    let count = 0;
    for (const entry of entries) {
      const {input, hint, name} = entry;
      hint.textContent = '';
      if (!input.checked) continue;
      count++;
      if (restoring && used.has(name) && skip.checked) { hint.textContent = '同名，跳过'; continue; }
      const target = restoring ? copyName(name,used) : name;
      if (target !== name) hint.textContent = `另存为：${target}`;
      used.add(target); chosen.push({entry,target});
    }
    all.checked = count === entries.length; all.indeterminate = count > 0 && count < entries.length;
    $('#batchCount').textContent = `将${restoring ? '恢复' : '备份'} ${chosen.length} 张`;
    confirm.disabled = !chosen.length || chosen.length > maxBatch;
    $('#batchError').textContent = chosen.length > maxBatch ? `一次最多 ${maxBatch} 张，请分批备份。` : '';
    return chosen;
  }
  function populate() {
    for (const [i,entry] of entries.entries()) {
      const row = document.createElement('label');
      row.innerHTML = '<input type="checkbox"><img alt=""><span><strong></strong><small></small></span>';
      entry.input = row.querySelector('input'); entry.input.id = row.htmlFor = 'batchRow'+i;
      entry.input.checked = entries.length <= maxBatch;
      row.querySelector('strong').textContent = entry.name;
      row.querySelector('img').src = entry.thumb;
      entry.hint = row.querySelector('small');
      batchRows.appendChild(row);
    }
    $('#batchFields').hidden = false; $('#batchProgress').textContent = '';
    selection(); batchRows.scrollTop = 0;
  }
  // 缩略图由已经过校验的工程生成，不采用外部提供的图片或预览值。绘制同步执行，
  // 只借用缺少的图片，离开时归还；不能用 activate/restore 覆盖当前编辑状态或历史。
  function restoredThumb({cfg,loaded}) {
    const added = [];
    try {
      for (const [src,img] of loaded) if (!images.has(src)) { images.set(src,img); added.push(src); }
      return thumbnail(compose(cfg).preview);
    } finally { for (const src of added) images.delete(src); }
  }
  async function readBackup(file) {
    if (file.size > maxArchive) throw new Error('备份不能大于 16 MiB，请分批备份。');
    let backup;
    try { backup = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())); }
    catch { throw new Error('无法读取备份，请检查 JSON 文件是否完整。'); }
    if (backup?.format !== 'kebiao-studio-backup' || backup.version !== 1 || backup.deviceType !== 567 ||
        !Array.isArray(backup.projects) || !backup.projects.length || backup.projects.length > maxBatch) {
      throw new Error('请选择本工坊的手环 8 Pro 作品备份。单张工程请用顶栏「导入工程」。');
    }
    const result = [];
    for (const item of backup.projects) {
      const n = result.length+1;
      $('#batchProgress').textContent = `正在检查第 ${n} / ${backup.projects.length} 张…`;
      try {
        const name = item?.name;
        if (typeof name !== 'string' || !name.trim() || name.length > 32 || /[\x00-\x1f]/.test(name)) throw new Error('名称无效');
        if (!item.project?.design) throw new Error('缺少工程');
        const source = JSON.stringify(item.project); checkSize(source);
        const candidate = await readDesign(source);
        const raw = JSON.stringify(candidate.cfg); checkSize(raw);
        result.push({name:name.trim(),raw,thumb:restoredThumb(candidate)});
      } catch (err) { throw new Error(`第 ${n} 张无法恢复：${err.message}。未写入任何作品。`); }
    }
    return result;
  }
  async function beginBatch(file) {
    if (batch.open) return;
    batchRows.querySelectorAll('label').forEach(el => el.remove());
    restoring = !!file; entries = []; existing = []; skip.checked = false;
    $('#galleryReceipt').textContent = ''; $('#batchFields').hidden = true; $('#skipOption').hidden = !restoring;
    $('#batchTitle').textContent = restoring ? '恢复备份' : '批量备份';
    $('#batchInfo').textContent = restoring ? '只添加新作品，当前草稿不变。同名作品会另存为副本，也可以跳过。' :
      '只备份已保存的版本，不含未保存的修改和字体文件。备份中可能有私人照片、手绘底图和课表，请妥善保管。每批最多 20 张、16 MiB。';
    confirm.textContent = restoring ? '恢复所选' : '备份所选'; confirm.disabled = true;
    $('#batchProgress').textContent = '正在读取…'; batch.showModal();
    await run(batch,'#batchError',async () => {
      const {items,skipped} = await savedItems();
      if (skipped) $('#batchInfo').textContent += `有 ${skipped} 张本机作品信息异常，未列入。`;
      if (restoring) existing = items.map(item=>item.name);
      entries = restoring ? await readBackup(file) : items;
      if (!entries.length) throw new Error(skipped ? '没有可读取的作品。' : '还没有可备份的作品，请先保存表盘。');
      populate();
    });
    $('#batchProgress').textContent = '';
  }
  async function exportBatch(chosen) {
    const projects = [];
    let bytes = 0;
    for (const {entry} of chosen) {
      const raw = await store('read',entry); checkSize(raw);
      bytes += new TextEncoder().encode(raw).length;
      if (bytes > maxArchive) throw new Error('所选作品超过 16 MiB，请减少选择后分批备份。');
      const {cfg} = await readDesign(raw);
      projects.push({name:entry.name,project:cfg});
    }
    const data = new TextEncoder().encode(JSON.stringify({format:'kebiao-studio-backup', version:1, deviceType:567, projects}));
    if (data.length > maxArchive) throw new Error('备份超过 16 MiB，请减少选择后分批备份。');
    return download(data,'表盘作品备份.json','application/json') + `（${projects.length} 张）`;
  }
  async function restoreBatch(chosen) {
    existing = (await savedItems()).items.map(item=>item.name);
    const latest = selection();
    if (latest.length !== chosen.length || latest.some(({target,entry},i) => target !== chosen[i].target || entry !== chosen[i].entry)) {
      throw new Error('作品库有变化，请核对新名称再确认。');
    }
    const rows = chosen.map(({entry,target},i) => ({body:entry.raw,
      meta:{id:newId(),rev:1,name:target,updated:Date.now()-i,thumb:entry.thumb}}));
    if (!rows.every(({meta}) => validMeta(meta))) throw new Error('无法创建作品信息，未开始恢复。');
    const created = [];
    try {
      if (!window.KebiaoApp) await browserStore('restore',rows);
      else for (const {meta,body} of rows) {
        // 只用新编号且期望版本为 0，绝不使用备份内的 id 覆盖、删除本机作品。
        await store('write',{id:meta.id,rev:0},meta,body);
        created.push(meta);
      }
    } catch (err) {
      // 安卓每次写独立文件。某项失败只回收本轮创建且版本仍匹配的副本，不能误删其他窗口改过的记录。
      let kept = 0;
      for (const ref of created) {
        try { await store('delete',ref); } catch { kept++; }
      }
      await list();
      throw new Error(`恢复失败：${err.message}。${kept ? `有 ${kept} 张新增作品无法确认撤回，请检查列表。` : '本次没有留下新作品。'}`);
    }
    await list();
    return `已恢复 ${rows.length} 张作品，未覆盖原作。`;
  }
  $('#backupProjects').onclick = () => beginBatch();
  $('#restoreProjects').onclick = () => $('#restoreFile').click();
  $('#restoreFile').onchange = e => {
    const file = e.target.files[0]; e.target.value = '';
    if (file && gallery.open) beginBatch(file);
  };
  all.onchange = () => { for (const entry of entries) entry.input.checked = all.checked; selection(); };
  batchRows.onchange = skip.onchange = selection;
  $('#batchCancel').onclick = () => batch.close();
  batch.onclose = () => {
    if (batch.open) return;
    batchRows.querySelectorAll('label').forEach(el => el.remove()); entries = existing = null;
  };
  confirm.onclick = () => {
    const chosen = selection();
    if (confirm.disabled) return;
    run(batch,'#batchError',async () => {
      $('#batchProgress').textContent = restoring ? '正在恢复…' : '正在生成备份…';
      try {
        $('#galleryReceipt').textContent = await (restoring ? restoreBatch(chosen) : exportBatch(chosen));
        batch.close();
      } finally { $('#batchProgress').textContent = ''; }
    });
  };
  return {writeDraft, restoreDraft, mark, resume, importFile, back};
})();
