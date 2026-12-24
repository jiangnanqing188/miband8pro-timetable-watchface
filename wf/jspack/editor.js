'use strict';
const $ = selector => document.querySelector(selector);
const icon = id => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[ch]));
const STORAGE = 'kebiao-studio-v1';
const builtins = { clock: ['时间', 'clockIcon'], date: ['日期', 'calendar'], week: ['教学周', 'calendar'], cards: ['课表', 'layersIcon'] };
const sizes = { clock: [34, 112], date: [16, 34], week: [16, 36], text: [14, 60], image: [28, 300], badge: [150, 300], motion: [28, Motion.maxSide] };
function initial() {
  const { date: now } = beijingNow();
  return {
    semesterStart: `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}`,
    periods: ['08:00-09:35', '10:05-11:40', '14:00-15:35', '16:05-17:40', '19:00-20:35', '21:05-22:40']
      .map((pair, i) => ({ no: i+1, start: pair.slice(0,5), end: pair.slice(6) })),
    courses: [], design: defaults(),
  };
}
let state = initial(), selected = '', boxes = {}, drag, messageTimer, saveTimer;
let blockedSave = false;
// 只在本次编辑期间保留撤销记录。大照片按总体积限制，避免多次编辑耗尽手机内存。
const past = [], future = [];
let latest, invalidEdit = false;
function historyButtons() {
  $('#undo').disabled = !past.length && !saveTimer && !invalidEdit;
  $('#redo').disabled = !future.length || !!saveTimer || invalidEdit;
}
function checkpoint(raw) {
  if (latest === raw) return;
  if (latest) past.push(latest);
  latest = raw; future.length = 0;
  while (past.length > 18 || (past.length > 1 && past.reduce((n, s) => n + s.length, 0) > 8000000)) past.shift();
}
async function travel(from, to) {
  if (saveTimer) persist();
  if (!from.length && !invalidEdit) return;
  // 未填完的表单没有进历史。第一次撤销只丢弃本次无效输入，不多退一步。
  const raw = invalidEdit ? latest : from[from.length-1], previous = selected;
  const wasBlocked = blockedSave;
  document.body.inert = true;
  try {
    await restore(raw);
    blockedSave = wasBlocked;
    if (!invalidEdit) { to.push(latest); latest = from.pop(); }
    if (layer(previous)) selected = previous;
    refresh(); persist(); $('#msg').textContent = '';
  } catch (err) { tell(err.message, true); }
  finally { document.body.inert = false; }
}
$('#undo').onclick = () => travel(past, future);
$('#redo').onclick = () => travel(future, past);
function tell(message, error = false) {
  clearTimeout(messageTimer);
  $('#msg').classList.toggle('error', error);
  $('#msg').textContent = message;
  messageTimer = setTimeout(() => { $('#msg').textContent = ''; }, error ? 7500 : 5200);
}
function warning(message) {
  $('#warning').hidden = !message;
  $('#warning').textContent = message;
  $('#status').textContent = message ? '未自动保存' : '已保存到本机';
}
function validDraft() {
  try { Timetable.validate(state); }
  catch (e) {
    invalidEdit = true; historyButtons();
    warning(e.message + '。已保留上一次有效草稿。'); return false;
  }
  invalidEdit = false;
  return true;
}
function persist() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!validDraft()) return;
  const raw = JSON.stringify(state);
  checkpoint(raw); historyButtons();
  if (blockedSave) return;
  try { localStorage.setItem(STORAGE, raw); warning(''); }
  catch { warning('本机存储不可用或已满，离开前请点「保存工程」备份文件。'); }
}
// 离开输入框时先记下这一笔，否则紧接着删除组件或切换模板会合并进同一次撤销。
document.addEventListener('change', () => { if (saveTimer) persist(); });
function layer(key) {
  return key.startsWith('custom') ? state.design.decor[Number(key.slice(6))] : state.design[key];
}
function layerName(key) {
  if (builtins[key]) return builtins[key][0];
  const item = layer(key);
  if (item.kind === 'badge') return item.text || Badge.sources[item.source];
  if (item.kind === 'motion') return '动图 · ' + (Motion.presets[item.preset] || `${item.frames.length} 帧`);
  return item.kind === 'image' ? '图片贴纸' : item.text || '文字';
}
function switchTab(id) {
  for (const btn of document.querySelectorAll('[data-tab]')) {
    const show = btn.dataset.tab === id;
    btn.setAttribute('aria-pressed', show);
    $('#' + btn.dataset.tab).hidden = !show;
  }
  for (const h of $('#handles').children) h.classList.toggle('selected', id === 'widgets' && h.dataset.key === selected);
}
for (const btn of document.querySelectorAll('[data-tab]')) btn.onclick = () => {
  if (btn.dataset.tab === 'widgets') selectLayer(''); else switchTab('wall');
};

