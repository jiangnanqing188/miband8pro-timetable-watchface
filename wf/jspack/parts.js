// 组件模板只提供普通自制组件，缩略图的衬色和模板名称不写入工程。
(() => {
  const panel = $('#partTemplates'), choices = $('#partChoices'), note = $('#partNote');
  const hint = `组合可逐层修改。自制组件最多 ${MAX_DECOR} 层，隐藏的也算。`;

  function group(...parts) {
    const item = {kind:'group', parts};
    anchorGroup(item);
    return item;
  }

  function templates() {
    const x = W / 2;
    return [
      {id:'calendar', name:'翻页日历', label:'实时日期', paper:'#253553', item:group(
        {...Badge.create(), x, y:198, size:192, source:'date', text:'今天', color:'#392936', fill:'#fff5df'},
        ...[x-54,x+54].map(x => ({kind:'shape', shape:'round', x, y:185, size:14, height:26, radius:7, color:'#f46647'}))
      )},
      {id:'mint', name:'薄荷时钟', label:'实时时间', paper:'#caeee4', item:{
        ...Badge.create(), x, y:188, size:208, shape:'pill', face:'mono', color:'#aeffdc', fill:'#11383d',
      }},
      {id:'weekday', name:'星期气泡', label:'实时星期', paper:'#e6e1ff', item:group(
        {kind:'shape', shape:'round', x:x-48, y:257, size:28, height:28, radius:4, angle:45, color:'#5533ad'},
        {...Badge.create(), x, y:185, size:188, source:'weekday', text:'', color:'#ffffff', fill:'#5533ad'}
      )},
      {id:'sunrise', name:'日出寄语', label:'静态图文', paper:'#18394c', item:group(
        {kind:'shape', shape:'ellipse', x, y:186, size:84, height:84, color:'#ff854f'},
        {kind:'shape', shape:'round', x, y:228, size:212, height:66, radius:33, color:'#ffefd0'},
        {kind:'text', x, y:240, size:30, text:'向光而行', face:'bold', color:'#67332a'}
      )},
      {id:'memo', name:'斜贴便签', label:'静态图文', paper:'#fbe4d8', item:group(
        {kind:'shape', shape:'round', x, y:191, size:196, height:78, radius:6, angle:-6, color:'#a83249'},
        {kind:'text', x, y:212, size:30, text:'记得喝水', face:'bold', angle:-6, color:'#fff8ee'}
      )},
      {id:'orbit', name:'星环漫游', label:'静态图形', paper:'#1d2342', item:group(
        {kind:'shape', shape:'ellipse', x, y:192, size:96, height:96, color:'#ae9aff'},
        {kind:'shape', shape:'ellipse', x, y:204, size:190, height:12, angle:-18, color:'#ffe7a6'},
        {kind:'shape', shape:'ellipse', x:x-72, y:196, size:18, height:18, color:'#ffa98a'}
      )},
    ];
  }

  // 优先放在当前画面的空行。空间不足时错开一点，仍可拖动或叠放。
  function insertY(box) {
    const taken = Object.values(boxes).filter(b => b.x < box.x+box.width && box.x < b.x+b.width);
    const rows = [box.y, ...taken.map(b => b.y+b.height+8), box.minY, ...taken.map(b => b.y+b.height)];
    return rows.find(y => y <= box.maxY && taken.every(b => y >= b.y+b.height || y+box.height <= b.y))
      ?? clamp(box.y + 24 * state.design.decor.length, box.minY, box.maxY);
  }

  async function add(item, box) {
    const free = MAX_DECOR - decorCount(state.design.decor), count = members(item).length;
    try {
      if (free < count) throw new Error(free ? `此模板需要 ${count} 层，只剩 ${free} 层。请换个模板或先移除组件。`
        : `自制组件已满（最多 ${MAX_DECOR} 层），请先移除组件。`);
      // insertPart 按白名单深拷贝成员，由 addDecor 统一记录撤销并选中新组件。
      await insertPart({kind:item.kind, component:{...item, y:insertY(box)}});
      note.textContent = hint;
      $('#back').focus({preventScroll:true});
    } catch (err) {
      note.textContent = err.message;
      note.scrollIntoView({block:'nearest'});
    }
  }

  panel.addEventListener('toggle', () => {
    if (!panel.open) return;
    const now = beijingNow();
    choices.replaceChildren();
    note.textContent = hint;
    for (const {id,name,label,paper,item} of templates()) {
      const cfg = initial(), d = cfg.design;
      for (const key of Object.keys(builtins)) d[key].on = false;
      Object.assign(d.bg, {id:'gradient', top:paper, bottom:paper});
      d.decor = [item];
      const {preview, boxes:{custom0:box}} = compose(cfg, now);
      const thumb = canvas(256,136);
      thumb.setAttribute('aria-hidden','true');
      ctxOf(thumb).drawImage(preview, (thumb.width-W)/2, (thumb.height-H)/2);

      const btn = document.createElement('button'), info = `${label} · ${members(item).length} 层`;
      btn.type = 'button'; btn.className = 'partChoice'; btn.dataset.partTemplate = id;
      btn.setAttribute('aria-label', `添加${name}，${info}`);
      btn.innerHTML = `<strong>${name}</strong><small>${info}</small>`;
      btn.prepend(thumb);
      btn.onclick = () => add(item, box);
      choices.appendChild(btn);
    }
  });
})();
