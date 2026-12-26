// 用户确认授权后才能从本机导入。工程和组件只记文件指纹，不携带字体、文件名或路径。
const FontBank = (() => {
  const names = new Map();
  let pickerItem, storageError;
  const validId = id => typeof id === 'string' && /^[0-9a-f]{64}$/.test(id);
  function store(mode, run) {
    return new Promise((resolve,reject) => {
      const open = indexedDB.open('kebiao-studio-fonts',1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('names',{keyPath:'id'});
        open.result.createObjectStore('files');
      };
      open.onerror = () => reject(open.error);
      open.onblocked = () => { open.onsuccess = () => open.result.close(); reject(new Error()); };
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(['names','files'],mode);
          tx.onabort = () => reject(tx.error);
          const request = run(tx.objectStore('names'),tx.objectStore('files'));
          tx.oncomplete = () => resolve(request?.result);
        } catch (err) { reject(err); }
        finally { db.close(); }
      };
    }).catch(err => {
      throw new Error(err?.name === 'QuotaExceededError' ? '空间不足，字体未保存' : '本机字体存储不可用，请使用内置字体');
    });
  }
  async function init() {
    $('#fontFile').onchange = importFile;
    $('#fontFile').oncancel = () => { pickerItem = null; };
    if (!window.FontFace || !document.fonts || !window.crypto?.subtle) {
      storageError = '当前浏览器不支持本地字体，请使用内置字体'; return;
    }
    try {
      const records = await store('readonly',table => table.getAll());
      for (const {id,name} of records) if (validId(id) && typeof name === 'string') names.set(id,name);
    } catch (err) { storageError = err.message; }
  }
  async function decode(id,bytes) {
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 12 || bytes.byteLength > 24*1024*1024 ||
        ![0x00010000,0x4f54544f].includes(new DataView(bytes).getUint32(0))) throw new Error('请选择有效的 TTF 或 OTF 字体');
    try { return await new FontFace(`studio_${id}`,bytes).load(); }
    catch { throw new Error('字体无法读取，请检查文件或改用内置字体'); }
  }
  function register(id,font) {
    if (localFonts.has(id)) return;
    document.fonts.add(font); localFonts.set(id,font);
  }
  async function load(id) {
    if (localFonts.has(id)) return;
    if (!names.has(id)) throw new Error('请重新导入同一字体');
    const bytes = await store('readonly',(_,files) => files.get(id));
    register(id,await decode(id,bytes));
  }
  async function prepare(d) {
    // 不因缺失字体丢弃整个草稿。允许替换和重连，但缺字体时不生成错误的表盘。
    const ids = new Set([d.clock,d.date,d.week,...d.decor.flatMap(members)].map(o => o.fontId).filter(Boolean));
    for (const id of ids) {
      if (!names.has(id)) continue;
      try { await load(id); } catch (err) { tell(err.message,true); }
    }
  }
  function options(o) {
    const missing = o.fontId && !names.has(o.fontId) ? '<option disabled selected>缺少本机字体</option>' : '';
    return missing + [...names].map(([id,name]) => `<option value="local:${id}" ${o.fontId === id ? 'selected' : ''}>本机 · ${esc(name)}</option>`).join('');
  }
  function tools(o) {
    if (storageError) return `<p class="muted">${esc(storageError)}</p>`;
    return `<details id="fontTools"><summary>导入与管理本机字体</summary>
      <p class="muted" id="fontNotice">TTF / OTF，最多 24 MB。字体只存本机，换设备需重新导入。表盘只使用绘制后的图片。</p>
      <label class="choice" for="fontRights"><input id="fontRights" type="checkbox">我拥有该字体或已获准用于表盘</label>
      <div class="flex"><button id="importFont" aria-describedby="fontNotice" disabled>选择字体文件</button>
      ${names.has(o.fontId) ? '<button class="danger" id="removeFont">移除本机字体</button>' : ''}</div></details>`;
  }
  async function choose(id) {
    const item = editItem(), input = $('#fontFace');
    input.disabled = true;
    try {
      await load(id);
      if (item !== editItem() || !input.isConnected) return;
      prepareEdit().fontId = id; editChanged();
    } catch (err) { tell(err.message,true); }
    finally { if (input.isConnected) { showProperties(); $('#fontFace')?.focus({preventScroll:true}); } }
  }
  function pick() {
    if (!$('#fontRights')?.checked) return;
    pickerItem = editItem(); $('#fontFile').click();
  }
  async function importFile(e) {
    const file = e.target.files[0], item = pickerItem, rights = $('#fontRights');
    e.target.value = ''; pickerItem = null;
    if (!file || !item || item !== editItem() || !rights?.checked) return;
    rights.checked = false; $('#importFont').disabled = true;
    try {
      if (!/\.(ttf|otf)$/i.test(file.name) || file.size > 24*1024*1024) throw new Error('请选择 24 MB 以内的 TTF 或 OTF 文件');
      const bytes = await file.arrayBuffer(), digest = await crypto.subtle.digest('SHA-256',bytes);
      const id = Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
      const font = await decode(id,bytes), name = file.name.slice(0,-4).slice(0,64) || '我的字体';
      await store('readwrite',(table,files) => { table.put({id,name}); files.put(bytes,id); });
      names.set(id,name); register(id,font);
      if (item === editItem() && rights.isConnected) await choose(id);
      else { draw(); showProperties(); }
      tell('字体已保存到本机');
    } catch (err) { tell(err.message,true); }
  }
  async function remove(button) {
    const id = editItem().fontId;
    if (!button.dataset.confirm) {
      button.dataset.confirm = 'yes'; button.textContent = '确认移除';
      tell('所有工程都将失去此本机字体，移除后需重新导入。'); return;
    }
    try {
      await store('readwrite',(table,files) => { table.delete(id); files.delete(id); });
      if (localFonts.has(id)) document.fonts.delete(localFonts.get(id));
      names.delete(id); localFonts.delete(id); draw(); showProperties(); tell('已移除本机字体，请改选字体');
    } catch (err) { tell(err.message,true); }
  }
  return {init,validId,prepare,options,tools,choose,pick,remove};
})();
