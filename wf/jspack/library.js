// 个人素材库与工程草稿分开保存。列表只读元数据和缩略图，不加载整库照片和动图。
(() => {
  const library = $('#library'), list = $('#assetList'), status = $('#assetStatus');
  const tools = $('#assetTools'), all = '全部分类', none = '未分类', create = '新建分类';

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
    // 新收藏默认未分类，避免刚收藏的素材被当前筛选隐藏。
    if (added && filter.value) filter.value = all;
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

  function field(parent, title, tag, key) {
    const label = node('label', 'field', title), control = node(tag, key);
    label.htmlFor = control.id = control.name = key;
    label.append(control); parent.append(label);
    return control;
  }

  // 分类随素材保存，旧记录没有这个字段。最后一项移出后，空分类自然消失。
  function categoryOf(item) {
    return typeof item.category === 'string' ? item.category.trim() : '';
  }

  function options(categories) {
    return [new Option(none, ''), ...categories.map(c => new Option(c, c))];
  }

  async function update(item, name, category) {
    let saved = false;
    await transaction('readwrite', items => {
      const read = items.get(item.id);
      read.onsuccess = () => {
        // 同一事务内核对原记录，避免复活已删除的素材或覆盖另一页面的编辑。
        const current = read.result;
        if (!current || current.name !== item.name || categoryOf(current) !== categoryOf(item)) return;
        items.put({...current, name, category});
        saved = true;
      };
    });
    await refresh();
    if (library.open) (document.getElementById('assetEdit' + item.id) || filter).focus({preventScroll:true});
    if (!saved) throw new Error('素材已被修改或删除，请核对列表后重试。');
    return category === categoryOf(item) ? '已保存素材名称' : `素材已移至「${category || none}」`;
  }

  function editor(item, categories) {
    const form = node('form', 'assetEditor');
    form.setAttribute('aria-label', '编辑素材');
    form.autocomplete = 'off';
    const name = field(form, '素材名称（必填，最多 48 字）', 'input', 'assetName');
    name.value = item.name; name.maxLength = 48;
    const category = field(form, '分类', 'select', 'assetCategory');
    category.append(...options(categories), new Option(create, create));
    category.value = categoryOf(item);
    const fresh = field(form, '新分类名称（必填，最多 20 字）', 'input', 'assetNewCategory');
    fresh.maxLength = 20;
    category.onchange = () => { fresh.parentElement.hidden = fresh.disabled = category.value !== create; };
    category.onchange();
    for (const input of [name, fresh]) {
      input.required = true;
      input.oninput = () => { input.setCustomValidity(''); input.removeAttribute('aria-invalid'); };
    }
    const actions = node('div', 'assetActions'), save = node('button', 'assetSave', '保存');
    const cancel = node('button', 'assetEditCancel', '取消');
    save.type = 'submit'; cancel.type = 'reset';
    actions.append(save, cancel); form.append(actions);
    function invalid(input, message) {
      input.setCustomValidity(message); input.setAttribute('aria-invalid', 'true'); input.reportValidity();
    }
    form.onsubmit = async e => {
      e.preventDefault();
      const title = name.value.trim(), target = category.value === create ? fresh.value.trim() : category.value;
      if (!title || title.length > name.maxLength) return invalid(name, '请输入 1 至 48 字的素材名称。');
      if (category.value === create) {
        if (!target || target.length > fresh.maxLength) return invalid(fresh, '请输入 1 至 20 字的分类名称。');
        if ([all, none, create].includes(target)) return invalid(fresh, '这是系统选项，请换一个分类名称。');
      }
      form.inert = true;
      await action(save, () => update(item, title, target));
      form.inert = false;
    };
    return form;
  }

  function row(item, categories) {
    let {id, name, kindLabel, thumb} = item;
    const el = node('div', 'assetRow'), apply = node('button', 'assetUse');
    const info = node('span', 'assetInfo');
    if (typeof name !== 'string' || typeof kindLabel !== 'string') {
      name = '素材记录损坏'; kindLabel = '无法应用'; apply.disabled = true;
    }
    if (typeof thumb === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(thumb)) {
      const img = node('img', 'assetThumb');
      img.alt = ''; img.src = thumb; apply.append(img);
    }
    info.append(node('strong', 'assetTitle', name), node('small', 'assetKind', `${kindLabel} · ${categoryOf(item) || none}`));
    apply.append(info);
    apply.onclick = () => action(apply, () => use(id));

    const edit = node('button', 'assetEdit', '编辑');
    edit.id = 'assetEdit' + id; edit.disabled = apply.disabled;
    edit.setAttribute('aria-label', `编辑「${name}」`);
    edit.onclick = () => {
      list.querySelector('.assetEditor')?.reset();
      const form = editor(item, categories);
      form.onreset = () => { el.replaceChildren(apply, edit, remove, cancel); edit.focus({preventScroll:true}); };
      el.replaceChildren(form);
      form.elements.assetName.focus();
    };
    const remove = node('button', 'assetRemove danger'), cancel = node('button', 'assetCancel', '取消');
    function asking(yes) {
      edit.hidden = yes;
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
    el.append(apply, edit, remove, cancel);
    return el;
  }

  const filters = node('search', 'assetFilters');
  const filter = field(filters, '按分类筛选', 'select', 'assetFilter');
  filter.setAttribute('aria-controls', 'assetList');
  tools.append(filters);

  function show(data) {
    const categories = [...new Set(data.map(categoryOf).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'zh-CN'));
    const previous = filter.selectedIndex < 0 ? all : filter.value;
    filter.replaceChildren(new Option(all, all), ...options(categories));
    filter.value = previous === '' || categories.includes(previous) ? previous : all;
    tools.hidden = !data.length;
    filter.onchange = () => {
      const visible = filter.value === all ? data : data.filter(item => categoryOf(item) === filter.value);
      list.replaceChildren(...visible.map(item => row(item, categories)));
      status.textContent = !data.length ? '还没有素材，可以先收藏组件或背景。' : visible.length ? '' : '此分类暂无素材。';
    };
    filter.onchange();
  }

  function clearList() {
    filter.onchange = null;
    tools.hidden = true;
    list.replaceChildren();
  }

  async function refresh() {
    const expanded = library.open;
    try {
      const data = await transaction('readonly', items => expanded ? items.getAll() : items.count());
      $('#assetCount').textContent = expanded ? data.length : data;
      if (expanded && library.open) show(data.reverse());
    } catch (err) {
      clearList();
      $('#assetCount').textContent = '—';
      status.textContent = err.message;
    }
  }

  $('#collectPart').onclick = e => action(e.currentTarget, () => collect(false));
  $('#collectBg').onclick = e => action(e.currentTarget, () => collect(true));
  library.addEventListener('toggle', () => library.open ? refresh() : clearList());
  refresh();
})();