// 导入先在候选副本中校验所有坐标、图片和课表，再整体替换；不把外部字段拼进 Lua。
function checkDesign(d) {
  function requireValid(ok) { if (!ok) throw new Error('工程中的背景或组件参数无效'); }
  const integer = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
  const color = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const bg = d.bg;
  requireValid(bg && [...Object.keys(PRESETS), 'photo', 'gradient'].includes(bg.id) &&
    color(bg.top) && color(bg.bottom) && integer(bg.dim, 0, 85) && integer(bg.zoom, 100, 300) &&
    integer(bg.panX, 0, 100) && integer(bg.panY, 0, 100) && typeof bg.photo === 'string' && (bg.id !== 'photo' || bg.photo));
  requireValid(Array.isArray(d.decor) && d.decor.length <= MAX_DECOR);
  if (d.decor.filter(o => o?.kind === 'motion').length > 1) throw new Error('每张表盘只能添加一个动图');
  function check(k, o) {
    requireValid(o && integer(o.x, 0, W) && integer(o.y, 0, H));
    if (k !== 'cards') requireValid(integer(o.size, ...sizes[k]) && (k === 'image' || k === 'motion' || color(o.color)));
  }
  for (const k of Object.keys(builtins)) { check(k, d[k]); requireValid(typeof d[k].on === 'boolean'); }
  requireValid(['bold','light','serif'].includes(d.clock.face) && typeof d.clock.twelve === 'boolean');
  requireValid(typeof d.date.short === 'boolean' && (d.date.short || d.date.size <= 24));
  for (const o of d.decor) {
    if (o?.kind === 'badge') Badge.validate(o);
    else if (o?.kind === 'motion') Motion.validate(o);
    else requireValid(o && (o.kind === 'text' ? typeof o.text === 'string' && o.text.length <= 48 : o.kind === 'image' && typeof o.data === 'string' && o.data));
    check(o.kind, o);
  }
}
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片无法读取，请选择 PNG、JPG 或 WebP'));
    img.src = src;
  });
}
async function restore(raw) {
  const o = JSON.parse(raw);
  if (!o || !Array.isArray(o.courses)) throw new Error('请选择表盘工程或原版课表 JSON');
  Timetable.validate(o);
  const cfg = { semesterStart: o.semesterStart, periods: o.periods, courses: o.courses,
    design: o.design === undefined ? defaults(true) : o.design };
  checkDesign(cfg.design);
  const sources = [cfg.design.bg.photo, ...cfg.design.decor.flatMap(imageSources)];
  const loaded = await decodeImages(sources);
  // 原版备份的 weeks 可能是数字列表，统一成编辑框可读的表达式。
  for (const c of cfg.courses) if (Array.isArray(c.weeks)) c.weeks = Timetable.compactWeeks(Timetable.parseWeeks(c.weeks));
  images.clear(); loaded.forEach((img, src) => images.set(src, img));
  state = cfg; selected = ''; blockedSave = false;
}
function imageSources(item) {
  if (item.kind === 'motion') return item.frames;
  return item.kind === 'text' ? [] : [item.data];
}
async function decodeImages(sources) {
  const loaded = new Map();
  for (const src of sources) {
    if (!src || loaded.has(src)) continue;
    if (!/^data:image\/(png|jpeg);base64,[a-z0-9+/]+=*$/i.test(src)) throw new Error('工程中有不支持的图片');
    const img = await loadImage(src);
    if (Math.max(img.width, img.height) > 1200) throw new Error('工程中的图片尺寸过大');
    loaded.set(src, img);
  }
  return loaded;
}

// 播放进度属于预览，不进入工程、撤销栈或手环封面。暂停时移动组件也保留当前帧。
const playMotion = $('#playMotion'), reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let playing, playTimer, frame = 0, paused = false, offscreen = false;
function scheduleMotion() {
  clearTimeout(playTimer);
  $('#frameStrip [aria-current]')?.removeAttribute('aria-current');
  if (paused && playing) $(`[data-frame="${frame}"]`)?.setAttribute('aria-current','true');
  playMotion.hidden = !playing;
  if (!playing) return;
  playMotion.innerHTML = paused ? icon('playIcon') + (frame ? '继续动图' : '播放动图') : icon('pauseIcon') + '暂停动图';
  if (paused || document.hidden || offscreen) return;
  function advance() {
    frame = (frame + 1) % playing.data.count;
    playing.paint(ctxOf($('#pv')), frame);
    if (!frame && !playing.data.loop) { paused = true; scheduleMotion(); }
    else playTimer = setTimeout(advance, playing.data.period);
  }
  playTimer = setTimeout(advance, playing.data.period);
}
function previewMotion(motion) {
  const restart = motion?.item !== playing?.item || motion?.data.period !== playing?.data.period ||
    motion?.data.loop !== playing?.data.loop;
  if (restart) { paused = reduceMotion.matches; frame = 0; }
  playing = motion;
  if (motion && frame) motion.paint(ctxOf($('#pv')), frame);
  if (restart) scheduleMotion();
}
playMotion.onclick = () => { paused = !paused; scheduleMotion(); };
reduceMotion.addEventListener('change', () => {
  if (reduceMotion.matches) { paused = true; scheduleMotion(); }
});
if (window.IntersectionObserver) new IntersectionObserver(([entry]) => {
  offscreen = !entry.isIntersecting; scheduleMotion();
}).observe($('#pv'));

