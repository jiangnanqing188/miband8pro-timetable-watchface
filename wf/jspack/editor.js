'use strict';
const $ = selector => document.querySelector(selector);
const icon = id => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[ch]));
const STORAGE = 'kebiao-studio-v1';
const PROJECT_BYTES = 8 * 1024 * 1024, PART_BYTES = 2 * 1024 * 1024;
const builtins = { clock: ['时间', 'clockIcon'], date: ['日期', 'calendar'], week: ['教学周', 'calendar'], cards: ['课表', 'layersIcon'] };
const sizes = { clock: [34, 112], date: [16, 34], week: [16, 36], text: [14, 60], image: [28, 300], badge: [150, 300], motion: [28, Motion.maxSide], shape:[8,320] };
const lettering = ['clock','date','week','text','badge'];
const combinable = ['text','image','shape','badge'];
const styleDefaults = {opacity:100, zoom:100, panX:50, panY:50, radius:18, angle:0};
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
let memberIndex = -1;
let blockedSave = false;
// 只在本次编辑期间保留撤销记录。大照片按总体积限制，避免多次编辑耗尽手机内存。
const past = [], future = [];
// customN 只是绘制顺序。用只在本次编辑中有效的标识跟随原组件，JSON 和表盘里都不写入。
const layerId = Symbol('layer');
let latest, invalidEdit = false;
function historyButtons() {
  $('#undo').disabled = !past.length && !saveTimer && !invalidEdit;
  $('#redo').disabled = !future.length || !!saveTimer || invalidEdit;
}
function checkpoint(raw) {
  if (latest?.raw === raw) {
    // 撤销、重做或重新导入相同的工程时，对象已由 JSON 重新创建。
    state.design.decor.forEach((item,i) => { item[layerId] = latest.ids[i]; });
    return;
  }
  if (latest) past.push(latest);
  latest = { raw, ids: state.design.decor.map(o => o[layerId] ??= Symbol()) };
  future.length = 0;
  while (past.length > 18 || (past.length > 1 && past.reduce((n, s) => n + s.raw.length, 0) > 8000000)) past.shift();
}
async function travel(from, to) {
  if (saveTimer) persist();
  if (!from.length && !invalidEdit) return;
  // 未填完的表单没有进历史。第一次撤销只丢弃本次无效输入，不多退一步。
  const snapshot = invalidEdit ? latest : from[from.length-1], previous = selected;
  const wasBlocked = blockedSave, id = layer(previous)?.[layerId], previousMember = memberIndex;
  document.body.inert = true;
  try {
    await restore(snapshot.raw);
    blockedSave = wasBlocked;
    if (!invalidEdit) { to.push(latest); latest = from.pop(); }
    if (builtins[previous]) selected = previous;
    else if (snapshot.ids.includes(id)) selected = 'custom' + snapshot.ids.indexOf(id);
    const group = layer(selected);
    if (group?.kind === 'group' && !group.locked && group.on !== false && group.parts[previousMember]) memberIndex = previousMember;
    refresh(); persist(); dismissMessage();
    if (viewZoom.value !== '1') centerView();
  } catch (err) { tell(err.message, true); }
  finally { document.body.inert = false; }
}
$('#undo').onclick = () => travel(past, future);
$('#redo').onclick = () => travel(future, past);
function tell(message, error = false) {
  clearTimeout(messageTimer);
  $('#msg').classList.toggle('error', error);
  $('#msg').textContent = message;
  messageTimer = setTimeout(dismissMessage, error ? 7500 : 5200);
}
function dismissMessage() {
  clearTimeout(messageTimer);
  $('#msg').textContent = '';
}
function warning(message) {
  $('#warning').hidden = !message;
  $('#warning').textContent = message;
}
function validDraft() {
  try { Timetable.validate(state); }
  catch (e) {
    invalidEdit = true; historyButtons();
    warning(e.message + '。已保留上一次有效草稿。'); Projects.mark(true); return false;
  }
  invalidEdit = false;
  return true;
}
function persist() {
  const pending = !!saveTimer;
  clearTimeout(saveTimer); saveTimer = null;
  if (!validDraft()) return;
  const raw = JSON.stringify(state);
  if (!pending && raw !== latest?.raw) dismissMessage();
  checkpoint(raw); historyButtons();
  if (!blockedSave) {
    try { Projects.writeDraft(raw); warning(''); }
    catch { warning('草稿未能暂存。已保存的作品可从「我的表盘」打开；新修改请点「保存作品」或「导出工程」。'); }
  }
  Projects.mark();
}
// 离开输入框时先记下这一笔，否则紧接着删除组件或切换模板会合并进同一次撤销。
document.addEventListener('change', () => { if (saveTimer) persist(); });
function layer(key) {
  return key.startsWith('custom') ? state.design.decor[Number(key.slice(6))] : state.design[key];
}
function layerName(key) {
  if (builtins[key]) return builtins[key][0];
  return partName(layer(key));
}
function partName(item) {
  if (item.kind === 'shape') return SHAPES[item.shape];
  if (item.kind === 'group') return `组合 · ${item.parts.length} 项`;
  if (item.kind === 'badge') return item.text || Badge.sources[item.source];
  if (item.kind === 'motion') return '动图 · ' + (Motion.presets[item.preset] || (item.frames.length === 1 ? Motion.poses[item.pose] : `${item.frames.length} 帧`));
  return item.kind === 'image' ? '图片贴纸' : item.text || '文字';
}
function switchTab(id) {
  if (id !== 'widgets' && memberIndex >= 0) { memberIndex = -1; draw(); showProperties(); }
  for (const btn of document.querySelectorAll('[data-tab]')) {
    const show = btn.dataset.tab === id;
    btn.setAttribute('aria-pressed', show);
    $('#' + btn.dataset.tab).hidden = !show;
  }
  if (id === 'templates') syncTemplates();
  for (const h of $('#handles').children) {
    h.classList.toggle('selected', id === 'widgets' && h.dataset.key === selected);
    if (id !== 'widgets') h.classList.remove('groupMember');
  }
  syncResize();
}
for (const btn of document.querySelectorAll('[data-tab]')) btn.onclick = () => {
  if (btn.dataset.tab === 'widgets') selectLayer(''); else switchTab(btn.dataset.tab);
};

