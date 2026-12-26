// 个人素材库与工程草稿分开保存。列表只读名称和缩略图，不加载整库照片和动图。
(() => {
  const library = $('#library'), list = $('#assetList'), status = $('#assetStatus');

  function transaction(mode, run) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('kebiao-studio-assets', 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('items', {keyPath:'id'});
        open.result.createObjectStore('payloads', {autoIncrement:true}).createIndex('size', 'size');
      };
      open.onerror = () => reject(open.error);
      open.onblocked = () => {
        open.onsuccess = () => open.result.close();
        reject(new Error());
      };
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(['items', 'payloads'], mode);
          tx.onabort = () => reject(tx.error);
          const request = run(tx.objectStore('items'), tx.objectStore('payloads'));
          tx.oncomplete = () => resolve(request?.result);
        } catch (err) { reject(err); }
        finally { db.close(); }
      };
    }).catch(err => {
      if (err?.name === 'QuotaExceededError') throw new Error('素材库空间不足，请清理本机存储后再试。');
      if (['NotFoundError','VersionError','ConstraintError'].includes(err?.name)) {
        throw new Error('素材库损坏或版本不兼容，未覆盖原记录。');
      }
      throw new Error('本机素材库不可用，请检查浏览器或应用的存储权限。');
    });
  }

  async function collect(isBackground) {
    const { name, kindLabel, thumb, payload } = collectAsset(isBackground);
    // 点击时即固定快照。对象键顺序不影响去重，帧和组件的数组顺序保留。
    const json = JSON.stringify(payload, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
    let added = false;
    await transaction('readwrite', (items, payloads) => {
      // 在同一写事务中查重和新增，多个页面同时收藏也只写一份。
      const match = payloads.index('size').openCursor(json.length);
      match.onsuccess = () => {
        const cursor = match.result;
        if (cursor) {
          if (cursor.value.json !== json) cursor.continue();
          return;
        }
        const insert = payloads.add({size:json.length, json});
        insert.onsuccess = () => {
          items.add({id:insert.result, name, kindLabel, thumb});
          added = true;
        };
      };
    });
    await refresh();
    return added ? '已收藏到我的素材库' : '这份素材已收藏，无需重复添加';
  }

  async function use(id) {
    const record = await transaction('readonly', (_, payloads) => payloads.get(id));
    let payload;
    try { payload = JSON.parse(record?.json); }
    catch { throw new Error('素材内容缺失或损坏，无法应用。'); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('素材格式损坏，无法应用。');
    await applyAsset(payload);
    return '已应用素材';
  }

  async function action(button, run) {
    if (button.disabled) return;
    button.disabled = true;
    try { tell(await run()); }
    catch (err) { tell(err.message, true); }
    finally { button.disabled = false; }
  }

  function node(tag, cls, text = '') {
    const el = document.createElement(tag);
    el.className = cls; el.textContent = text;
    if (tag === 'button') el.type = 'button';
    return el;
  }

  function row({id, name, kindLabel, thumb}) {
    const el = node('div', 'assetRow'), apply = node('button', 'assetUse');
    const info = node('span', 'assetInfo');
    if (typeof name !== 'string' || typeof kindLabel !== 'string') {
      name = '素材记录损坏'; kindLabel = '无法应用'; apply.disabled = true;
    }
    if (typeof thumb === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(thumb)) {
      const img = node('img', 'assetThumb');
      img.alt = ''; img.src = thumb; apply.append(img);
    }
    info.append(node('strong', 'assetTitle', name), node('small', 'assetKind', kindLabel));
    apply.append(info);
    apply.onclick = () => action(apply, () => use(id));

    const remove = node('button', 'assetRemove danger'), cancel = node('button', 'assetCancel', '取消');
    function asking(yes) {
      cancel.hidden = !yes;
      remove.textContent = yes ? '确认删除' : '删除';
      remove.setAttribute('aria-label', `${remove.textContent}「${name}」`);
    }
    asking(false);
    cancel.onclick = () => { asking(false); remove.focus(); };
    remove.onclick = () => {
      if (cancel.hidden) { asking(true); cancel.focus(); return; }
      asking(false);
      action(remove, async () => {
        await transaction('readwrite', (items, payloads) => { items.delete(id); payloads.delete(id); });
        await refresh();
        return '已从素材库删除';
      });
    };
    el.append(apply, remove, cancel);
    return el;
  }

  async function refresh() {
    const expanded = library.open;
    try {
      const data = await transaction('readonly', items => expanded ? items.getAll() : items.count());
      $('#assetCount').textContent = expanded ? data.length : data;
      if (expanded && library.open) {
        list.replaceChildren(...data.reverse().map(row));
        status.textContent = data.length ? '' : '还没有素材，可以先收藏组件或背景。';
      }
    } catch (err) {
      $('#assetCount').textContent = '—';
      status.textContent = err.message;
    }
  }

  $('#collectPart').onclick = e => action(e.currentTarget, () => collect(false));
  $('#collectBg').onclick = e => action(e.currentTarget, () => collect(true));
  library.addEventListener('toggle', () => library.open ? refresh() : list.replaceChildren());
  refresh();
})();