function draw() {
  const now = beijingNow();
  const area = $('#handles'), live = $('.live');
  // 输入中的不完整周次等保留上一帧，但不允许继续操作已经失效的组件。
  try { validateActive(state); } catch {
    previewMotion();
    boxes = {}; drag = null; area.replaceChildren();
    live.textContent = '预览已暂停'; live.classList.add('paused');
    $('#curWeek').textContent = '';
    return;
  }
  live.textContent = '实时预览'; live.classList.remove('paused');
  const view = compose(state, now);
  boxes = view.boxes;
  ctxOf($('#pv')).drawImage(view.preview, 0, 0);
  previewMotion(view.motion);
  const week = Timetable.weekOf(state.semesterStart, now.date);
  $('#curWeek').textContent = week < 1 ? '尚未开学，开学后显示教学周' : week > 99 ? '学期已超过 99 周，请检查开学日期' : `今天是第 ${week} 周`;
  for (const el of [...area.children]) if (!boxes[el.dataset.key]) el.remove();
  for (const [key, b] of Object.entries(boxes)) {
    let el = area.querySelector(`[data-key="${key}"]`);
    if (!el) {
      el = document.createElement('button'); el.className = 'handle'; el.dataset.key = key;
      area.appendChild(el);
    }
    el.setAttribute('aria-label', `${layerName(key)}，点按编辑，方向键移动`);
    el.classList.toggle('selected', !$('#widgets').hidden && selected === key);
    Object.assign(el.style, { left: `${100*b.x/W}%`, top: `${100*b.y/H}%`, width: `${100*b.width/W}%`,
      height: `${100*b.height/H}%`, zIndex: layer(key).kind === 'motion' ? 8 : key.startsWith('custom') ? Number(key.slice(6)) + 1 : 10 + Object.keys(builtins).indexOf(key) });
  }
}
function changed(continuous = false) {
  draw();
  // 只延迟写草稿，错误提示在输入时就更新。等到失焦才收起提示会让下一次点击落空。
  if (!continuous || invalidEdit) { persist(); return; }
  clearTimeout(saveTimer); saveTimer = null;
  if (!validDraft()) return;
  saveTimer = setTimeout(persist, 350); historyButtons();
}
function refresh() {
  showBackground(); renderForms(); draw(); renderLayers(); showProperties();
}

// 模板只设置内置布局，不清空用户照片、自制组件和课程。
function template(id) {
  const d = defaults(id === 'study');
  if (id === 'minimal') {
    d.bg.id = 'black';
    Object.assign(d.clock, { y: 149, size: 104, face: 'light', color: '#acffcb' });
    d.date.y = 274;
  } else if (id === 'evening') {
    d.bg.id = 'moon'; Object.assign(d.clock, { y: 303, size: 79, face: 'serif' });
    d.date.y = 393;
  }
  return d;
}
$('#toggleTemplates').onclick = () => {
  const panel = $('#templates'); panel.hidden = !panel.hidden;
  $('#toggleTemplates').setAttribute('aria-expanded', !panel.hidden);
  if (panel.hidden) return;
  const list = $('#templateList'); list.replaceChildren();
  for (const [id, label] of Object.entries({minimal:'薄荷数字', evening:'晚风', study:'上课日'})) {
    const btn = document.createElement('button'); btn.className = 'tile'; btn.dataset.template = id;
    btn.innerHTML = `<span>${label}</span>`;
    btn.prepend(compose({...initial(), design:template(id)}).preview);
    btn.onclick = () => {
      const d = template(id); d.decor = state.design.decor;
      d.bg = { ...state.design.bg, id:d.bg.id, dim:0 };
      state.design = d; selected = ''; refresh(); persist();
      if (id === 'study') selectLayer('cards');
    };
    list.appendChild(btn);
  }
};