// 导入先在候选副本中校验所有坐标、图片和课表，再整体替换；不把外部字段拼进 Lua。
function checkDesign(d) {
  function requireValid(ok) { if (!ok) throw new Error('工程中的背景或组件参数无效'); }
  const integer = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
  const color = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const bg = d.bg;
  requireValid(bg && [...Object.keys(PRESETS), 'photo', 'gradient', 'motion'].includes(bg.id) &&
    color(bg.top) && color(bg.bottom) && integer(bg.dim, 0, 85) && integer(bg.zoom, 100, 300) &&
    integer(bg.panX, 0, 100) && integer(bg.panY, 0, 100) && typeof bg.photo === 'string' && (bg.id !== 'photo' || bg.photo));
  if (bg.id === 'motion' || bg.wall !== undefined) Motion.validateWall(bg.wall);
  if (bg.drawing !== undefined) {
    const drawing = bg.drawing;
    requireValid(drawing && Object.keys(drawing).length === 2 && [bg.photo,drawing.base,drawing.ink].every(src =>
      typeof src === 'string' && src.startsWith('data:image/png;base64,iVBORw0KGgo')));
  }
  requireValid(Array.isArray(d.decor) && d.decor.length <= MAX_DECOR);
  if (d.decor.filter(o => o?.kind === 'motion').length > 1) throw new Error('每张表盘只能添加一个动图贴纸');
  function check(k, o) {
    requireValid(o && integer(o.x, 0, W) && integer(o.y, 0, H));
    if (o.angle !== undefined) requireValid(rotatable.includes(k) && integer(o.angle,-180,180));
    if (o.fontId !== undefined) requireValid(lettering.includes(k) && FontBank.validId(o.fontId));
    requireValid((o.on === undefined || typeof o.on === 'boolean') && (o.locked === undefined || typeof o.locked === 'boolean'));
    if (k === 'cards' || k === 'group') return;
    requireValid(integer(o.size, ...sizes[k]) && (k === 'image' || k === 'motion' || color(o.color)));
    if (o.opacity !== undefined) requireValid(integer(o.opacity,0,100));
    if (lettering.includes(k) && o.face !== undefined) requireValid(Object.keys(FACES).includes(o.face));
  }
  for (const k of Object.keys(builtins)) { check(k, d[k]); requireValid(typeof d[k].on === 'boolean'); }
  requireValid(d.clock.face !== undefined && typeof d.clock.twelve === 'boolean');
  requireValid(typeof d.date.short === 'boolean' && (d.date.short || d.date.size <= 24));
  function checkPart(o) {
    requireValid(o && combinable.includes(o.kind));
    if (o.kind === 'badge') Badge.validate(o);
    if (o.kind === 'text') requireValid(typeof o.text === 'string' && o.text.length <= 48);
    if (o.kind === 'shape') requireValid(Object.keys(SHAPES).includes(o.shape) &&
      integer(o.height,1,o.shape === 'line' ? 24 : 320) && (o.radius === undefined || integer(o.radius,0,160)));
    if (o.kind === 'image') {
      requireValid(typeof o.data === 'string' && o.data && (o.crop === undefined || Object.keys(CROPS).includes(o.crop)));
      for (const prop of ['zoom','panX','panY']) if (o[prop] !== undefined) {
        requireValid(prop === 'zoom' ? integer(o.zoom,100,300) : integer(o[prop],0,100));
      }
    }
    check(o.kind, o);
  }
  for (const o of d.decor) {
    if (o?.kind === 'group') {
      check('group',o);
      requireValid(Array.isArray(o.parts) && integer(o.parts.length,2,MAX_DECOR));
      for (const part of o.parts) { checkPart(part); requireValid(part.on !== false && !part.locked); }
    } else if (o?.kind === 'motion') { Motion.validate(o); check('motion',o); }
    else checkPart(o);
  }
  requireValid(decorCount(d.decor) <= MAX_DECOR);
}
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片无法读取，请选择 PNG、JPG 或 WebP'));
    img.src = src;
  });
}
function parseFileJSON(raw) {
  try { return JSON.parse(raw); }
  catch { throw new Error('文件不是有效的 JSON，请检查是否选错文件或重新导出。'); }
}
async function readDesign(raw) {
  const o = parseFileJSON(raw);
  if (o?.format === 'kebiao-studio-backup') throw new Error('这是作品备份，请到「我的表盘 → 恢复备份」打开。');
  if (o?.kind === 'wall') throw new Error('这是动态背景，请到「背景 → 动态背景 → 导入背景包」打开。');
  if (o?.kind && o.component) throw new Error('这是表盘组件，请到「组件 → 导入组件」打开。');
  if (!o || !Array.isArray(o.courses)) throw new Error('请选择表盘工程或原版课表 JSON');
  Timetable.validate(o);
  const cfg = { semesterStart: o.semesterStart, periods: o.periods, courses: o.courses,
    design: o.design === undefined ? defaults(true) : o.design };
  checkDesign(cfg.design);
  const bg = cfg.design.bg;
  const loaded = await loadDesignImages(bg,cfg.design.decor);
  await FontBank.prepare(cfg.design);
  // 原版备份的 weeks 可能是数字列表，统一成编辑框可读的表达式。
  for (const c of cfg.courses) if (Array.isArray(c.weeks)) c.weeks = Timetable.compactWeeks(Timetable.parseWeeks(c.weeks));
  return {cfg, loaded, ref:o._localProject};
}
function applyDesign({cfg,loaded}) {
  images.clear(); loaded.forEach((img, src) => images.set(src, img));
  state = cfg; selected = ''; memberIndex = -1; blockedSave = false;
}
async function restore(raw) {
  const design = await readDesign(raw);
  applyDesign(design);
  return design.ref;
}
function imageSources(item) {
  if (item.kind === 'motion') return item.frames;
  return members(item).filter(o => o.kind === 'image' || o.kind === 'badge').map(o => o.data);
}
function backgroundSources(bg) {
  return [bg.photo, bg.drawing?.base, bg.drawing?.ink, ...(bg.wall?.frames || [])];
}
async function loadDesignImages(bg,decor = []) {
  const loaded = await decodeImages([...backgroundSources(bg),...decor.flatMap(imageSources)]);
  if (bg.wall) checkWallSize(bg.wall.frames,loaded);
  if (bg.drawing) {
    for (const src of [bg.photo,bg.drawing.base,bg.drawing.ink]) {
      const img = loaded.get(src);
      if (img.width !== W || img.height !== H) throw new Error('手绘图层的尺寸必须为 336 × 480');
    }
    // 防止合成图和编辑层串图，导致用户点「继续手绘」后才发现底图已被替换。
    // PNG 透明边缘经预乘和还原时，不同画布的通道值可能有少量取整差异。
    const ctx = canvas(W,H).getContext('2d',{willReadFrequently:true});
    ctx.drawImage(loaded.get(bg.photo),0,0);
    const photo = ctx.getImageData(0,0,W,H).data;
    ctx.clearRect(0,0,W,H);
    ctx.drawImage(loaded.get(bg.drawing.base),0,0);
    ctx.drawImage(loaded.get(bg.drawing.ink),0,0);
    const pixels = ctx.getImageData(0,0,W,H).data;
    for (let i=0; i<pixels.length; i++) {
      if (Math.abs(pixels[i]-photo[i]) > 3) throw new Error('手绘图层与背景不匹配，请使用原始工程或备份');
    }
  }
  return loaded;
}
function checkWallSize(frames, loaded) {
  if (!frames.length) return;
  const first = loaded.get(frames[0]);
  if (Math.max(first.width, first.height) > H || frames.some(src => {
    const img = loaded.get(src); return img.width !== first.width || img.height !== first.height;
  })) throw new Error('动态背景帧的尺寸不一致或过大');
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
let playing, wallPlaying, playTimer, wallTimer, frame = 0, wallFrame = 0, paused = false, offscreen = false;
let motionDone = false, wallDone = false;
function paintPreviewFrame() {
  (playing || wallPlaying).paint(ctxOf($('#pv')), frame, wallFrame);
}
function scheduleMotion() {
  clearInterval(playTimer); clearInterval(wallTimer);
  syncFrames(false); syncFrames(true);
  playMotion.hidden = !playing && !wallPlaying;
  if (playMotion.hidden) return;
  playMotion.innerHTML = paused ? icon('playIcon') + (frame || wallFrame ? '继续动图' : '播放动图') : icon('pauseIcon') + '暂停动图';
  if (paused || document.hidden || offscreen) return;
  function advance(wall) {
    const {count,loop} = (wall ? wallPlaying : playing).data;
    const next = ((wall ? wallFrame : frame) + 1) % count;
    if (wall) wallFrame = next; else frame = next;
    paintPreviewFrame();
    if (!next && !loop) {
      if (wall) { wallDone = true; clearInterval(wallTimer); }
      else { motionDone = true; clearInterval(playTimer); }
      if ((!playing || motionDone) && (!wallPlaying || wallDone)) { paused = true; scheduleMotion(); }
    }
  }
  if (playing && !motionDone) playTimer = setInterval(advance, playing.data.period, false);
  if (wallPlaying && !wallDone) wallTimer = setInterval(advance, wallPlaying.data.period, true);
}
function previewMotion(motion, wall) {
  const differs = (a,b) => a?.item !== b?.item || a?.data.period !== b?.data.period || a?.data.loop !== b?.data.loop;
  const restart = differs(motion,playing) || differs(wall,wallPlaying);
  if (restart) {
    paused = reduceMotion.matches; frame = wallFrame = 0; motionDone = wallDone = false;
  }
  playing = motion; wallPlaying = wall;
  if (frame || wallFrame) paintPreviewFrame();
  if (restart) scheduleMotion();
}
playMotion.onclick = () => {
  if (paused && (!playing || motionDone) && (!wallPlaying || wallDone)) motionDone = wallDone = false;
  paused = !paused; scheduleMotion();
};
reduceMotion.addEventListener('change', () => {
  if (reduceMotion.matches) { paused = true; scheduleMotion(); }
});
if (window.IntersectionObserver) new IntersectionObserver(([entry]) => {
  offscreen = !entry.isIntersecting; scheduleMotion();
}).observe($('#pv'));

function draw() {
  const now = beijingNow();
  const area = $('#handles'), live = $('.live');
  const alert = $('#fontAlert');
  alert.hidden = !missingFont(state.design);
  alert.textContent = alert.hidden ? '' : '本机缺少字体，正在用默认字体预览。生成前请在组件中导入同一字体，或改用内置字体。';
  // 输入中的不完整周次等保留上一帧，但不允许继续操作已经失效的组件。
  try { validateActive(state); } catch {
    previewMotion();
    boxes = {}; drag = null; area.classList.remove('snapX', 'snapY'); area.replaceChildren();
    if (memberIndex >= 0) { memberIndex = -1; showProperties(); }
    live.textContent = '预览已暂停'; live.classList.add('paused');
    $('#curWeek').textContent = '';
    syncResize(); showGroupSelection();
    return;
  }
  live.textContent = '实时预览'; live.classList.remove('paused');
  const view = compose(state, now);
  boxes = view.boxes;
  ctxOf($('#pv')).drawImage(view.preview, 0, 0);
  previewMotion(view.motion, view.wall);
  const week = Timetable.weekOf(state.semesterStart, now.date);
  $('#curWeek').textContent = week < 1 ? '尚未开学，开学后显示教学周' : week > 99 ? '学期已超过 99 周，请检查开学日期' : `今天是第 ${week} 周`;
  for (const el of [...area.children]) if (!boxes[el.dataset.key]) el.remove();
  for (const key of Object.keys(boxes)) {
    const child = memberIndex >= 0 && selected === key, b = child ? editBox() : boxes[key];
    let el = area.querySelector(`[data-key="${key}"]`);
    if (!el) {
      el = document.createElement('button'); el.className = 'handle'; el.dataset.key = key;
      area.appendChild(el);
    }
    const locked = !!layer(key).locked;
    el.setAttribute('aria-label', `${child ? partName(editItem()) : layerName(key)}，点按编辑，${locked ? '位置已锁定' : '方向键移动'}`);
    el.classList.toggle('locked', locked);
    el.classList.toggle('selected', !$('#widgets').hidden && selected === key);
    Object.assign(el.style, { left: `${100*b.x/W}%`, top: `${100*b.y/H}%`, width: `${100*b.width/W}%`,
      height: `${100*b.height/H}%`, zIndex: child ? 17 : layer(key).kind === 'motion' ? 8 : key.startsWith('custom') ? Number(key.slice(6)) + 1 : 10 + Object.keys(builtins).indexOf(key) });
  }
  syncResize();
  if (!$('#templates').hidden) syncTemplates(now);
  if ($('#groupTools').open && !selected) showGroupSelection();
}
function changed(continuous = false) {
  // 连续输入时草稿稍后才写入，不能让刚才的「已保存」提示继续盖在新修改上。
  dismissMessage();
  draw();
  // 只延迟写草稿，错误提示在输入时就更新。等到失焦才收起提示会让下一次点击落空。
  if (!continuous || invalidEdit) { persist(); return; }
  clearTimeout(saveTimer); saveTimer = null;
  if (!validDraft()) return;
  saveTimer = setTimeout(persist, 350); historyButtons(); Projects.mark(true);
}
function refresh() {
  showBackground(); renderForms(); draw(); renderLayers(); showProperties();
}

// 模板只设置内置布局，不清空用户照片、自制组件和课程。
const palettes = {
  peach: {name:'杏桃晨光',top:'#ffdeaf',bottom:'#ff9280'},
  lagoon: {name:'深海蓝调',top:'#116c7a',bottom:'#07182e'},
};
const templateNames = {dusk:PRESETS.dusk, peach:palettes.peach.name, evening:'晚风', minimal:'薄荷数字', lagoon:palettes.lagoon.name, study:'上课日'};
for (const [key,{name,top,bottom}] of Object.entries(palettes)) {
  const button = document.createElement('button'); button.className = 'paletteChoice'; button.dataset.palette = key;
  button.innerHTML = `<i aria-hidden="true" style="background:linear-gradient(${top},${bottom})"></i>${name}`;
  button.onclick = () => { Object.assign(state.design.bg,{top,bottom}); showBackground(); changed(); };
  $('#paint').appendChild(button);
}
function template(id) {
  const d = defaults(id === 'study');
  if (id === 'minimal') {
    d.bg.id = 'black';
    Object.assign(d.clock, { y: 149, size: 104, face: 'light', color: '#acffcb' });
    d.date.y = 274;
  } else if (id === 'evening') {
    d.bg.id = 'moon'; Object.assign(d.clock, { y: 303, size: 79, face: 'serif' });
    d.date.y = 393;
  } else if (palettes[id]) {
    const {top,bottom} = palettes[id];
    Object.assign(d.bg,{id:'gradient',top,bottom});
    if (id === 'peach') {
      Object.assign(d.clock,{y:176,size:98,face:'serif',color:'#56202d'});
      Object.assign(d.date,{y:144,size:22,color:'#56202d',face:'bold'});
    } else {
      Object.assign(d.clock,{x:120,y:268,size:74,face:'mono',color:'#9cfbe9'});
      Object.assign(d.date,{x:120,y:359,size:21,color:'#e4ffff'});
    }
  }
  return d;
}
// 只比较模板控制的可见样式。切换作品、撤销或自行改动后不沿用上次点击的标记。
function currentTemplate() {
  const {bg} = state.design;
  if (bg.dim) return;
  return Object.keys(templateNames).find(id => {
    const d = template(id);
    if (bg.id !== d.bg.id || (bg.id === 'gradient' && (bg.top !== d.bg.top || bg.bottom !== d.bg.bottom))) return false;
    return Object.keys(builtins).every(key => {
      const item = state.design[key], base = d[key];
      if (!item.on) return !base.on;
      return !item.fontId && alpha(item) === 1 && item.face === base.face &&
        Object.entries(base).every(([prop,value]) => item[prop] === value);
    });
  });
}
let templateMinute;
function syncTemplates(now = beijingNow()) {
  const current = currentTemplate(), minute = `${now.date.getTime()}:${now.hour}:${now.minute}`;
  for (const btn of $('#templateList').children) {
    const id = btn.dataset.template;
    btn.setAttribute('aria-pressed', id === current);
    // 与大预览一起换分钟，只更换图像，不打断键盘焦点，也不把个人课程绘入缩略图。
    if (templateMinute === minute) continue;
    const {preview} = compose({...initial(), design:template(id)}, now);
    preview.setAttribute('aria-hidden','true'); btn.replaceChildren(preview, btn.lastElementChild);
  }
  templateMinute = minute;
}
for (const [id, label] of Object.entries(templateNames)) {
  const btn = document.createElement('button'); btn.className = 'tile'; btn.dataset.template = id;
  btn.innerHTML = `<span>${label}${id === 'study' ? ' · 课表' : ''}</span>`;
  btn.onclick = () => {
    const d = template(id); d.decor = state.design.decor;
    d.bg = { ...state.design.bg, id:d.bg.id, dim:0, ...(palettes[id] ? {top:d.bg.top,bottom:d.bg.bottom} : {}) };
    for (const key of Object.keys(builtins)) if (state.design[key].locked) d[key] = state.design[key];
    state.design = d; selected = ''; memberIndex = -1; refresh(); persist();
    if (id === 'study') { selectLayer('cards'); $('#back').focus({preventScroll:true}); }
  };
  $('#templateList').appendChild(btn);
}

// 背景
for (const [id, label] of Object.entries(PRESETS)) {
  const btn = document.createElement('button');
  btn.className = 'tile'; btn.dataset.bg = id; btn.innerHTML = `<span>${label}</span>`;
  btn.prepend(scene(id));
  btn.onclick = () => { state.design.bg.id = id; showBackground(); changed(); };
  $('#presets').appendChild(btn);
}
function browseWall(moving) {
  $('#stillChoices').hidden = $('#presets').hidden = moving; $('#movingChoices').hidden = !moving;
  const bg = state.design.bg;
  $('#crop').hidden = moving ? bg.id !== 'motion' || !!bg.wall.preset : bg.id !== 'photo';
  $('#browseStill').setAttribute('aria-pressed', !moving);
  $('#browseMoving').setAttribute('aria-pressed', moving);
}
$('#browseStill').onclick = () => browseWall(false);
$('#browseMoving').onclick = () => browseWall(true);
function selectWall(wall) {
  Object.assign(state.design.bg, {id:'motion', wall});
  pruneImages(); showBackground(); changed();
}
for (const [preset,label] of Object.entries(WALL_PRESETS)) {
  const btn = document.createElement('button');
  const wall = { preset, frames:[], period:333, loop:false };
  btn.className = 'tile'; btn.dataset.wall = preset; btn.innerHTML = `<span>${label}</span>`;
  btn.prepend(background({...defaults().bg, id:'motion', wall}, images, 2));
  btn.onclick = () => selectWall({...wall});
  $('#wallTiles').insertBefore(btn,$('#uploadWall'));
}
$('#uploadWall').onclick = () => $('#wallFile').click();
$('#wallFile').onchange = async e => {
  const files = [...e.target.files], bg = state.design.bg, old = bg.wall, id = bg.id, button = $('#uploadWall');
  e.target.value = '';
  if (!files.length) return;
  const label = [...button.childNodes], oldFrames = old?.frames;
  button.disabled = true; button.textContent = '正在处理…';
  try {
    const { frames, period, originalCount } = await Motion.read(files, true);
    const wall = {preset:'', frames, period, loop:false, zoom:100, panX:50, panY:50};
    Motion.validateWall(wall);
    const loaded = await decodeImages(frames);
    if (state.design.bg !== bg || bg.wall !== old || oldFrames !== old?.frames || bg.id !== id) return;
    loaded.forEach((img,src) => images.set(src,img)); selectWall(wall);
    tell(originalCount === frames.length ? `已导入 ${frames.length} 帧背景` : `已从 ${originalCount} 帧中抽取 ${frames.length} 帧背景`);
  } catch (err) { tell('背景导入失败：' + (err instanceof DOMException ? '无法解码，请检查动图是否完整' : err.message), true); }
  finally { button.disabled = false; button.replaceChildren(...label); }
};
// 分享只包含当前动图和取景。即使原工程带额外字段，也不带出照片、课表或贴纸。
function wallFields(wall) {
  Motion.validateWall(wall);
  const {preset,frames,period,loop,zoom,panX,panY} = wall;
  return preset ? {preset,frames,period,loop} : {preset,frames,period,loop,zoom,panX,panY};
}
$('#exportWall').onclick = () => {
  const {wall,dim} = state.design.bg;
  try { saveJSON({kind:'wall',wall:wallFields(wall),dim}, '动态背景.json'); }
  catch (err) { tell(err.message,true); }
};
$('#importWall').onclick = () => $('#wallPackage').click();
$('#wallPackage').onchange = async e => {
  const file = e.target.files[0], bg = state.design.bg, old = bg.wall, id = bg.id, oldFrames = old?.frames;
  e.target.value = '';
  if (!file) return;
  try {
    if (file.size > PART_BYTES) throw new Error('背景包不能大于 2 MiB');
    const data = parseFileJSON(await file.text());
    if (data?.kind !== 'wall' || !Number.isInteger(data.dim) || data.dim < 0 || data.dim > 85) throw new Error('请选择工坊保存的动态背景 JSON');
    const wall = wallFields(data.wall), loaded = await decodeImages(wall.frames);
    checkWallSize(wall.frames,loaded);
    if (state.design.bg !== bg || bg.wall !== old || oldFrames !== old?.frames || bg.id !== id) return;
    loaded.forEach((img,src) => images.set(src,img));
    bg.dim = data.dim; selectWall(wall); tell('已导入动态背景，原有组件不变');
  } catch (err) { tell('背景包导入失败：' + err.message,true); }
};
$('#reuseWall').onclick = () => selectWall(state.design.bg.wall);
$('#clearWall').onclick = () => {
  const bg = state.design.bg;
  if (bg.id === 'motion') bg.id = 'dusk';
  delete bg.wall; pruneImages(); showBackground(); changed();
};
function speedOptions(period, wall = false) {
  const speeds = wall ? [500,333,250,200] : [500,333,250,200,167,125,100];
  if (!speeds.includes(period)) speeds.push(period);
  return speeds.sort((a,b) => b-a).map(ms =>
    `<option value="${ms}" ${ms === period ? 'selected' : ''}>${+(1000/ms).toFixed(1)} 帧/秒</option>`).join('');
}
function showBackground() {
  const bg = state.design.bg;
  const moving = bg.id === 'motion', custom = moving && !bg.wall.preset;
  browseWall(moving);
  for (const btn of document.querySelectorAll('[data-wall]')) btn.setAttribute('aria-pressed', moving && btn.dataset.wall === bg.wall.preset);
  $('#clearWall').hidden = !bg.wall; $('#exportWall').hidden = !moving;
  $('#reuseWall').hidden = moving || !bg.wall;
  if (bg.wall) $('#reuseWall').textContent = '恢复' + (WALL_PRESETS[bg.wall.preset] || '我的动图');
  $('#wallEdit').hidden = !custom;
  if (custom) showFrames(true, bg.wall);
  else { $('#wallEdit').onclick = null; $('#wallEdit').replaceChildren(); }
  $('#wallSettings').hidden = !moving;
  if (moving) {
    $('#wallMode').value = bg.wall.loop ? 'loop' : 'once';
    $('#wallSpeed').innerHTML = speedOptions(bg.wall.period,true);
  }
  for (const btn of $('#presets').children) btn.setAttribute('aria-pressed', btn.dataset.bg === bg.id);
  $('#gradient').setAttribute('aria-pressed', bg.id === 'gradient');
  $('#uploadBg').setAttribute('aria-pressed', bg.id === 'photo');
  $('#bgName').textContent = moving ? WALL_PRESETS[bg.wall.preset] || `我的动图 · ${bg.wall.frames.length} 帧` :
    PRESETS[bg.id] || (bg.id === 'photo' ? (bg.drawing ? '手绘背景' : '我的照片') :
      Object.values(palettes).find(p => p.top === bg.top && p.bottom === bg.bottom)?.name || '自定义配色');
  $('#drawBg').lastChild.textContent = bg.id === 'photo' && bg.drawing ? '继续手绘' : '手绘背景';
  $('#reusePhoto').textContent = bg.drawing ? '恢复手绘背景' : '使用我的照片';
  $('#forgetPhoto').textContent = bg.drawing ? '移除手绘' : '移除照片';
  $('#exportBg').lastChild.textContent = moving ? '保存背景首帧' : '保存背景图';
  $('#photoTools').hidden = !bg.photo; $('#reusePhoto').hidden = bg.id === 'photo';
  $('#paint').hidden = bg.id !== 'gradient';
  for (const input of document.querySelectorAll('#wall input')) {
    input.value = (custom && input.closest('#crop') ? bg.wall : bg)[input.id];
    if (input.type === 'range') input.nextElementSibling.textContent = input.value + '%';
  }
}
$('#wall').oninput = e => {
  const input = e.target, bg = state.design.bg;
  if (input.id === 'wallMode') { bg.wall.loop = input.value === 'loop'; changed(); return; }
  if (input.id === 'wallSpeed') { bg.wall.period = +input.value; changed(); return; }
  const target = bg.id === 'motion' && input.closest('#crop') ? bg.wall : bg;
  target[input.id] = input.type === 'range' ? +input.value : input.value;
  if (['top','bottom'].includes(input.id)) $('#bgName').textContent = '自定义配色';
  if (input.type === 'range') input.nextElementSibling.textContent = input.value + '%';
  changed(true);
};
function editBackground(id) {
  state.design.bg.id = id; showBackground(); changed();
  $(id === 'gradient' ? '#paint' : '#crop').scrollIntoView({block:'nearest'});
}
$('#gradient').onclick = () => editBackground('gradient');
$('#reusePhoto').onclick = () => editBackground('photo');
$('#forgetPhoto').onclick = () => {
  const bg = state.design.bg;
  if (bg.id === 'photo') bg.id = 'dusk';
  bg.photo = ''; delete bg.drawing; pruneImages(); showBackground(); changed();
};
$('#exportBg').onclick = () => {
  try { tell(download(canvasToBytes(background(state.design.bg, images)), '表盘背景.png', 'image/png')); }
  catch (err) { tell(err.message, true); }
};
let imageTarget, imageOwner;
function pickPicture(target) {
  imageTarget = target; imageOwner = editItem();
  $('#picture').click();
}
$('#uploadBg').onclick = () => pickPicture('photo');
$('#addImage').onclick = () => pickPicture('sticker');
$('#picture').oncancel = () => { imageTarget = imageOwner = null; };
$('#picture').onchange = async e => {
  const file = e.target.files[0], target = imageTarget, photo = target === 'photo';
  const owner = state, item = imageOwner;
  imageTarget = imageOwner = null; e.target.value = '';
  if (!file) return;
  const url = URL.createObjectURL(file);
  try {
    if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 24*1024*1024) throw new Error('请选择 24 MB 以内的 PNG、JPG 或 WebP 图片');
    const img = await loadImage(url);
    if ((typeof target === 'function' || target === 'person') && Math.max(img.width,img.height) > 4096) {
      throw new Error('原图分辨率过高，请缩小后再导入');
    }
    if (typeof target === 'function') { await target(img); return; }
    if (target === 'person') {
      if (layer(selected) === item && item?.kind === 'motion') await useStill(item,img);
      return;
    }
    const scale = Math.min(1, (photo ? 1200 : 336) / Math.max(img.width, img.height));
    const c = canvas(img.width * scale, img.height * scale);
    ctxOf(c).drawImage(img, 0, 0, c.width, c.height);
    const data = c.toDataURL(photo ? 'image/jpeg' : 'image/png', .9);
    const reduced = await loadImage(data);
    if (state !== owner || (['icon','replace'].includes(target) && editItem() !== item)) return;
    if (photo) {
      delete state.design.bg.drawing;
      Object.assign(state.design.bg, { photo: data, zoom: 100, panX: 50, panY: 50 });
      images.set(data, reduced); editBackground('photo');
    } else if (target === 'icon' || target === 'replace') {
      images.set(data, reduced); prepareEdit().data = data; editChanged(); showProperties();
    } else {
      if (decorCount(state.design.decor) >= MAX_DECOR) throw new Error('最多添加 6 个自制组件');
      images.set(data, reduced); addDecor({ kind: 'image', data, size: 108 });
    }
    pruneImages();
  } catch (err) { tell(err.message, true); }
  finally { URL.revokeObjectURL(url); }
};
function pruneImages() {
  const used = new Set([...state.design.decor.flatMap(imageSources), ...backgroundSources(state.design.bg)]);
  for (const src of images.keys()) {
    if (!used.has(src)) images.delete(src);
  }
}