// 背景
for (const [id, label] of Object.entries(PRESETS)) {
  const btn = document.createElement('button');
  btn.className = 'tile'; btn.dataset.bg = id; btn.innerHTML = `<span>${label}</span>`;
  btn.prepend(scene(id));
  btn.onclick = () => { state.design.bg.id = id; showBackground(); changed(); };
  $('#presets').appendChild(btn);
}
function showBackground() {
  const bg = state.design.bg;
  for (const btn of $('#presets').children) btn.setAttribute('aria-pressed', btn.dataset.bg === bg.id);
  $('#gradient').setAttribute('aria-pressed', bg.id === 'gradient');
  $('#uploadBg').setAttribute('aria-pressed', bg.id === 'photo');
  $('#bgName').textContent = PRESETS[bg.id] || (bg.id === 'photo' ? '我的照片' : '自定义配色');
  $('#photoTools').hidden = !bg.photo; $('#reusePhoto').hidden = bg.id === 'photo';
  $('#paint').hidden = bg.id !== 'gradient'; $('#crop').hidden = bg.id !== 'photo';
  for (const input of document.querySelectorAll('#wall input')) {
    input.value = bg[input.id];
    if (input.type === 'range') input.nextElementSibling.textContent = input.value + '%';
  }
}
$('#wall').oninput = e => {
  const input = e.target;
  state.design.bg[input.id] = input.type === 'range' ? +input.value : input.value;
  showBackground(); changed(true);
};
$('#gradient').onclick = () => { state.design.bg.id = 'gradient'; showBackground(); changed(); };
$('#reusePhoto').onclick = () => { state.design.bg.id = 'photo'; showBackground(); changed(); };
$('#forgetPhoto').onclick = () => {
  const bg = state.design.bg;
  if (bg.id === 'photo') bg.id = 'dusk';
  bg.photo = ''; pruneImages(); showBackground(); changed();
};
$('#exportBg').onclick = () => {
  try { tell(download(canvasToBytes(background(state.design.bg, images)), '表盘背景.png', 'image/png')); }
  catch (err) { tell(err.message, true); }
};
let imageTarget;
function pickPicture(target) {
  imageTarget = target;
  $('#picture').click();
}
$('#uploadBg').onclick = () => pickPicture('photo');
$('#addImage').onclick = () => pickPicture('sticker');
$('#picture').onchange = async e => {
  const file = e.target.files[0], target = imageTarget, photo = target === 'photo';
  const owner = state, badge = layer(selected);
  e.target.value = '';
  if (!file) return;
  const url = URL.createObjectURL(file);
  try {
    if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 24*1024*1024) throw new Error('请选择 24 MB 以内的 PNG、JPG 或 WebP 图片');
    const img = await loadImage(url);
    const scale = Math.min(1, (photo ? 1200 : 336) / Math.max(img.width, img.height));
    const c = canvas(img.width * scale, img.height * scale);
    ctxOf(c).drawImage(img, 0, 0, c.width, c.height);
    const data = c.toDataURL(photo ? 'image/jpeg' : 'image/png', .9);
    const reduced = await loadImage(data);
    if (state !== owner || (target === 'icon' && layer(selected) !== badge)) return;
    if (photo) {
      Object.assign(state.design.bg, { id: 'photo', photo: data, zoom: 100, panX: 50, panY: 50 });
      images.set(data, reduced); showBackground(); changed();
    } else if (target === 'icon') {
      images.set(data, reduced); layer(selected).data = data; changed(); showProperties();
    } else {
      if (state.design.decor.length >= MAX_DECOR) throw new Error('最多添加 6 个自制组件');
      images.set(data, reduced); addDecor({ kind: 'image', data, size: 108 });
    }
    pruneImages();
  } catch (err) { tell(err.message, true); }
  finally { URL.revokeObjectURL(url); }
};
function pruneImages() {
  const used = new Set(state.design.decor.flatMap(imageSources));
  for (const src of images.keys()) {
    if (src !== state.design.bg.photo && !used.has(src)) images.delete(src);
  }
}

// 组件列表、属性面板与画布共用同一组选中对象。
function renderLayers() {
  $('#addMotion').hidden = state.design.decor.some(item => item.kind === 'motion');
  const keys = [...Object.keys(builtins), ...state.design.decor.map((_, i) => 'custom' + i)];
  $('#layers').innerHTML = keys.map(key => {
    const item = layer(key), name = esc(layerName(key));
    const symbol = builtins[key] ? builtins[key][1] : { text: 'type', image: 'photo', badge: 'layersIcon', motion: 'motionIcon' }[item.kind];
    return `<div class="layer ${selected === key ? 'active' : ''}">
      <button data-layer="${key}" aria-pressed="${selected === key}">${icon(symbol)}<span>${name}</span></button>
      ${builtins[key] ? `<label><input type="checkbox" data-toggle="${key}" aria-label="显示${name}" ${item.on ? 'checked' : ''}></label>` : ''}
    </div>`;
  }).join('');
}
function selectLayer(key) {
  selected = key; switchTab('widgets'); renderLayers(); showProperties();
  if (!drag && matchMedia('(max-width:800px)').matches && $('.panel').getBoundingClientRect().top < 50) {
    $('.panel').scrollIntoView({block:'start'});
  }
}
$('#layers').onclick = e => {
  const btn = e.target.closest('[data-layer]');
  if (btn) selectLayer(btn.dataset.layer);
};
$('#layers').onchange = e => {
  const key = e.target.dataset.toggle;
  layer(key).on = e.target.checked;
  changed();
  if (key === 'cards' && e.target.checked) selectLayer(key);
};
function addDecor(item) {
  const decor = state.design.decor;
  if (decor.length >= MAX_DECOR) return tell('最多添加 6 个自制组件', true);
  decor.push({ x: 168, y: 194 + 32 * decor.length, ...item });
  changed(); selectLayer('custom' + (decor.length - 1));
  if (item.kind === 'text') $('#caption').select();
}
$('#addBadge').onclick = () => addDecor(Badge.create());
$('#back').onclick = () => selectLayer('');
$('#addText').onclick = () => addDecor({ kind: 'text', text: '我的文字', color: '#ffffff', size: 28 });
function effectThumb(preset) {
  const c = Motion.effect(preset, preset === 'meteor' ? 1 : 6);
  c.setAttribute('aria-hidden', 'true');
  return c;
}
$('#addMotion').prepend(effectThumb('spark'));
$('#addMotion').onclick = () => {
  addDecor(Motion.create());
  $('#motionChoices [aria-pressed=true]')?.focus({preventScroll:true});
};
function motionFields(o) {
  const speeds = [...new Set([500,333,250,200,167,125,100,o.period])].sort((a,b) => b-a);
  return `<div id="motionChoices" class="trio">${Object.entries(Motion.presets).map(([key,name]) =>
    `<button class="effect" data-effect="${key}" aria-pressed="${o.preset === key}"><span>${name}</span></button>`).join('')}</div>
    <button id="loadMotion" aria-describedby="motionInfo">${icon('upload')}${o.preset ? '导入动图或图片序列' : '更换动图（' + o.frames.length + ' 帧）'}</button>
    <p class="muted" id="motionInfo">${o.preset ? '选一张 GIF 或动态 WebP，或多选 2–16 张同尺寸图片。图片按文件名排序，动图最多保留 16 帧。' : '点选下方画面暂停查看，表盘封面使用第一帧。'}</p>
    ${o.preset ? '' : '<div id="frameStrip"></div>'}
    <div class="pair" id="motionSettings">
      <label class="field" for="motionMode">手环播放<select id="motionMode" data-prop="loop"><option value="once">亮屏播一次</option><option value="loop" ${o.loop?'selected':''}>亮屏时循环</option></select></label>
      <label class="field" for="motionSpeed">播放速度<select id="motionSpeed" data-prop="period">${speeds.map(ms =>
        `<option value="${ms}" ${ms === o.period ? 'selected' : ''}>${+(1000/ms).toFixed(1)} 帧/秒</option>`).join('')}</select></label>
    </div>`;
}
function replaceMotion(item) {
  state.design.decor[Number(selected.slice(6))] = item;
  pruneImages(); changed(); renderLayers(); showProperties();
}
$('#motionFile').onchange = async e => {
  const files = [...e.target.files], item = layer(selected), button = $('#loadMotion');
  e.target.value = '';
  if (!files.length || item?.kind !== 'motion') return;
  const label = [...button.childNodes];
  button.disabled = true; button.textContent = '正在拆分动图…';
  try {
    const { frames, period, originalCount } = await Motion.read(files);
    const source = { frames, period, preset:'' };
    Motion.validate({ ...item, ...source });
    const loaded = await decodeImages(frames);
    if (layer(selected) !== item || button !== $('#loadMotion')) return;
    loaded.forEach((img, src) => images.set(src, img));
    replaceMotion({ ...item, ...source });
    $('#loadMotion').focus({preventScroll:true});
    tell((originalCount > frames.length ? `已从 ${originalCount} 帧中抽取 ${frames.length} 帧` : `已导入 ${frames.length} 帧`) + '，按固定速度播放');
  } catch (err) {
    tell('导入失败：' + (err instanceof DOMException ? '无法解码，请检查动图是否完整' : err.message), true);
  } finally {
    if (button === $('#loadMotion')) { button.disabled = false; button.replaceChildren(...label); }
  }
};
function showProperties() {
  const pane = $('#properties'), b = boxes[selected];
  $('#inspector').hidden = !selected; $('#catalog').hidden = !!selected;
  $('#semester').hidden = !['week', 'cards'].includes(selected) && layer(selected)?.source !== 'week';
  $('#classes').hidden = selected !== 'cards';
  if (!selected) return;
  const o = layer(selected), kind = builtins[selected] ? selected : o.kind;
  const title = builtins[selected] ? layerName(selected) : { text:'自制文字', image:'图片贴纸', badge:'自制数据组件', motion:'动图贴纸' }[kind];
  const range = (label, key, low, high) => `<label class="range">${label}<input type="range" data-prop="${key}" min="${low}" max="${high}" value="${o[key]}"><output>${o[key]}</output></label>`;
  const max = kind === 'date' && !o.short ? 24 : sizes[kind]?.[1];
  pane.innerHTML = `<div class="line"><h3>${title}</h3>${builtins[selected] ? `<label class="choice"><input type="checkbox" data-prop="on" ${o.on ? 'checked' : ''}>显示在表盘上</label>` : '<button class="plain danger" id="delDecor">移除组件</button>'}</div>
    ${kind === 'clock' ? `<p class="muted">手环按北京时间显示，表盘唤醒时和每分钟刷新。</p>
      <div class="pair"><label class="field">数字样式<select data-prop="face">
        <option value="bold" ${o.face==='bold'?'selected':''}>粗体</option><option value="light" ${o.face==='light'?'selected':''}>常规</option><option value="serif" ${o.face==='serif'?'selected':''}>衬线</option>
      </select></label><label class="field">时间格式<select data-prop="twelve"><option value="24">24 小时制</option><option value="12" ${o.twelve?'selected':''}>12 小时制</option></select></label></div>` : ''}
    ${kind === 'badge' ? Badge.fields(o) : ''}
    ${kind === 'motion' ? motionFields(o) : ''}
    ${kind === 'text' ? `<label class="field">文字内容<input id="caption" data-prop="text" maxlength="48" value="${esc(o.text)}"></label>` : ''}
    ${kind === 'date' ? `<label class="choice"><input type="checkbox" data-prop="short" ${o.short ? '' : 'checked'}>显示年份和时段</label>` : ''}
    ${sizes[kind] ? range(kind === 'motion' ? '动图大小' : kind === 'image' ? '图片大小' : kind === 'badge' ? '组件宽度' : '字号', 'size', sizes[kind][0], max) : ''}
    ${['clock','date','week','text','badge'].includes(kind) ? `<label class="choice"><input type="color" data-prop="color" value="${o.color}">文字颜色</label>` : ''}
    ${b ? range('左右位置','x',b.minX,b.maxX) + range('上下位置','y',b.minY,b.maxY) + '<button class="plain" id="center">水平居中</button>' : ''}
    ${kind === 'motion' ? '<p class="motionNote">实验功能 · 每张表盘限一个动图。循环播放可能更耗电，实际效果请在手环上确认。</p>' : ''}`;
  if (kind === 'motion') {
    for (const btn of pane.querySelectorAll('[data-effect]')) btn.prepend(effectThumb(btn.dataset.effect));
    o.frames.forEach((src, i) => {
      const btn = document.createElement('button'), img = images.get(src);
      btn.dataset.frame = i; btn.setAttribute('aria-label', `暂停并预览第 ${i+1} 帧`);
      if (paused && playing && frame === i) btn.setAttribute('aria-current', 'true');
      const thumb = canvas(img.width, img.height);
      ctxOf(thumb).drawImage(img,0,0); btn.append(thumb); $('#frameStrip').append(btn);
    });
  }
}
function syncPosition() {
  const b = boxes[selected];
  if (!b) return;
  for (const el of document.querySelectorAll('#properties input[type=range]')) {
    const prop = el.dataset.prop;
    if (prop === 'x') { el.min = b.minX; el.max = b.maxX; }
    if (prop === 'y') { el.min = b.minY; el.max = b.maxY; }
    el.value = layer(selected)[prop]; el.nextElementSibling.textContent = el.value;
  }
}
$('#properties').oninput = e => {
  const el = e.target, prop = el.dataset.prop, o = layer(selected);
  if (prop === 'on') { o.on = el.checked; renderLayers(); }
  else if (prop === 'loop') o.loop = el.value === 'loop';
  else if (prop === 'period') o.period = +el.value;
  else if (prop === 'twelve') o.twelve = el.value === '12';
  else if (prop === 'short') {
    o.short = !el.checked;
    if (!o.short) o.size = Math.min(o.size, 24);
  } else o[prop] = el.type === 'range' ? +el.value : el.value;
  if (prop === 'source') {
    const labels = { clock:'北京时间', date:'日期', week:'教学周', weekday:'星期' };
    if (Object.values(labels).includes(o.text)) o.text = labels[o.source];
  }
  changed(['text','range','color'].includes(el.type)); syncPosition();
  if (prop === 'text') $(`[data-layer="${selected}"] span`).textContent = layerName(selected);
  if (['short', 'source', 'on'].includes(prop)) {
    showProperties(); $(`[data-prop="${prop}"]`).focus({preventScroll:true});
  }
};
$('#properties').onclick = e => {
  const effect = e.target.closest('[data-effect]');
  const tile = e.target.closest('[data-frame]');
  if (tile && playing) {
    paused = true; frame = +tile.dataset.frame;
    playing.paint(ctxOf($('#pv')),frame); scheduleMotion();
  } else if (effect) {
    const preset = effect.dataset.effect;
    replaceMotion({ ...layer(selected), preset, frames:[] });
    $(`[data-effect="${preset}"]`).focus({preventScroll:true});
  } else if (e.target.closest('#loadMotion')) $('#motionFile').click();
  else if (e.target.id === 'badgeImage') pickPicture('icon');
  else if (e.target.id === 'clearBadgeImage') {
    layer(selected).data = ''; pruneImages(); changed(); showProperties();
  } else if (e.target.id === 'delDecor') {
    state.design.decor.splice(Number(selected.slice(6)), 1); pruneImages(); selected = '';
    refresh(); persist();
  } else if (e.target.id === 'center') { layer(selected).x = W / 2; changed(); syncPosition(); }
};
$('#resetLayout').onclick = () => {
  const d = state.design, base = defaults();
  for (const key of Object.keys(builtins)) { d[key].x = base[key].x; d[key].y = base[key].y; }
  d.decor.forEach((item, i) => { item.x = W/2; item.y = 194 + 32*i; });
  changed(); syncPosition(); tell('已重置组件位置，保留背景和内容');
};