// 组件列表、属性面板与画布共用同一组选中对象。
function syncRow(row, key) {
  const item = layer(key), lock = row.querySelector('[data-lock]'), toggle = row.querySelector('input');
  row.querySelector('[data-layer]').dataset.layer = key;
  row.classList.toggle('off', item.on === false);
  toggle.dataset.toggle = key; toggle.checked = item.on !== false;
  lock.dataset.lock = key; lock.setAttribute('aria-pressed', !!item.locked);
  lock.title = item.locked ? '解锁位置' : '锁定位置';
  lock.innerHTML = icon(item.locked ? 'lockIcon' : 'unlockIcon');
  for (const btn of row.querySelectorAll('[data-shift]')) {
    btn.setAttribute('aria-disabled', !(btn.dataset.shift === 'up' ? row.previousElementSibling : row.nextElementSibling));
  }
}
function renderLayers() {
  const list = $('#layers'), decor = state.design.decor, motion = decor.findIndex(o => o.kind === 'motion');
  $('#addMotion').hidden = motion !== -1;
  function row(key, orderable = false) {
    const item = layer(key), name = esc(layerName(key));
    const symbol = builtins[key] ? builtins[key][1] : { text:'type', image:'photo', shape:'shapeIcon', group:'layersIcon', badge:'layersIcon', motion:'motionIcon' }[item.kind];
    return `<div class="layer">
      <button data-layer="${key}" class="${orderable ? 'orderableLabel' : ''}" title="编辑${name}">${icon(symbol)}<span>${name}</span></button>
      ${orderable ? `<button data-shift="up" title="上移一层" aria-label="上移${name}">${icon('raiseIcon')}</button>
        <button data-shift="down" title="下移一层" aria-label="下移${name}">${icon('lowerIcon')}</button>` : ''}
      <button data-lock="${key}" aria-label="锁定${name}的位置"></button>
      <label><input type="checkbox" data-toggle="${key}" aria-label="显示${name}"></label>
    </div>`;
  }
  // 实时读数、动图、静态装饰分层绘制。只给真正能互换层级的装饰提供上下移。
  const art = decor.map((_, i) => i).filter(i => i !== motion).reverse();
  list.innerHTML = Object.keys(builtins).map(key => row(key)).join('') + (decor.length ? `
    <div class="line layerHeading"><h3>自制组件</h3><small>${decorCount(decor)} / ${MAX_DECOR}</small></div>
    ${art.length > 1 ? '<p class="muted layerHelp">用箭头调整前后，实时读数始终在最前。</p>' : ''}
    ${motion === -1 ? '' : row('custom' + motion)}
    <div id="artLayers">${art.map(i => row('custom' + i, art.length > 1)).join('')}</div>` : '');
  for (const btn of list.querySelectorAll('[data-layer]')) {
    const key = btn.dataset.layer, item = layer(key);
    syncRow(btn.parentElement, key);
    if (!builtins[key] && ['image','shape','group'].includes(item.kind)) {
      const thumb = artThumb(item); thumb.setAttribute('aria-hidden', 'true');
      btn.querySelector('svg').replaceWith(thumb);
    }
  }
  renderGroupChoices();
}
function artThumb(item) {
  const art = measureArt(item), scale = 80 / Math.max(art.width,art.height);
  const thumb = canvas(art.width*scale,art.height*scale), ctx = ctxOf(thumb);
  ctx.scale(scale,scale); paintArt(ctx,art,-art.left,-art.top);
  return thumb;
}
function renderGroupChoices() {
  const keys = [...document.querySelectorAll('#layers [data-layer]')].map(el => el.dataset.layer);
  $('#groupMembers').innerHTML = keys.map(key => {
    const id = 'member' + (builtins[key] ? key : key.slice(6));
    return `<label class="choice" for="${id}"><input type="checkbox" id="${id}" value="${key}"><span></span></label>`;
  }).join('');
  showGroupSelection();
}
const picked = () => [...document.querySelectorAll('#groupMembers :checked')].map(el => el.value);
function showGroupSelection() {
  for (const el of document.querySelectorAll('#groupMembers input')) {
    const item = layer(el.value);
    if (!item) { el.checked = false; el.disabled = true; continue; }
    const reason = item.on === false ? '已隐藏' : item.locked ? '已锁定' : !boxes[el.value] ? '未显示' : '';
    el.disabled = !!reason;
    if (reason) el.checked = false;
    el.parentElement.classList.toggle('unavailable', !!reason);
    const label = builtins[el.value] ? layerName(el.value) : `${Number(el.value.slice(6))+1} · ${layerName(el.value)}`;
    el.nextElementSibling.textContent = (reason ? reason + ' · ' : '') + label;
    el.parentElement.title = el.nextElementSibling.textContent;
  }
  const checked = picked(), canGroup = checked.every(key => !builtins[key] && combinable.includes(layer(key).kind));
  $('#groupCount').textContent = checked.length ? `已选 ${checked.length} 项` : '';
  $('#makeGroup').disabled = checked.length < 2 || !canGroup;
  $('#groupHelp').textContent = canGroup ? '文字、图片、图形和自制数据组件可以组合。组合放在所选项的最上层。' : '所选项可以排列。内置读数、课表、动图和已有组合不能再组合。';
  for (const btn of document.querySelectorAll('[data-arrange]')) {
    btn.disabled = checked.length < (btn.dataset.arrange.startsWith('gap') ? 3 : 2);
  }
  for (const h of $('#handles').children) {
    h.classList.toggle('groupMember', !selected && $('#groupTools').open && !$('#widgets').hidden && checked.includes(h.dataset.key));
  }
}
$('#groupMembers').onchange = showGroupSelection;
$('#groupTools').ontoggle = showGroupSelection;
$('#makeGroup').onclick = () => {
  const keys = picked();
  if (keys.some(key => builtins[key])) return;
  const indices = keys.map(key => +key.slice(6)).sort((a,b) => a-b);
  const decor = state.design.decor, parts = indices.map(i => decor[i]);
  if (parts.length < 2 || parts.some(o => !combinable.includes(o.kind) || o.locked || o.on === false)) return;
  const group = {kind:'group',parts};
  anchorGroup(group);
  // 在最上方所选项的位置插入；未选项及组内成员各自保持原来的先后顺序。
  const top = indices[indices.length-1];
  decor[top] = group;
  for (let j = indices.length-2; j >= 0; j--) decor.splice(indices[j],1);
  $('#groupTools').open = false;
  changed(); selectLayer('custom' + decor.indexOf(group));
};
function anchorGroup(group) {
  const art = measureArt(group);
  group.x = art.left + Math.ceil(art.width/2); group.y = art.top;
  // 成员改变尺寸、旋转或拖到屏幕边缘后，把夹紧的真实坐标写回工程。
  for (const {part,left,top,canvas} of art.layers) { part.x = left+Math.ceil(canvas.width/2); part.y = top; }
}
function editItem() {
  const item = layer(selected);
  return memberIndex < 0 ? item : item.parts[memberIndex];
}
function editBox() { return memberIndex < 0 ? boxes[selected] : boxes[selected]?.members[memberIndex]; }
// 只在真正改动时将整组位移落实到成员坐标，单纯选中/退出不改工程或历史。
function positionMembers(group, box) {
  group.parts.forEach((part,i) => {
    const b = box.members[i]; part.x = b.x+Math.ceil(b.width/2); part.y = b.y;
  });
}
function prepareEdit() {
  if (memberIndex >= 0) positionMembers(layer(selected),boxes[selected]);
  return editItem();
}
function editChanged(continuous = false) {
  if (memberIndex >= 0) anchorGroup(layer(selected));
  changed(continuous);
}
function ungroup() {
  const group = layer(selected), box = boxes[selected];
  if (group.kind !== 'group' || !box || group.locked) return;
  positionMembers(group,box);
  state.design.decor.splice(Number(selected.slice(6)),1,...group.parts);
  changed(); selectLayer(''); tell('已拆开，可以分别编辑');
}
function shiftLayer(btn) {
  const row = btn.closest('.layer'), list = row.parentElement, up = btn.dataset.shift === 'up';
  const other = up ? row.previousElementSibling : row.nextElementSibling;
  if (!other) return;
  const key = row.querySelector('[data-layer]').dataset.layer, target = other.querySelector('[data-layer]').dataset.layer;
  const i = Number(key.slice(6)), j = Number(target.slice(6)), decor = state.design.decor;
  [decor[i], decor[j]] = [decor[j], decor[i]];
  const before = up ? other : other.nextElementSibling;
  if (list.moveBefore) list.moveBefore(row, before); else list.insertBefore(row, before);
  syncRow(row, target); syncRow(other, key); renderGroupChoices();
  changed(); btn.focus({preventScroll:true}); row.scrollIntoView({block:'nearest'});
  $('#moved').textContent = `${layerName(target)}已${up ? '上移' : '下移'}，从前往后第 ${[...list.children].indexOf(row)+1} 层`;
}
// 长面板切到另一个组件时，属性标题可能藏在吸顶预览或顶栏后面。
function revealPanel() {
  const panel = $('.panel'), top = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  if (panel.getBoundingClientRect().top < top) panel.scrollIntoView({block:'start'});
}
function selectLayer(key, index = -1) {
  const wasChild = memberIndex >= 0;
  selected = key; memberIndex = index;
  if (wasChild || index >= 0) draw();
  switchTab('widgets'); renderLayers(); showProperties();
  if (!drag && key && $('#viewZoom').value !== '1') centerView();
  if (!drag) revealPanel();
}
$('#layers').onclick = e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.dataset.layer) selectLayer(btn.dataset.layer);
  else if (btn.dataset.shift) shiftLayer(btn);
  else if (btn.dataset.lock) {
    const key = btn.dataset.lock, item = layer(key);
    item.locked = !item.locked; syncRow(btn.closest('.layer'), key); renderGroupChoices(); changed();
  }
};
$('#layers').onchange = e => {
  const key = e.target.dataset.toggle;
  layer(key).on = e.target.checked;
  syncRow(e.target.closest('.layer'), key); renderGroupChoices(); changed();
  if (key === 'cards' && e.target.checked) selectLayer(key);
};
// 与组件模板共用空行查找。放不下时仍允许叠放，不改变已有组件。
function insertY({x, y, width, height}) {
  const taken = Object.values(boxes).filter(b => b.x < x+width && x < b.x+b.width);
  const rows = [y, ...taken.map(b => b.y+b.height+8), 12, ...taken.map(b => b.y+b.height)];
  return rows.find(top => top <= H-12-height && taken.every(b => top >= b.y+b.height || top+height <= b.y))
    ?? clamp(y + 24 * state.design.decor.length, 12, H-12-height);
}
function addDecor(item) {
  const decor = state.design.decor;
  if (decorCount(decor) + members(item).length > MAX_DECOR) return tell('最多添加 6 个自制组件，组合按成员数计算', true);
  const next = { x: W/2, y: 194 + 32 * decor.length, ...item };
  // 只有新建的静态组件和读数卡片需要找位置，导入、收藏、复制都有指定坐标。
  if (item.x === undefined && combinable.includes(item.kind)) {
    const {left,top,width,height} = measureArt(next);
    next.y = insertY({x:left,y:top,width,height});
  }
  decor.push(next);
  changed(); selectLayer('custom' + (decor.length - 1));
  if (item.kind === 'text') {
    $('#caption').select();
    $('#caption').scrollIntoView({block:'nearest'});
  }
}
$('#addBadge').onclick = () => addDecor(Badge.create());
$('#addShape').onclick = () => addDecor({kind:'shape',shape:'round',size:210,height:74,color:'#142445',opacity:75,y:190});
$('#back').onclick = () => selectLayer(memberIndex >= 0 ? selected : '');
$('#addText').onclick = () => addDecor({ kind: 'text', text: '我的文字', color: state.design.clock.color, size: 28 });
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
  const single = o.frames.length === 1, sequence = o.frames.length > 1;
  return `<div id="motionChoices" class="trio">${Object.entries(Motion.presets).map(([key,name]) =>
    `<button class="effect" data-effect="${key}" aria-pressed="${o.preset === key}"><span>${name}</span></button>`).join('')}</div>
    <div class="pair" id="motionUploads"><button id="loadPerson">${icon('photo')}单图做动作</button>
      <button id="loadMotion" aria-describedby="motionInfo">${icon('upload')}导入动图</button></div>
    <p class="muted" id="motionInfo">${single ? '推荐透明人物图。动作会带动整张图片，拆成帧后可逐张调整。' :
      '可导入 GIF、动态 WebP，或按文件名排序的 2–16 张同尺寸图片。'}</p>
    <div class="poseLine"><label for="pose">动作</label><select id="pose" data-prop="pose">${Object.entries(Motion.poses)
      .filter(([key]) => !single || key !== 'natural').map(([key,label]) => `<option value="${key}" ${key === o.pose ? 'selected' : ''}>${label}</option>`).join('')}</select>
      <label class="choice"><input type="checkbox" id="flip" data-prop="flip" ${o.flip?'checked':''}>左右翻转</label></div>
    ${sequence ? '<div class="frameEdit" id="frameEdit"></div>' :
      '<button class="plain" id="splitPose">拆成 12 帧编辑</button>'}
    <div class="pair" id="motionSettings">
      <label class="field" for="motionMode">手环播放<select id="motionMode" data-prop="loop"><option value="once">亮屏播一次</option><option value="loop" ${o.loop?'selected':''}>亮屏时循环</option></select></label>
      <label class="field" for="motionSpeed">播放速度<select id="motionSpeed" data-prop="period">${speedOptions(o.period)}</select></label>
    </div>`;
}
function replaceMotion(item) {
  item[layerId] = layer(selected)[layerId];
  state.design.decor[Number(selected.slice(6))] = item;
  pruneImages(); changed(); renderLayers(); showProperties();
}
function frameButton(src) {
  const btn = document.createElement('button'), img = images.get(src);
  const scale = Math.min(1,120/Math.max(img.width,img.height));
  const thumb = canvas(img.width*scale, img.height*scale);
  ctxOf(thumb).drawImage(img,0,0,thumb.width,thumb.height); btn.append(thumb);
  return btn;
}
// 两种图层共用帧编辑器。只在更换素材时重建，调整顺序保留缩略图和键盘焦点。
function showFrames(wall, item) {
  const root = $(wall ? '#wallEdit' : '#frameEdit');
  root.innerHTML = `<div class="line"><span>点帧暂停编辑 · 首帧作封面</span><span class="frameNumber"></span></div>
    <div class="frameStrip"></div><div class="frameTools">${Object.entries({prev:'前移',next:'后移',copy:'复制',insert:'补帧',remove:'删除'})
      .map(([key,label]) => `<button data-edit="${key}" class="${key === 'remove'?'danger':''}">${label}</button>`).join('')}</div>`;
  const strip = root.querySelector('.frameStrip');
  strip.append(...item.frames.map(frameButton));
  syncFrames(wall);
  root.onclick = e => {
    const button = e.target.closest('button');
    if (!button || button.getAttribute('aria-disabled') === 'true' || (wall ? wallPlaying : playing)?.item !== item) return;
    if (button.dataset.edit === 'insert') {
      const before = item.frames, index = wall ? wallFrame : frame;
      pickPicture(async img => {
        // 局部贴纸透明留边，背景居中铺满。补帧不拉伸或改变原有帧的尺寸。
        const first = images.get(before[0]);
        if (!first) return;
        const scale = (wall ? Math.max : Math.min)(first.width/img.width,first.height/img.height);
        const w = img.width*scale, h = img.height*scale;
        const tile = canvas(first.width,first.height);
        ctxOf(tile).drawImage(img,(tile.width-w)/2,(tile.height-h)/2,w,h);
        const src = tile.toDataURL(wall ? 'image/jpeg' : 'image/png',.87), reduced = await loadImage(src);
        if (before === item.frames && (wall ? wallFrame : frame) === index) editFrame(wall,item,button,src,reduced);
      });
    } else if (button.dataset.edit) editFrame(wall,item,button);
    else {
      selectFrame(wall, +button.dataset.frame);
      paintPreviewFrame(); scheduleMotion();
    }
  };
}
function selectFrame(wall, index) {
  paused = true;
  if (wall) { wallDone = false; wallFrame = index; }
  else { motionDone = false; frame = index; }
}
function syncFrames(wall) {
  const root = $(wall ? '#wallEdit' : '#frameEdit'), strip = root?.querySelector('.frameStrip');
  if (!strip) return;
  const n = strip.children.length, index = wall ? wallFrame : frame, max = wall ? Motion.wallLimit : Motion.maxFrames;
  const active = paused && (wall ? wallPlaying : playing);
  root.querySelector('.frameNumber').textContent = active ? `${index+1} / ${n}` : `${n} 帧`;
  for (const [i,btn] of [...strip.children].entries()) {
    btn.dataset.frame = i; btn.setAttribute('aria-label', `暂停并预览${wall?'背景':'贴纸'}第 ${i+1} 帧`);
    if (active && index === i) btn.setAttribute('aria-current','true'); else btn.removeAttribute('aria-current');
  }
  const blocked = {prev:index === 0, next:index === n-1, copy:n >= max, insert:n >= max, remove:n <= 2};
  for (const btn of root.querySelectorAll('[data-edit]')) btn.setAttribute('aria-disabled', !active || blocked[btn.dataset.edit]);
}
function editFrame(wall, item, button, src, img) {
  if (!button.isConnected || !paused || (wall ? wallPlaying : playing)?.item !== item || button.getAttribute('aria-disabled') === 'true') return;
  const strip = button.closest('.frameEdit').querySelector('.frameStrip'), action = button.dataset.edit;
  const index = wall ? wallFrame : frame, frames = [...item.frames], node = strip.children[index];
  let next = index;
  if (action === 'remove') {
    frames.splice(index,1); next = Math.min(index,frames.length-1);
  } else if (action === 'copy' || action === 'insert') {
    next++; frames.splice(next,0,src || frames[index]);
  } else {
    next += action === 'prev' ? -1 : 1;
    frames.splice(next,0,frames.splice(index,1)[0]);
  }
  try { (wall ? Motion.validateWall : Motion.validate)({...item, frames}); }
  catch (err) { tell(err.message,true); return; }
  if (img) images.set(src,img);
  if (action === 'remove') node.remove();
  else if (action === 'copy' || action === 'insert') node.after(frameButton(frames[next]));
  else {
    const before = action === 'prev' ? node.previousElementSibling : node.nextElementSibling.nextElementSibling;
    if (strip.moveBefore) strip.moveBefore(node, before); else strip.insertBefore(node, before);
  }
  item.frames = frames; selectFrame(wall,next);
  pruneImages(); changed(); scheduleMotion();
  if (wall) $('#bgName').textContent = `我的动图 · ${frames.length} 帧`; else renderLayers();
  $('#moved').textContent = `${wall?'背景':'贴纸'}已${button.textContent}，当前第 ${next+1} 帧，共 ${frames.length} 帧`;
}
async function useStill(item, img) {
  try {
    if (state.design.decor.some(o => o.kind === 'motion' && o !== item)) throw new Error('已有动图贴纸，请先移除它再转换图片');
    const scale = Math.min(1,Motion.maxSide/Math.max(img.width,img.height));
    const tile = canvas(img.width*scale,img.height*scale);
    ctxOf(tile).drawImage(img,0,0,tile.width,tile.height);
    const src = tile.toDataURL('image/png'), reduced = await loadImage(src);
    if (layer(selected) !== item) return;
    const motion = { ...Motion.create(), x:item.x, y:item.y, on:item.on, locked:item.locked, size:Math.min(item.size,Motion.maxSide),
      preset:'', frames:[src], pose:'breathe', opacity:item.opacity };
    if (item.kind === 'motion') { motion.period = item.period; motion.loop = item.loop; }
    Motion.validate(motion); images.set(src,reduced); replaceMotion(motion);
    $('#pose')?.focus({preventScroll:true});
  } catch (err) { tell(err.message,true); }
}
async function splitPose(item) {
  try {
    // 直接取手环大小的透明图层，拆帧不会丢掉小图的亚像素动作，也不带背景或时间。
    if (playing?.item !== item) throw new Error('请先恢复表盘预览');
    const frames = Array.from({length:playing.data.count}, (_,i) => playing.frame(i,true).toDataURL('image/png'));
    const motion = {...item, frames, preset:'', pose:'natural', flip:false};
    Motion.validate(motion);
    const loaded = await decodeImages(frames);
    if (layer(selected) !== item) return;
    loaded.forEach((img,src) => images.set(src,img));
    replaceMotion(motion); paused = true; scheduleMotion();
    $('#frameEdit .frameStrip button').focus({preventScroll:true});
    $('#moved').textContent = '已拆成 12 帧，选中第 1 帧';
  } catch (err) { tell(err.message,true); }
}
$('#motionFile').onchange = async e => {
  const files = [...e.target.files], item = layer(selected), button = $('#loadMotion');
  e.target.value = '';
  if (!files.length || item?.kind !== 'motion') return;
  const label = [...button.childNodes], oldFrames = item.frames;
  button.disabled = true; button.textContent = '正在拆分动图…';
  try {
    const { frames, period, originalCount } = await Motion.read(files);
    const source = { frames, period, preset:'', pose:'natural', flip:false };
    Motion.validate({ ...item, ...source });
    const loaded = await decodeImages(frames);
    if (layer(selected) !== item || item.frames !== oldFrames || button !== $('#loadMotion')) return;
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
const alignments = { minX:'靠左', centerX:'水平居中', maxX:'靠右', minY:'靠上', centerY:'垂直居中', maxY:'靠下' };
$('#multiAlign').innerHTML = Object.entries(alignments).map(([id,label]) =>
  `<button data-arrange="${id}">${icon(id)}${label}</button>`).join('');
// 只移动选中的顶层锚点。使用预览的可见外框（含旋转），限制仍取最长日期、两张课卡等安全范围。
function arrange(action) {
  const keys = picked(), gap = action.startsWith('gap'), axis = action.slice(-1), prop = axis.toLowerCase();
  if (keys.length < (gap ? 3 : 2) || keys.some(k => !boxes[k] || layer(k).locked)) return;
  const rows = keys.map(key => {
    const item = layer(key), b = boxes[key], start = b[prop], length = axis === 'X' ? b.width : b.height;
    const offset = item[prop] - start;
    return {item, start, length, offset, min:b['min'+axis]-offset, max:b['max'+axis]-offset};
  });
  const first = Math.min(...rows.map(r => r.start)), last = Math.max(...rows.map(r => r.start+r.length));
  if (gap) {
    rows.sort((a,b) => a.start+a.length/2 - b.start-b.length/2);
    const total = rows.reduce((n,r) => n+r.length,0), end = rows[rows.length-1];
    const expand = last-first < total;
    let cursor = expand ? rows[0].min : first;
    const space = (expand ? end.max+end.length : last) - cursor - total;
    if (space < 0) return tell('这个方向放不下，请缩小组件或减少选择。',true);
    // 累计理想间距后取整，避免像素余数逐个累积到最后一项。
    rows.forEach((r,i) => { r.to = Math.round(cursor + i*space/(rows.length-1)); cursor += r.length; });
  } else {
    const factor = action.startsWith('min') ? 0 : action.startsWith('max') ? 1 : .5;
    for (const r of rows) r.to = Math.round(first+(last-first-r.length)*factor);
  }
  // 必要时整体平移；若各项的可移动区间不相交，保持原样，不逐项夹紧破坏对齐。
  const low = Math.max(...rows.map(r => r.min-r.to)), high = Math.min(...rows.map(r => r.max-r.to));
  if (low > high) return tell('没有足够的安全空间，请调整大小或减少选择。',true);
  const shift = clamp(0,low,high);
  if (rows.every(r => r.start === r.to+shift)) return tell('所选组件已按此方式排列');
  for (const r of rows) r.item[prop] = r.to+shift+r.offset;
  changed(); $('#moved').textContent = `已排列 ${rows.length} 个组件`;
}
$('#groupTools').onclick = e => {
  const btn = e.target.closest('[data-arrange]');
  if (btn) arrange(btn.dataset.arrange);
};
function centerY(b) { return Math.round((H - b.height) / 2); }
function options(choices, value) {
  return Object.entries(choices).map(([key,text]) => `<option value="${key}" ${value === key ? 'selected' : ''}>${text}</option>`).join('');
}
const componentNames = {text:'自制文字', image:'图片贴纸', badge:'自制数据组件', motion:'动图贴纸', shape:'基础图形', group:'组合组件'};
const percentProps = ['opacity','zoom','panX','panY','groupScale'];
// 百分比是本次选中时的编辑参照，写入工程的仍是各成员实际尺寸和坐标。
let scaleSession;
function beginGroupScale(item,b) {
  return {item, x:item.x, y:item.y, percent:100, ...createGroupScale(item,b)};
}
function scaleGroup(value) {
  const s = scaleSession;
  s.percent = s.apply(value); s.x = s.item.x; s.y = s.item.y;
}
const unit = key => key === 'angle' ? '°' : percentProps.includes(key) ? '%' : '';
function fieldValue(key) {
  const b = editBox();
  if (key === 'groupScale') return scaleSession?.percent ?? 100;
  if (memberIndex >= 0 && b && (key === 'x' || key === 'y')) return key === 'x' ? b.x+Math.ceil(b.width/2) : b.y;
  return editItem()[key] ?? styleDefaults[key];
}
const radiusLimit = o => Math.floor(Math.min(o.size,o.height)/2);
function showProperties() {
  const pane = $('#properties'), b = editBox(), child = memberIndex >= 0;
  scaleSession = null;
  $('#inspector').hidden = !selected; $('#catalog').hidden = !!selected;
  $('#semester').hidden = !['week', 'cards'].includes(selected) && !(selected.startsWith('custom') && usesWeek(editItem()));
  $('#classes').hidden = selected !== 'cards';
  $('#back').textContent = child ? '‹ 返回组合' : '‹ 全部组件';
  $('#collectPart').hidden = $('#exportPart').hidden = child;
  $('#editingMember').hidden = !child;
  if (child) $('#editingMember').textContent = `组内编辑 · ${memberIndex+1} / ${layer(selected).parts.length}`;
  if (!selected) { pane.replaceChildren(); return; }
  const o = editItem(), kind = builtins[selected] ? selected : o.kind;
  if (kind === 'group' && b && !o.locked) scaleSession = beginGroupScale(o,b);
  const title = builtins[selected] ? layerName(selected) : componentNames[kind];
  const range = (label, key, low, high) => {
    const value = Math.min(high,fieldValue(key));
    return `<label class="range" for="edit-${key}">${label}<input id="edit-${key}" type="range" data-prop="${key}" min="${low}" max="${high}" value="${value}"><output>${value}${unit(key)}</output></label>`;
  };
  const max = kind === 'date' && !o.short ? 24 : sizes[kind]?.[1];
  const full = !child && !builtins[selected] && decorCount(state.design.decor) + members(o).length > MAX_DECOR;
  const faceField = `<label class="field" for="fontFace">字体<select id="fontFace" data-prop="face">${options(kind === 'clock' ? FACES : {'':'默认', ...FACES},o.fontId ? null : o.face)}${FontBank.options(o)}</select></label>`;
  const sizeName = {motion:'动图大小',image:'图片大小',badge:'组件宽度',shape:'宽度'}[kind] || '字号';
  pane.innerHTML = `<div class="line layerTitle"><h3>${title}</h3>
      ${!child && !builtins[selected] && kind !== 'motion' ? `<button class="plain" id="copyDecor" ${full ? 'disabled title="最多添加 6 个自制组件，组合按成员数计算"' : ''}>${icon('copyIcon')}复制</button>` : ''}
      ${child || builtins[selected] ? '' : '<button class="plain danger" id="delDecor">移除组件</button>'}</div>
    ${child ? '' : `<div class="layerChoices"><label class="choice"><input type="checkbox" data-prop="on" ${o.on !== false ? 'checked' : ''}>显示在表盘上</label>
      <label class="choice"><input type="checkbox" data-prop="locked" ${o.locked ? 'checked' : ''}>锁定位置</label></div>`}
    ${full && kind !== 'motion' ? '<p class="muted">复制后会超过 6 项，组合按成员数计算。</p>' : ''}
    ${kind === 'clock' ? `<p class="muted">手环按北京时间显示，表盘唤醒时和每分钟刷新。</p>
      <div class="pair">${faceField}<label class="field">时间格式<select data-prop="twelve"><option value="24">24 小时制</option><option value="12" ${o.twelve?'selected':''}>12 小时制</option></select></label></div>` : ''}
    ${kind === 'badge' ? Badge.fields(o) : ''}
    ${kind === 'motion' ? (o.on === false ? '<p class="muted">勾选「显示在表盘上」后可预览和编辑动图。</p>' : motionFields(o)) : ''}
    ${kind === 'image' ? `<button id="replaceImage">替换图片</button><fieldset class="cropTools"><legend class="sr">图片裁剪</legend>
      <div class="line"><label for="imageCrop">裁剪</label><select id="imageCrop" data-prop="crop">${options(CROPS,o.crop)}</select><button class="plain" id="resetCrop">还原</button></div>
      ${range('放大取景','zoom',100,300)}${range('左右取景','panX',0,100)}${range('上下取景','panY',0,100)}</fieldset>` : ''}
    ${scaleSession ? `<div class="groupScaleFields">${range('整体缩放','groupScale',scaleSession.min,scaleSession.max)}
      <small>${scaleSession.min === scaleSession.max ? '已达到成员尺寸限制，可单独调整成员。' : '以本次选中时的大小为 100%，移动后重新计算。'}</small></div>` : ''}
    ${kind === 'group' ? `<p class="muted">${o.locked || o.on === false ? '先显示并解锁组合，再编辑其中一项。' : '点一项单独修改，其他成员留在原位。'}</p>
      <div class="memberButtons">${o.parts.map((part,i) => `<button data-member="${i}" ${!b || o.locked ? 'disabled' : ''}><span>${i+1} · ${esc(partName(part))}</span><small>编辑 ›</small></button>`).join('')}</div>
      <button id="ungroup" ${!b || o.locked ? 'disabled' : ''}>拆开组合</button>
      <p class="muted">要单独删除、复制或调整层级，请先拆开组合。</p>` : ''}
    ${kind === 'shape' ? `<fieldset><legend class="sr">选择图形</legend><div class="shapePicker">${Object.entries(SHAPES).map(([id,name]) =>
      `<label for="shape-${id}" class="${id === o.shape ? 'picked' : ''}"><input type="radio" name="shape" data-prop="shape" id="shape-${id}" value="${id}" ${id === o.shape ? 'checked' : ''}><i class="${id === 'line' ? 'stroke' : id}" aria-hidden="true"></i>${name}</label>`).join('')}</div></fieldset>` : ''}
    ${kind === 'text' ? `<label class="field">文字内容<input id="caption" data-prop="text" maxlength="48" value="${esc(o.text)}"></label>` : ''}
    ${kind === 'date' ? `<label class="choice"><input type="checkbox" data-prop="short" ${o.short ? '' : 'checked'}>显示年份和时段</label>` : ''}
    ${kind !== 'clock' && lettering.includes(kind) ? faceField : ''}
    ${lettering.includes(kind) ? FontBank.tools(o) : ''}
    ${sizes[kind] ? range(sizeName,'size',sizes[kind][0],max) : ''}
    ${kind === 'shape' ? range(o.shape === 'line' ? '粗细' : '高度','height',1,o.shape === 'line' ? 24 : 320) : ''}
    ${kind === 'shape' && o.shape === 'round' ? range('圆角','radius',0,radiusLimit(o)) : ''}
    ${lettering.includes(kind) || kind === 'shape' ? `<label class="choice colorChoice"><input type="color" data-prop="color" value="${o.color}">${kind === 'shape' ? '填充颜色' : '文字颜色'}</label>` : ''}
    ${sizes[kind] ? range('不透明度','opacity',0,100) : ''}
    ${rotatable.includes(kind) ? `${range('旋转角度','angle',-180,180)}<div class="angleTools">
      <button data-turn="-90">左转 90°</button><button data-turn="0">回正</button><button data-turn="90">右转 90°</button></div>` : ''}
    ${!child && kind === 'image' ? '<button id="animateImage">把图片变成动图</button>' : ''}
    ${b ? `<fieldset ${o.locked ? 'disabled' : ''}><legend class="sr">组件位置</legend>
      ${range('左右位置','x',b.minX,b.maxX)}${range('上下位置','y',b.minY,b.maxY)}
      <div class="alignTools">${Object.entries(alignments).map(([id,label]) =>
        `<button data-align="${id}">${icon(id)}${label}</button>`).join('')}</div></fieldset>` : ''}
    ${kind === 'motion' ? '<p class="motionNote">实验功能 · 每张表盘限一个动图贴纸，可与动态背景叠加。循环播放可能更耗电。</p>' : ''}`;
  if (kind === 'motion') {
    for (const btn of pane.querySelectorAll('[data-effect]')) btn.prepend(effectThumb(btn.dataset.effect));
    if ($('#frameEdit')) showFrames(false,o);
  }
  if (kind === 'image') syncCrop(o);
  if (kind === 'group') {
    if (scaleSession) $('#edit-groupScale').disabled = scaleSession.min === scaleSession.max;
    syncResize();
  }
}
function syncCrop(item) {
  const img = images.get(item.data), aspect = cropAspect(item,img);
  const zoomed = item.zoom > 100;
  $('#edit-panX').disabled = !zoomed && img.width/img.height <= aspect;
  $('#edit-panY').disabled = !zoomed && img.width/img.height >= aspect;
}
function syncPosition() {
  const b = editBox();
  // 组合移动后重新取实际位置为基准，下一次调大小不能跳回旧位置。
  if (b && scaleSession && editItem() === scaleSession.item &&
      (scaleSession.x !== editItem().x || scaleSession.y !== editItem().y)) {
    scaleSession = beginGroupScale(editItem(),b);
  }
  for (const el of document.querySelectorAll('#properties input[type=range]')) {
    const prop = el.dataset.prop;
    if (prop === 'groupScale' && scaleSession) { el.min = scaleSession.min; el.max = scaleSession.max; }
    if (b && prop === 'x') { el.min = b.minX; el.max = b.maxX; }
    if (b && prop === 'y') { el.min = b.minY; el.max = b.maxY; }
    if (prop === 'radius') el.max = radiusLimit(editItem());
    el.value = fieldValue(prop); el.nextElementSibling.textContent = el.value + unit(prop);
  }
  if ($('#imageCrop')) syncCrop(editItem());
}
function turnTo(angle, continuous) {
  const o = prepareEdit(), box = editBox();
  if (angle) o.angle = angle; else delete o.angle;
  // y 是外框顶边，旋转时固定视觉中心；贴近边缘时仍按手环安全区夹紧。
  if (box && !o.locked) o.y += Math.floor(box.height/2) - Math.floor(decoration(o).height/2);
  editChanged(continuous); syncPosition();
}
$('#properties').oninput = e => {
  const el = e.target, prop = el.dataset.prop;
  if (el.id === 'fontRights') { $('#importFont').disabled = !el.checked; return; }
  if (!prop) return;
  if (prop === 'groupScale') {
    if (scaleSession && scaleSession.item === editItem() && editBox() && !editItem().locked) {
      scaleGroup(+el.value); changed(true); syncPosition();
    }
    return;
  }
  if (prop === 'angle') { turnTo(+el.value,true); return; }
  if (prop === 'face' && el.value.startsWith('local:')) { FontBank.choose(el.value.slice(6)); return; }
  const o = prepareEdit();
  if (prop === 'shape' && o.kind === 'shape') {
    if (el.value === 'line') o.height = 4;
    else if (o.shape === 'line') o.height = 74;
    o.shape = el.value; editChanged(); showProperties(); $('#shape-'+o.shape).focus({preventScroll:true}); return;
  }
  if (prop === 'pose' || prop === 'flip') {
    replaceMotion({...o, [prop]:prop === 'flip' ? el.checked : el.value});
    $(`[data-prop="${prop}"]`).focus({preventScroll:true}); return;
  }
  if (prop === 'on' || prop === 'locked') { o[prop] = el.checked; renderLayers(); }
  else if (prop === 'face') {
    delete o.fontId;
    if (!el.value) delete o.face; else o.face = el.value;
  }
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
  editChanged(['text','range','color'].includes(el.type)); syncPosition();
  if (prop === 'text') $(`[data-layer="${selected}"] span`).textContent = layerName(selected);
  if (['short', 'source', 'on', 'locked', 'face'].includes(prop)) {
    showProperties(); $(`[data-prop="${prop}"]`)?.focus({preventScroll:true});
  }
};
$('#properties').onclick = e => {
  const effect = e.target.closest('[data-effect]'), align = e.target.closest('[data-align]')?.dataset.align;
  const member = e.target.closest('[data-member]'), turn = e.target.closest('[data-turn]');
  if (member) {
    selectLayer(selected,+member.dataset.member);
    $('#back').focus({preventScroll:true});
  } else if (turn) {
    const delta = +turn.dataset.turn, value = (editItem().angle || 0) + delta;
    turnTo(!delta ? 0 : value > 180 ? value-360 : value < -180 ? value+360 : value, false);
  } else if (align) {
    const b = editBox();
    if (!b || editItem().locked) return;
    const item = prepareEdit();
    if (align.endsWith('X')) item.x = align === 'centerX' ? W/2 : b[align];
    else item.y = align === 'centerY' ? centerY(b) : b[align];
    editChanged(); syncPosition();
    if (viewZoom.value !== '1') centerView();
  } else if (e.target.closest('#copyDecor')) {
    const item = layer(selected), b = boxes[selected], copy = component(item.kind, item);
    copy.x += copy.x + 12 > (b?.maxX ?? W) ? -12 : 12;
    copy.y += copy.y + 20 > (b?.maxY ?? H) ? -20 : 20;
    addDecor({kind:item.kind, ...copy});
  } else if (effect) {
    const preset = effect.dataset.effect;
    replaceMotion({ ...layer(selected), preset, frames:[], pose:'natural', flip:false });
    $(`[data-effect="${preset}"]`).focus({preventScroll:true});
  } else if (e.target.closest('#loadMotion')) $('#motionFile').click();
  else if (e.target.closest('#loadPerson')) pickPicture('person');
  else if (e.target.id === 'replaceImage') pickPicture('replace');
  else if (e.target.id === 'importFont') FontBank.pick();
  else if (e.target.id === 'removeFont') FontBank.remove(e.target);
  else if (e.target.id === 'animateImage') {
    const item = layer(selected);
    useStill(item, item.angle || isCropped(item) ? decoration({...item,size:Motion.maxSide}) : images.get(item.data));
  }
  else if (e.target.id === 'resetCrop') {
    const item = prepareEdit();
    for (const key of ['crop','zoom','panX','panY']) delete item[key];
    editChanged(); showProperties(); $('#resetCrop').focus({preventScroll:true});
  } else if (e.target.id === 'ungroup') ungroup();
  else if (e.target.id === 'splitPose') splitPose(layer(selected));
  else if (e.target.id === 'badgeImage') pickPicture('icon');
  else if (e.target.id === 'clearBadgeImage') {
    prepareEdit().data = ''; pruneImages(); editChanged(); showProperties();
  } else if (e.target.id === 'delDecor') {
    state.design.decor.splice(Number(selected.slice(6)), 1); pruneImages(); selected = '';
    refresh(); persist();
  }
};
$('#resetLayout').onclick = () => {
  const d = state.design, base = defaults();
  for (const key of Object.keys(builtins)) {
    if (d[key].locked || !d[key].on) continue;
    d[key].x = base[key].x; d[key].y = base[key].y;
  }
  d.decor.forEach((item, i) => {
    if (item.locked || item.on === false) return;
    item.x = W/2; item.y = 194 + 32*i;
  });
  changed(); syncPosition(); tell('已重置位置，跳过锁定和隐藏的组件');
};

const handles = $('#handles');
// 视窗缩放独立于工程和背景取景，画布本身始终为 336 × 480。
const stageView = $('#stageView'), panMode = $('#panMode'), viewZoom = $('#viewZoom');
function centerView() {
  const box = $('#widgets').hidden ? null : editBox();
  const screen = handles.getBoundingClientRect(), view = stageView.getBoundingClientRect();
  const x = box ? (box.x + box.width/2) / W : .5, y = box ? (box.y + box.height/2) / H : .5;
  stageView.scrollLeft += screen.left + x*screen.width - view.left - stageView.clientWidth/2;
  stageView.scrollTop += screen.top + y*screen.height - view.top - stageView.clientHeight/2;
}
function setPan(on) {
  stageView.classList.toggle('panning',on); handles.inert = on;
  panMode.setAttribute('aria-pressed',on);
  $('#viewHint').textContent = on ? '拖动画布，再点平移恢复编辑' : '点按编辑，拖动或用方向键移动';
  if (latest) Projects.mark();
  syncResize();
}
panMode.onclick = () => setPan(!stageView.classList.contains('panning'));
viewZoom.onchange = () => {
  const zoomed = viewZoom.value !== '1';
  $('.stage').classList.toggle('zoomed',zoomed);
  stageView.style.setProperty('--mag',viewZoom.value); panMode.hidden = !zoomed;
  setPan(false); centerView();
};
let panStart;
stageView.onpointerdown = e => {
  if (e.pointerType !== 'mouse' || e.button || viewZoom.value === '1' || e.target.closest('.handle,#resizeHandle')) return;
  panStart = {x:stageView.scrollLeft+e.clientX,y:stageView.scrollTop+e.clientY,id:e.pointerId};
  stageView.classList.add('grabbing'); stageView.setPointerCapture(e.pointerId);
};
stageView.onpointermove = e => {
  if (e.pointerId !== panStart?.id) return;
  stageView.scrollLeft = panStart.x-e.clientX; stageView.scrollTop = panStart.y-e.clientY;
};
stageView.onlostpointercapture = e => {
  if (e.pointerId === panStart?.id) { panStart = null; stageView.classList.remove('grabbing'); }
};
handles.onpointerdown = e => {
  if (sizing || e.button !== 0 || !e.isPrimary || !e.target.dataset.key) return;
  const key = e.target.dataset.key, item = layer(key), rect = handles.getBoundingClientRect();
  if (item.locked) return;
  if (saveTimer) persist();
  const child = memberIndex >= 0 && key === selected;
  drag = { id: e.pointerId, key, x:child ? fieldValue('x') : item.x, y:child ? fieldValue('y') : item.y,
    startX: e.clientX, startY: e.clientY, rect,
    // 拖组内成员时会改写其他成员的参考坐标，取消必须整组恢复。
    before:(child ? [item,...item.parts] : [item]).map(o => [o,o.x,o.y]) };
  e.target.setPointerCapture(e.pointerId);
  if (!child) selectLayer(key);
};
handles.onpointermove = e => {
  if (!drag || drag.id !== e.pointerId || selected !== drag.key) return;
  const b = editBox();
  if (!b || editItem().locked) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < (e.pointerType === 'touch' ? 5 : 2)) return;
  drag.moved = true;
  const x = Math.round(drag.x + (e.clientX - drag.startX) * W / drag.rect.width);
  const y = Math.round(drag.y + (e.clientY - drag.startY) * H / drag.rect.height);
  // 仅拖动吸附，滑杆和方向键仍可精调到中心旁的任意一像素。
  const snapX = Math.abs(x - W/2) <= 5, snapY = Math.abs(y - centerY(b)) <= 5;
  handles.classList.toggle('snapX', snapX); handles.classList.toggle('snapY', snapY);
  const item = prepareEdit();
  item.x = snapX ? W/2 : x; item.y = snapY ? centerY(b) : y;
  if (memberIndex >= 0) anchorGroup(layer(selected));
  draw(); syncPosition();
};
function endMove(e) {
  if (!drag || e.pointerId !== drag.id) return;
  handles.classList.remove('snapX', 'snapY');
  const { key, x, y, moved, before } = drag; drag = null;
  if (!moved && e.type === 'pointerup') revealPanel();
  if (!moved || selected !== key || !editItem()) return;
  if (e.type !== 'pointerup' || (fieldValue('x') === x && fieldValue('y') === y)) {
    for (const [item,left,top] of before) { item.x = left; item.y = top; }
    draw(); syncPosition(); return;
  }
  persist(); $('#moved').textContent = `${layerName(key)}位置已更新`;
}
handles.onpointerup = handles.onpointercancel = handles.onlostpointercapture = endMove;
handles.onclick = e => { if (e.target.dataset.key && ($('#widgets').hidden || selected !== e.target.dataset.key)) selectLayer(e.target.dataset.key); };
handles.onkeydown = e => {
  const key = e.target.dataset.key;
  const delta = {ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
  if (!delta || !key) return;
  e.preventDefault();
  if (layer(key).locked) return;
  if (selected !== key || $('#widgets').hidden) selectLayer(key);
  const item = prepareEdit();
  item.x += delta[0]; item.y += delta[1]; editChanged(true); syncPosition();
  $('#moved').textContent = `${layerName(key)}已移动`;
};
handles.onkeyup = e => { if (saveTimer && e.key.startsWith('Arrow')) persist(); };

// 手柄在屏幕圆角裁切之外，不参与画布合成。缩放按起点的像素比例计算，不累计每帧的舍入误差。
const grip = $('#resizeHandle');
let sizing, sized;
function syncResize() {
  const b = editBox();
  const groupReady = scaleSession && scaleSession.item === editItem() && scaleSession.min !== scaleSession.max;
  grip.hidden = !b || $('#widgets').hidden || handles.inert || layer(selected).locked || (!groupReady && !sizes[builtins[selected] ? selected : editItem().kind]);
  if (!handles.inert) $('#viewHint').textContent = grip.hidden ? '点按编辑，拖动或用方向键移动' : '拖动组件移动，拖右下角缩放';
  if (grip.hidden) return;
  grip.style.left = `${100*(b.x+b.width)/W}%`;
  grip.style.top = `${100*(b.y+b.height)/H}%`;
}
function sizeStart() {
  const item = editItem(), kind = builtins[selected] ? selected : item.kind;
  if (kind === 'group') return {item, scale:scaleSession, size:scaleSession.percent};
  const [min, max] = sizes[kind];
  let limit = kind === 'date' && !item.short ? 24 : max;
  if (kind === 'shape') limit = Math.min(max, Math.floor(item.size * (item.shape === 'line' ? 24 : 320) / item.height));
  return {item, size:item.size, height:item.height, x:fieldValue('x'), y:fieldValue('y'), min, limit};
}
function resizeTo(start, value) {
  if (start.scale) { scaleGroup(Math.round(value)); draw(); syncPosition(); return; }
  const size = clamp(value,start.min,start.limit);
  if (size === start.item.size) return;
  const item = prepareEdit();
  item.size = size; item.x = start.x; item.y = start.y;
  if (item.kind === 'shape') item.height = Math.max(1,Math.round(start.height*size/start.size));
  if (memberIndex >= 0) anchorGroup(layer(selected));
  draw(); syncPosition();
}
grip.onpointerdown = e => {
  if (e.button || !e.isPrimary || drag || sizing || grip.hidden) return;
  if (saveTimer) persist();
  const b = editBox(), group = layer(selected);
  sized = false;
  sizing = {...sizeStart(), id:e.pointerId, clientX:e.clientX, clientY:e.clientY,
    rect:handles.getBoundingClientRect(), dx:b.width/2, dy:b.height,
    // 组内缩放会重算整组锚点。取消手势时还原原始参考坐标，而不重写工程。
    before:(memberIndex < 0 ? [group] : [group,...group.parts]).map(item => [item,{...item}])};
  grip.setPointerCapture(e.pointerId);
};
grip.onpointermove = e => {
  const s = sizing;
  if (e.pointerId !== s?.id || grip.hidden || s.item !== editItem()) return;
  const x = e.clientX-s.clientX, y = e.clientY-s.clientY;
  if (!sized && Math.hypot(x,y) < (e.pointerType === 'touch' ? 5 : 3)) return;
  sized = true;
  // 组件用上沿中点定位。把手势投影到从锚点到右下角的对角线，旋转后同样按可见外框操作。
  const ratio = (x*W/s.rect.width*s.dx + y*H/s.rect.height*s.dy) / (s.dx*s.dx+s.dy*s.dy);
  resizeTo(s, s.size*(1+ratio));
};
function endResize(e) {
  if (e.pointerId !== sizing?.id) return;
  const s = sizing; sizing = null;
  if (!sized || s.item !== editItem()) return;
  if (s.scale) {
    if (s.scale !== scaleSession) return;
    if (e.type === 'pointercancel') resizeTo(s,s.size);
    else if (s.scale.percent !== s.size) { persist(); $('#moved').textContent = `组合已缩放至 ${s.scale.percent}%`; }
    return;
  }
  if (e.type === 'pointercancel' || s.item.size === s.size) {
    for (const [item,old] of s.before) Object.assign(item,old);
    draw(); syncPosition(); return;
  }
  persist(); $('#moved').textContent = `组件大小已调整为 ${s.item.size} 像素`;
}
grip.onpointercancel = grip.onlostpointercapture = endResize;
grip.onkeydown = e => {
  const step = {ArrowLeft:-1, ArrowDown:-1, ArrowRight:1, ArrowUp:1}[e.key];
  if (!step || grip.hidden || sizing) return;
  e.preventDefault();
  const start = sizeStart(); resizeTo(start,start.size+step); persist();
  $('#moved').textContent = start.scale ? `组合已缩放至 ${start.scale.percent}%` : `组件大小 ${start.item.size} 像素`;
};
grip.onclick = e => {
  if (e.detail && sized) return;
  const slider = $('#edit-groupScale') || $('#edit-size');
  slider?.focus({preventScroll:true}); slider?.scrollIntoView({block:'nearest'});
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
  const limit = obj.design || obj.kind === 'group' ? PROJECT_BYTES : PART_BYTES;
  const encoder = new TextEncoder();
  let bytes = encoder.encode(JSON.stringify(obj, null, 2));
  // 不让缩进把本来能打开的工程挤过上限；超限时仍可抢救原始数据，但不能当作可恢复的备份。
  if (bytes.length > limit) bytes = encoder.encode(JSON.stringify(obj));
  const receipt = download(bytes,name,'application/json');
  if (bytes.length > limit) {
    const tip = obj.design ? '请减少图片或动图帧后再导出。' : '请换用较小的图片后再导出。';
    tell(`${receipt}。超过 ${limit/1024/1024} MiB，文件无法直接导回。${tip}`,true);
  } else tell(receipt);
}
const isCropped = item => (item.crop && item.crop !== 'original') || item.zoom > 100;
// 从白名单构造独立快照。复制和本机收藏可重新取景；对外分享只提供裁剪后的像素。
function component(key, item, share = false) {
  if (key === 'group') {
    if (!Array.isArray(item.parts) || item.parts.length < 2 || item.parts.length > MAX_DECOR ||
        item.parts.some(p => !combinable.includes(p?.kind) || p.on === false || p.locked)) throw new Error('组合只能包含 2–6 个可见且未锁定的文字、图片、图形或数据组件');
    return { x:item.x, y:item.y, parts:item.parts.map(p => ({kind:p.kind,...component(p.kind,p,share)})) };
  }
  const keys = builtins[key] ? Object.keys(defaults()[key]) : {
    text: ['x','y','size','text','color'], image: ['x','y','size','data','crop','zoom','panX','panY'],
    shape: ['x','y','size','height','radius','color','shape'],
    badge: ['x','y', ...Object.keys(Badge.create())],
    motion: ['x','y', ...Object.keys(Motion.create())],
  }[key];
  if (lettering.includes(key) && key !== 'clock') keys.push('face');
  if (lettering.includes(key)) keys.push('fontId');
  if (rotatable.includes(key)) keys.push('angle');
  if (key !== 'cards') keys.push('opacity');
  const copy = {};
  for (const field of keys) if (item[field] !== undefined) copy[field] = item[field];
  if (key === 'image' && share && isCropped(item)) {
    copy.data = cropImage(item).toDataURL('image/png');
    for (const field of ['crop','zoom','panX','panY']) delete copy[field];
  }
  return copy;
}
function selectedPart(share = false) {
  const item = layer(selected), kind = builtins[selected] ? selected : item.kind;
  return { kind, component:component(kind,item,share) };
}
$('#exportPart').onclick = () => {
  try { saveJSON(selectedPart(true), '表盘组件.json'); }
  catch (err) { tell(err.message, true); }
};
async function insertPart({kind, component:raw}) {
  if (![...Object.keys(builtins),...combinable,'motion','group'].includes(kind) || !raw) throw new Error('请选择表盘组件 JSON');
  const item = component(kind,raw), design = defaults();
  if (builtins[kind]) {
    design[kind] = item; checkDesign(design);
    const owner = state; await FontBank.prepare(design);
    if (owner !== state) throw new Error('工程已切换，请重新选择组件');
    const current = state.design[kind];
    if (current.locked) Object.assign(item, { x:current.x, y:current.y, locked:true });
    state.design[kind] = { ...item, on:true }; changed(); selectLayer(kind);
  } else {
    item.kind = kind; design.decor = [item]; checkDesign(design);
    const owner = state, loaded = await decodeImages(imageSources(item));
    await FontBank.prepare(design);
    if (state !== owner) throw new Error('工程已切换，请重新选择组件');
    if (decorCount(state.design.decor) + members(item).length > MAX_DECOR) throw new Error('最多添加 6 个自制组件，组合按成员数计算');
    if (kind === 'motion' && state.design.decor.some(o => o.kind === 'motion')) throw new Error('每张表盘只能添加一个动图贴纸，请先移除原动图');
    loaded.forEach((img,src) => images.set(src,img));
    addDecor(item);
  }
}
$('#importPart').onclick = () => $('#partFile').click();
$('#partFile').onchange = async e => {
  const file = e.target.files[0], owner = state; e.target.value = '';
  if (!file) return;
  try {
    if (file.size > PROJECT_BYTES) throw new Error('组合文件不能大于 8 MiB');
    const part = parseFileJSON(await file.text());
    if (!part?.component) throw new Error('请选择用「保存组件」导出的表盘组件 JSON。');
    if (owner !== state) throw new Error('工程已切换，请重新选择组件');
    if (part.kind !== 'group' && file.size > PART_BYTES) throw new Error('组件文件不能大于 2 MiB');
    await insertPart(part);
    tell('已导入组件');
  } catch (err) { tell('导入失败：' + err.message, true); }
};

// 背景收藏只包含当前背景所需字段，不附加已切走的照片、动态背景或课程。
function backgroundPart(bg) {
  const {id,dim,photo,top,bottom,zoom,panX,panY} = bg;
  if (id === 'motion') return {id,dim,wall:wallFields(bg.wall)};
  if (id === 'photo') {
    const result = {id,dim,photo,zoom,panX,panY};
    if (bg.drawing) result.drawing = {base:bg.drawing.base,ink:bg.drawing.ink};
    return result;
  }
  if (id === 'gradient') return {id,dim,top,bottom};
  return {id,dim};
}
function collectAsset(isBackground) {
  if (isBackground) {
    const bg = state.design.bg, thumb = canvas(56,80);
    ctxOf(thumb).drawImage(background(bg,images),0,0,56,80);
    return {name:$('#bgName').textContent,kindLabel:'背景',thumb:thumb.toDataURL(),payload:{kind:'background',bg:backgroundPart(bg)}};
  }
  const item = layer(selected), payload = selectedPart(), kind = payload.kind;
  let thumb = '';
  if (kind === 'motion') {
    const c = canvas(80,80); Motion.paint(ctxOf(c),item,Motion.sequence(item),0); thumb = c.toDataURL();
  } else if (!builtins[kind]) thumb = artThumb(item).toDataURL();
  const name = kind === 'group' ? item.parts.find(p => ['text','badge'].includes(p.kind) && p.text)?.text : '';
  const kindLabel = kind === 'group' ? `组合 · ${item.parts.length} 项` : componentNames[kind] || '内置样式';
  return {name:name || layerName(selected),kindLabel,thumb,payload};
}
async function applyAsset(payload) {
  if (payload.kind === 'background') {
    const current = state.design.bg, bg = backgroundPart(payload.bg), design = defaults();
    Object.assign(design.bg,bg); checkDesign(design);
    const loaded = await loadDesignImages(bg);
    if (state.design.bg !== current) throw new Error('工程已切换，请重新选择背景');
    loaded.forEach((img,src) => images.set(src,img));
    if (bg.id === 'photo') delete current.drawing;
    Object.assign(current,bg); pruneImages(); showBackground(); changed(); switchTab('wall');
  } else await insertPart(payload);
  $('#library').open = false;
  $('.panel').scrollIntoView({block:'start'});
}
$('#exportCfg').onclick = () => {
  try { Timetable.validate(state); saveJSON(state, '表盘工程.json'); }
  catch (err) { tell(err.message, true); }
};
$('#importCfg').onclick = () => $('#cfgFile').click();
$('#cfgFile').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    if (file.size > PROJECT_BYTES) throw new Error('单张工程不能大于 8 MiB。多张作品请到「我的表盘 → 恢复备份」打开。');
    await Projects.importFile(file);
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
  document.body.inert = true;
  let ref, fresh = false;
  try {
    await FontBank.init();
    const saved = localStorage.getItem(STORAGE) ?? localStorage.getItem('kebiao-face-v1');
    if (saved) ref = await Projects.restoreDraft(saved);
    else fresh = true;
  } catch {
    blockedSave = true;
    warning('草稿无法读取，原数据未覆盖。请从「我的表盘」打开已保存的作品，或导入之前导出的工程。');
  } finally { document.body.inert = false; }
  refresh(); checkpoint(JSON.stringify(state));
  if (fresh) switchTab('templates');
  Projects.resume(ref);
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