const handles = $('#handles');
handles.onpointerdown = e => {
  if (e.button !== 0 || !e.isPrimary || !e.target.dataset.key) return;
  const key = e.target.dataset.key, item = layer(key), rect = handles.getBoundingClientRect();
  drag = { id: e.pointerId, key, x: item.x, y: item.y, startX: e.clientX, startY: e.clientY, rect };
  e.target.setPointerCapture(e.pointerId);
  selectLayer(key);
};
handles.onpointermove = e => {
  if (!drag || drag.id !== e.pointerId) return;
  const item = layer(drag.key);
  item.x = Math.round(drag.x + (e.clientX - drag.startX) * W / drag.rect.width);
  item.y = Math.round(drag.y + (e.clientY - drag.startY) * H / drag.rect.height);
  draw(); syncPosition();
};
handles.onlostpointercapture = e => {
  if (!drag || e.pointerId !== drag.id) return;
  drag = null; persist(); $('#moved').textContent = `${layerName(selected)}位置已更新`;
};
handles.onclick = e => { if (e.target.dataset.key && ($('#widgets').hidden || selected !== e.target.dataset.key)) selectLayer(e.target.dataset.key); };
handles.onkeydown = e => {
  const key = e.target.dataset.key;
  const delta = {ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
  if (!delta || !key) return;
  e.preventDefault();
  if (selected !== key || $('#widgets').hidden) selectLayer(key);
  const item = layer(key);
  item.x += delta[0]; item.y += delta[1]; changed(true); syncPosition();
  $('#moved').textContent = `${layerName(key)}已移动`;
};

// 课表是可选组件。用两个节次下拉框表示连堂课，不在键入时猜测一个区间。
function renderForms() {
  $('#semesterStart').value = state.semesterStart;
  $('#periods').innerHTML = state.periods.map((p, i) => `<div class="period" data-period="${i}">
    <span>${p.no}</span>
    <input type="time" aria-label="第${p.no}节开始" data-field="start" required value="${esc(p.start)}">
    <input type="time" aria-label="第${p.no}节结束" data-field="end" required value="${esc(p.end)}">
    <button class="plain danger" aria-label="删除第${p.no}节">删</button></div>`).join('');
  $('#n').textContent = state.courses.length;
  const options = (names, n) => names.map((name, j) => `<option value="${j+1}" ${j+1 === n ? 'selected' : ''}>${name}</option>`).join('');
  const weekdays = [...Timetable.WEEK_CN].map(w => '周' + w), periods = state.periods.map(p => `第${p.no}节`);
  $('#rows').innerHTML = state.courses.map((c, i) => `<fieldset class="course" data-course="${i}">
    <legend class="sr">课程 ${i+1}</legend>
    <div class="line"><span class="course-name">课程 ${i+1}</span><button class="plain danger" aria-label="删除课程${i+1}">删除</button></div>
    <div class="pair"><label class="field">课程名<input data-field="name" maxlength="120" required value="${esc(c.name)}"></label>
    <label class="field">教室<input data-field="room" maxlength="80" value="${esc(c.room)}"></label></div>
    <div class="trio"><label class="field">星期<select data-field="weekday">${options(weekdays, c.weekday)}</select></label>
    <label class="field">开始节次<select data-field="first">${options(periods, c.periods[0])}</select></label>
    <label class="field">结束节次<select data-field="last">${options(periods, c.periods[c.periods.length-1])}</select></label></div>
    <label class="field" style="margin-top:10px">周次<input data-field="weeks" maxlength="300" value="${esc(c.weeks)}" placeholder="1-16"></label></fieldset>`).join('');
}
$('#semesterStart').onchange = e => { state.semesterStart = e.target.value; changed(); showProperties(); };
$('#periods').oninput = e => {
  state.periods[e.target.closest('.period').dataset.period][e.target.dataset.field] = e.target.value;
  changed(true);
};
$('#periods').onclick = e => {
  if (!e.target.closest('button')) return;
  try { Timetable.removePeriod(state, +e.target.closest('.period').dataset.period); renderForms(); changed(); }
  catch (err) { tell(err.message, true); }
};
$('#addPeriod').onclick = () => {
  const start = state.periods[state.periods.length-1].end;
  if (!start || start >= '23:59' || state.periods.length >= 48) return tell('请检查最后一节的结束时间，最多支持 48 节', true);
  state.periods.push({ no: state.periods.length + 1, start, end: start > '23:14' ? '23:59' : Timetable.addMinutes(start, 45) });
  renderForms(); changed();
};
$('#rows').oninput = e => {
  const el = e.target, field = el.dataset.field, row = el.closest('.course'), c = state.courses[row.dataset.course];
  if (field === 'first' || field === 'last') {
    const first = row.querySelector('[data-field=first]'), last = row.querySelector('[data-field=last]');
    if (+first.value > +last.value) {
      if (field === 'first') last.value = first.value; else first.value = last.value;
    }
    c.periods = state.periods.slice(+first.value-1, +last.value).map(p => p.no);
  } else c[field] = field === 'weekday' ? +el.value : el.value;
  changed(true);
};
$('#rows').onclick = e => {
  if (!e.target.closest('button')) return;
  state.courses.splice(+e.target.closest('.course').dataset.course, 1);
  renderForms(); changed();
};
$('#addCourse').onclick = () => {
  if (state.courses.length >= 200) return tell('最多支持 200 门课', true);
  const now = beijingNow(), minute = now.hour*60 + now.minute;
  const slot = state.periods.find(p => Timetable.minutes(p.start) <= minute && minute < Timetable.minutes(p.end)) ||
    state.periods.find(p => Timetable.phaseOf(Timetable.minutes(p.start)) === Timetable.phaseOf(minute)) || state.periods[0];
  state.courses.push({ name:'新课程', room:'', weekday:(now.date.getDay()+6)%7+1, periods:[slot.no], weeks:'1-16' });
  state.design.cards.on = true;
  refresh(); changed(); $('#rows .course:last-child [data-field=name]').select();
};

// 保存失败不应被「已生成」覆盖。浏览器只能确认发起下载，不能确认文件已写入。
function download(bytes, filename, mime) {
  const bridge = window.KebiaoApp;
  if (bridge && typeof bridge.saveFile === 'function') {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const result = bridge.saveFile(btoa(bin), filename);
    if (!result || !result.startsWith('OK:')) throw new Error('保存失败：' + (result || '未收到保存结果').replace(/^ERR:/,''));
    return `已保存到 ${result.slice(3).split(':')[0]}`;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], {type:mime}));
  a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return `已发起下载：${filename}`;
}
function saveJSON(obj, name) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj, null, 2));
  tell(download(bytes, name, 'application/json'));
}
// 单个组件只带它实际使用的样式与图标，不携带当前课程、开学日期或照片背景。
function component(key, item) {
  const keys = builtins[key] ? Object.keys(defaults()[key]) : {
    text: ['x','y','size','text','color'], image: ['x','y','size','data'],
    badge: ['x','y', ...Object.keys(Badge.create())],
    motion: ['x','y', ...Object.keys(Motion.create())],
  }[key];
  const copy = {};
  for (const field of keys) copy[field] = item[field];
  return copy;
}
$('#exportPart').onclick = () => {
  const item = layer(selected), kind = builtins[selected] ? selected : item.kind;
  try { saveJSON({ kind, component: component(kind, item) }, '表盘组件.json'); }
  catch (err) { tell(err.message, true); }
};
$('#importPart').onclick = () => $('#partFile').click();
$('#partFile').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 2*1024*1024) throw new Error('组件文件不能大于 2 MB');
    const { kind, component: raw } = JSON.parse(await file.text());
    if (![...Object.keys(builtins),'text','image','badge','motion'].includes(kind) || !raw) throw new Error('请选择表盘组件 JSON');
    const item = component(kind, raw), design = defaults();
    if (builtins[kind]) {
      design[kind] = item; checkDesign(design);
      state.design[kind] = { ...item, on:true }; changed(); selectLayer(kind);
    } else {
      item.kind = kind; design.decor = [item]; checkDesign(design);
      const owner = state;
      const loaded = await decodeImages(imageSources(item));
      if (state !== owner) return;
      if (state.design.decor.length >= MAX_DECOR) throw new Error('最多添加 6 个自制组件');
      if (kind === 'motion' && state.design.decor.some(o => o.kind === 'motion')) throw new Error('每张表盘只能添加一个动图，请先移除原动图');
      loaded.forEach((img, src) => images.set(src, img));
      addDecor(item);
    }
    tell('已导入组件');
  } catch (err) { tell('导入失败：' + err.message, true); }
};
$('#exportCfg').onclick = () => {
  try { Timetable.validate(state); saveJSON(state, '表盘工程.json'); }
  catch (err) { tell(err.message, true); }
};
$('#importCfg').onclick = () => $('#cfgFile').click();
$('#cfgFile').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 8*1024*1024) throw new Error('工程文件不能大于 8 MB');
    const raw = await file.text();
    await restore(raw); refresh(); persist(); switchTab('widgets');
    tell(`已导入工程，包含 ${state.courses.length} 门课`);
  } catch (err) { tell('导入失败：' + err.message, true); }
};
$('#gen').onclick = async () => {
  $('#gen').disabled = true; $('#genText').textContent = '生成中…';
  try {
    await new Promise(resolve => setTimeout(resolve, 20));
    const bytes = buildFace(state);
    tell(download(bytes, 'kebiao.face', 'application/octet-stream') + '，用 Gadgetbridge 打开安装');
  } catch (err) { tell(err.message, true); }
  finally { $('#gen').disabled = false; $('#genText').textContent = '生成表盘'; }
};
async function start() {
  try {
    const saved = localStorage.getItem(STORAGE) || localStorage.getItem('kebiao-face-v1');
    if (saved) { await restore(saved); $('#status').textContent = '已恢复本机草稿'; }
  } catch (err) {
    blockedSave = true;
    warning(`本机草稿无法读取，未覆盖原数据。请用「保存工程」备份。${err.message}`);
  }
  refresh(); latest = JSON.stringify(state);
  window.addEventListener('pagehide', () => { if (saveTimer) persist(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) draw(); else if (saveTimer) persist();
    scheduleMotion();
  });
  function tick() {
    if (!document.hidden) draw();
    setTimeout(tick, 60000 - Date.now()%60000 + 10);
  }
  setTimeout(tick, 60000 - Date.now()%60000 + 10);
}
start();
