// 预览和打包共享排版：坐标使用手环像素，x 是水平中心，y 是顶部。
const W = 336, H = 480, MAX_DECOR = 6;
const FONT = 'Arial,"Noto Sans SC","PingFang SC","Noto Sans CJK SC","WenQuanYi Micro Hei",sans-serif';
const FACES = {bold:'粗体', light:'常规', serif:'衬线', mono:'等宽'};
const SHAPES = {rect:'矩形', round:'圆角矩形', ellipse:'椭圆', line:'线条'};
const CROPS = {original:'原比例', square:'正方形', circle:'圆形', portrait:'竖版 3:4', landscape:'横版 4:3'};
const rotatable = ['text','image','shape'];
const localFonts = new Map();
function fontFor(style, size, weight) {
  if (localFonts.has(style.fontId)) return `400 ${size}px studio_${style.fontId},${FONT}`;
  const family = style.face === 'serif' ? 'Georgia, serif' : style.face === 'mono' ? 'monospace' : FONT;
  const bold = style.face === 'light' ? 400 : style.face === 'bold' ? 700 : weight;
  return `${bold} ${size}px ${family}`;
}
const alpha = item => (item.opacity ?? 100) / 100;
const INK = '#F4F6FA', INK2 = '#BAC4D4', INK3 = '#9CA9BF';
const CARD = '#101317', CARD_HI = '#1B2028', EDGE = '#303744';
const LAYOUT = { cardW: 300, cardH: 132 };
const EMPTY = { morning: '上午没课', afternoon: '下午没课', evening: '晚上没课' };
const clamp = (n, min, max) => Math.max(min, Math.min(max, Math.round(n)));
const pad = n => String(n).padStart(2, '0');
const images = new Map();
function beijingNow(epoch = Date.now()) {
  // 本地 Date 只用于日历运算。时分直接用 UTC+8 字段，避免浏览器所在时区的夏令时跳过 02:xx。
  const d = new Date(epoch + 8 * 3600000);
  return { date: new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12),
    hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}
function defaults(legacy = false) {
  return {
    bg: { id: legacy ? 'black' : 'dusk', top: '#24346e', bottom: '#bc628d', dim: 0,
          photo: '', zoom: 100, panX: 50, panY: 50 },
    clock: { on: true, x: 168, y: 46, size: legacy ? 76 : 90, color: '#ffffff', face: 'bold', twelve: false },
    date: { on: true, x: 168, y: legacy ? 128 : 141, size: 22, color: '#ffffff', short: !legacy },
    week: { on: legacy, x: 168, y: 16, size: 20, color: '#ffffff' }, cards: { on: legacy, x: 168, y: 186 },
    decor: [],
  };
}
function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}
function ctxOf(c) { return c.getContext('2d'); }
function canvasToBytes(c) {
  const bin = atob(c.toDataURL('image/png').split(',')[1]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// 每组图元共用基线和固定字格，避免数字每分钟跳位、冒号顶到上边。
let lastStyle, lastGlyphs;
function glyphsFor({clock, date, week}, badges) {
  const key = [date.short, ...badges.map(o => o.source), ...[clock,date,week,...badges].map(o =>
    [o.on,o.size,o.color,o.face,o.opacity,localFonts.has(o.fontId) ? o.fontId : ''])].join('|');
  if (key === lastStyle) return lastGlyphs;
  const glyphs = {};
  function add(k, ch, em, style, weight = 500) {
    const c = canvas(Math.ceil(style.size * em), Math.ceil(style.size * 1.2)), x = ctxOf(c);
    x.font = fontFor(style,style.size,weight); x.globalAlpha = alpha(style);
    x.fillStyle = style.color; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(ch, c.width / 2, c.height / 2 + 1, c.width);
    glyphs[k] = c;
  }
  if (clock.on) {
    for (const d of '0123456789') add('t' + d, d, .57, clock, 700);
    add('tc', ':', .31, clock, 700);
  }
  if (date.on) {
    for (const d of '0123456789') add('d' + d, d, .6, date);
    add('wk', '周', 1.05, date);
  }
  if (week.on) {
    add('di', '第', 1.05, week); add('uwk', '周', 1.05, week);
    for (const n of '0123456789') add('u' + n, n, .6, week);
  }
  if (date.on) {
    add('mo', '月', 1.05, date); add('dd', '日', 1.05, date);
    glyphs.sp = canvas(8, 2);
    [...Timetable.WEEK_CN].forEach((w, i) => add('w' + (i + 1), w, 1.05, date));
    if (!date.short) {
      add('y', '年', 1.05, date);
      for (const [k, label] of Object.entries(EMPTY)) add('p_' + k, label.slice(0, 2), 2.05, date);
    }
  }
  badges.forEach((b, i) => {
    const prefix = `b${i+1}_`;
    if (b.source === 'weekday') {
      [...Timetable.WEEK_CN].forEach((w, index) => add(prefix + (index+1), '周' + w, 2.1, b, 600));
    } else {
      for (const n of '0123456789') add(prefix + n, n, .56, b, 700);
      add(prefix + 's', { clock: ':', date: '/', week: '–' }[b.source], .34, b, 700);
    }
  });
  lastStyle = key; lastGlyphs = glyphs;
  return glyphs;
}
function roundRect(x, px, py, w, h, r, fill, stroke) {
  x.beginPath();
  x.roundRect ? x.roundRect(px, py, w, h, r) : x.rect(px, py, w, h);
  if (fill) { x.fillStyle = fill; x.fill(); }
  if (stroke) { x.strokeStyle = stroke; x.lineWidth = 1; x.stroke(); }
}
/** 课名按宽度折行：先 34px 一行，不行 29/26 两行，再不行 22 三行 */
function wrapName(x, name, maxw) {
  for (const [size, maxLines] of [[34, 1], [29, 2], [26, 2], [22, 3]]) {
    x.font = `700 ${size}px ${FONT}`;
    if (x.measureText(name).width <= maxw) return { lines: [name], size };
    const lines = [];
    let cur = '';
    for (const ch of name) {
      if (x.measureText(cur + ch).width <= maxw) cur += ch;
      else { if (cur) lines.push(cur); cur = ch; }
    }
    if (cur) lines.push(cur);
    if (lines.length <= maxLines) return { lines, size };
  }
  x.font = `700 22px ${FONT}`;
  const lines = []; let cur = '';
  for (const ch of name) {
    if (x.measureText(cur + ch).width <= maxw) cur += ch;
    else { lines.push(cur); cur = ch; }
    if (lines.length === 2) break;
  }
  let rest = name.slice(lines.join('').length);
  while (rest && x.measureText(rest + '…').width > maxw) rest = rest.slice(0, -1);
  lines.push(rest + '…');
  return { lines, size: 22 };
}
/** 课程卡 300×132 */
function cardCanvas(course, color, highlight) {
  const c = canvas(LAYOUT.cardW, LAYOUT.cardH), x = ctxOf(c);
  x.fillStyle = color;
  roundRect(x, 0, 0, LAYOUT.cardW, LAYOUT.cardH, 13, color);
  roundRect(x, 4, 0, LAYOUT.cardW - 4, LAYOUT.cardH, 9, highlight ? CARD_HI : CARD,
            highlight ? color : EDGE);
  const tx = 100, maxw = LAYOUT.cardW - tx - 18;
  const { lines, size } = wrapName(x, course.name, maxw);
  const lh = size + 4, nameH = lines.length * lh;
  const room = course.room || '';
  const roomH = room ? 22 : 0;
  const top = (LAYOUT.cardH - (nameH + roomH)) / 2 - 2;
  x.font = `700 26px ${FONT}`; x.fillStyle = INK;
  x.fillText(course.start, 13, top + 20);
  x.font = `400 16px ${FONT}`; x.fillStyle = INK3;
  x.fillText(course.end, 13, top + 56);
  x.font = `700 ${size}px ${FONT}`; x.fillStyle = INK;
  lines.forEach((ln, i) => x.fillText(ln, tx, top + size * 0.75 + i * lh));
  if (room) { x.font = `400 18px ${FONT}`; x.fillStyle = INK2; x.fillText(room, tx, top + nameH + 18, maxw); }
  if (highlight) { x.beginPath(); x.arc(LAYOUT.cardW - 20, 20, 5, 0, 7); x.fillStyle = color; x.fill(); }
  return c;
}
function emptyCanvas(label) {
  const c = canvas(LAYOUT.cardW, 120), x = ctxOf(c);
  roundRect(x, 0, 0, LAYOUT.cardW, 120, 13, CARD);
  x.textAlign = 'center'; x.fillStyle = INK2; x.font = `700 27px ${FONT}`;
  x.fillText(label, LAYOUT.cardW / 2, 58);
  x.fillStyle = INK3; x.font = `400 16px ${FONT}`;
  x.fillText('好好休息', LAYOUT.cardW / 2, 92);
  return c;
}

function cropAspect(item, img) {
  const mode = item.crop || 'original';
  return mode === 'original' ? img.width/img.height : mode === 'portrait' ? .75 : mode === 'landscape' ? 4/3 : 1;
}
// 贴纸保留原图，只改变当前取景。导出、缩略图和转动图都从这里取可见部分。
function cropImage(item) {
  const img = images.get(item.data), aspect = cropAspect(item,img);
  const c = canvas(item.size*Math.min(1,aspect), item.size/Math.max(1,aspect)), x = ctxOf(c);
  if (item.crop === 'circle') {
    x.beginPath(); x.arc(c.width/2,c.height/2,c.width/2,0,2*Math.PI); x.clip();
  }
  const zoom = (item.zoom ?? 100)/100;
  const w = Math.min(img.width, img.height*aspect)/zoom, h = Math.min(img.height,img.width/aspect)/zoom;
  x.drawImage(img, (img.width-w)*(item.panX ?? 50)/100, (img.height-h)*(item.panY ?? 50)/100, w,h,0,0,c.width,c.height);
  return c;
}
function decoration(layer) {
  if (!layer.angle) return flatDecoration(layer);
  // 在手环像素空间旋转，预览、组合、缩略图和每帧导出使用同一块透明画布。
  const src = flatDecoration(layer), rad = layer.angle * Math.PI/180;
  const sin = Math.abs(Math.sin(rad)), cos = Math.abs(Math.cos(rad));
  const w = src.width*cos + src.height*sin, h = src.width*sin + src.height*cos;
  const scale = Math.min(1,(W-16)/w,(H-24)/h);
  // 消除正交角浮点余差，避免 90° 时多出一列透明像素。
  const c = canvas(Math.ceil(w*scale-1e-8),Math.ceil(h*scale-1e-8)), x = ctxOf(c);
  x.translate(c.width/2,c.height/2); x.rotate(rad); x.scale(scale,scale);
  x.drawImage(src,-src.width/2,-src.height/2);
  return c;
}
function flatDecoration(layer) {
  if (layer.kind === 'image') return cropImage(layer);
  if (layer.kind === 'shape') {
    const c = canvas(layer.size,layer.height), x = ctxOf(c), w = c.width, h = c.height;
    x.fillStyle = layer.color;
    if (layer.shape === 'ellipse') {
      x.beginPath(); x.ellipse(w/2,h/2,w/2,h/2,0,0,2*Math.PI); x.fill();
    } else if (layer.shape === 'round') {
      const r = Math.min(w/2,h/2,layer.radius ?? 18);
      x.beginPath(); x.moveTo(r,0); x.arcTo(w,0,w,h,r); x.arcTo(w,h,0,h,r);
      x.arcTo(0,h,0,0,r); x.arcTo(0,0,w,0,r); x.closePath(); x.fill();
    } else x.fillRect(0,0,w,h);
    return c;
  }
  const font = fontFor(layer,layer.size,600);
  const probe = ctxOf(canvas(1, 1)); probe.font = font;
  const c = canvas(clamp(probe.measureText(layer.text).width + 6, 12, W - 16), layer.size * 1.4);
  const x = ctxOf(c); x.font = font; x.fillStyle = layer.color;
  x.textBaseline = 'middle'; x.textAlign = 'center';
  x.fillText(layer.text, c.width / 2, c.height / 2, c.width - 4);
  return c;
}

// 成员坐标是组合时的参考位置。移动只改组合锚点；拆开时把同一偏移量还给所有成员。
const members = item => item.kind === 'group' ? item.parts : [item];
const decorCount = decor => decor.reduce((n,item) => n + members(item).length, 0);
const usesWeek = item => members(item).some(o => o.kind === 'badge' && o.source === 'week');
function measureArt(item) {
  const layers = members(item).map(part => {
    const art = part.kind === 'badge' ? Badge.art(part) : { canvas:decoration(part) };
    const {width,height} = art.canvas, half = Math.ceil(width/2);
    const left = clamp(part.x, 8+half, W-8-half) - half, top = clamp(part.y,12,H-12-height);
    return {...art,part,left,top};
  });
  const left = Math.min(...layers.map(l => l.left)), top = Math.min(...layers.map(l => l.top));
  const width = Math.max(...layers.map(l => l.left + l.canvas.width)) - left;
  const height = Math.max(...layers.map(l => l.top + l.canvas.height)) - top;
  // 奇数宽成员的锚点偏右半像素，组合的可移动边界取所有成员的交集。
  const right = Math.max(...layers.map(l => l.left + 2*Math.ceil(l.canvas.width/2)));
  return {layers,left,top,width,height,rightInset:right-left-Math.ceil(width/2)};
}
function paintArt(ctx, art, dx, dy, badges) {
  ctx.save();
  for (const {part,canvas,left,top,value} of art.layers) {
    ctx.globalAlpha = alpha(part); ctx.drawImage(canvas,left+dx,top+dy);
    if (value && badges) badges.push({ source:part.source, color:part.color, face:part.face, fontId:part.fontId, opacity:part.opacity,
      size:value.size, x:left+dx+value.x, y:top+dy+value.y });
  }
  ctx.restore();
}

function compose(cfg, { date: now, hour, minute } = beijingNow()) {
  const d = cfg.design, boxes = {}, badges = [];
  const bg = background(d.bg, images), moving = d.bg.id === 'motion';
  const staticArt = moving ? canvas(W,H) : bg, back = ctxOf(staticArt);
  let motion, wall;
  // 用最宽日期、两位周次和两张课卡限制拖动范围，换天后仍在屏内。
  function place(key, item, width, height, maxWidth = width, maxHeight = height, rightInset = Math.ceil(maxWidth/2)) {
    const minX = 8 + Math.ceil(maxWidth / 2), maxX = W - 8 - rightInset;
    const minY = 12, maxY = H - 12 - maxHeight;
    item.x = clamp(item.x, minX, maxX); item.y = clamp(item.y, minY, maxY);
    const box = { x: Math.floor(item.x - width / 2), y: item.y, width, height, minX, maxX, minY, maxY };
    boxes[key] = box;
    return box;
  }
  d.decor.forEach((item, i) => {
    // 旧工程的自制组件没有 on 字段。保留原索引供选区使用，隐藏项不分配任何手环资源。
    if (item.on === false) return;
    if (item.kind === 'motion') {
      if (motion) throw new Error('每张表盘只能添加一个动图贴纸');
      const frames = Motion.sequence(item), first = frames[0];
      const scale = item.size / Math.max(first.width, first.height);
      const w = Math.max(1, Math.round(first.width*scale)), h = Math.max(1, Math.round(first.height*scale));
      const b = place('custom' + i, item, w, h);
      const data = { x: b.x, y: b.y, count: frames.length, period: item.period, loop: item.loop };
      // 用同一块局部画布缩放各帧。手环资源与浏览器预览的透明边缘和坐标一致。
      const tile = canvas(w, h), pen = ctxOf(tile);
      motion = { data, item, frame(index, sourceOnly = false) {
        pen.globalAlpha = sourceOnly ? 1 : alpha(item);
        Motion.paint(pen, item, frames, index);
        return tile;
      } };
      return;
    }
    const art = measureArt(item), b = place('custom' + i, item, art.width, art.height, art.width, art.height, art.rightInset);
    const dx = b.x-art.left, dy = b.y-art.top;
    if (item.kind === 'group') b.members = art.layers.map(({left,top,canvas:{width,height}}) => ({
      x:left+dx, y:top+dy, width, height, minX:8+Math.ceil(width/2), maxX:W-8-Math.ceil(width/2), minY:12, maxY:H-12-height,
    }));
    paintArt(back, art, dx, dy, badges);
  });
  if (moving) {
    const item = d.bg.wall, cache = [bg];
    const data = {count:item.preset ? Motion.wallLimit : item.frames.length, period:item.period, loop:item.loop};
    ctxOf(bg).drawImage(staticArt,0,0);
    wall = { data, item, frame(i) {
      if (!cache[i]) {
        cache[i] = background(d.bg, images, i);
        ctxOf(cache[i]).drawImage(staticArt,0,0);
      }
      return cache[i];
    } };
  }
  const glyphs = glyphsFor(d, badges);
  const player = motion || wall;
  const preview = canvas(W, H), front = player ? canvas(W, H) : preview, x = ctxOf(front);
  if (!player) x.drawImage(bg, 0, 0);
  const day = (now.getDay() + 6) % 7 + 1, week = Timetable.weekOf(cfg.semesterStart, now);
  const min = hour * 60 + minute, phase = Timetable.phaseOf(min);
  const digits = (n, prefix = 'd') => [...String(n)].map(ch => prefix + ch);
  // 自制组件的底图与实时值分离：预览在同一位置叠加与 Lua 完全相同的一组字图。
  badges.forEach((b, i) => {
    const value = { clock: `${pad(hour)}s${pad(minute)}`,
      date: `${pad(now.getMonth()+1)}s${pad(now.getDate())}`, weekday: String(day),
      week: week >= 1 && week <= 99 ? String(week) : 'ss' }[b.source];
    const chars = [...value].map(ch => glyphs[`b${i+1}_${ch}`]);
    let left = Math.floor(b.x - chars.reduce((sum, c) => sum + c.width, 0)/2);
    for (const ch of chars) { x.drawImage(ch, left, b.y); left += ch.width; }
  });
  function row(key, seq, missingDigits = 0) {
    const width = seq.reduce((sum, k) => sum + glyphs[k].width, 0);
    const b = place(key, d[key], width, glyphs[seq[0]].height, width + (missingDigits ? missingDigits * glyphs[key === 'week' ? 'u0' : 'd0'].width : 0));
    let left = b.x;
    for (const k of seq) { x.drawImage(glyphs[k], left, b.y); left += glyphs[k].width; }
  }
  const shownHour = d.clock.twelve ? hour%12 || 12 : hour;
  if (d.clock.on) row('clock', [...`${pad(shownHour)}:${pad(minute)}`].map(ch => ch === ':' ? 'tc' : 't' + ch));
  if (d.date.on) {
    const mo = digits(now.getMonth() + 1), dayNum = digits(now.getDate());
    const seq = d.date.short ? [] : [...digits(now.getFullYear()), 'y'];
    seq.push(...mo, 'mo', ...dayNum, 'dd');
    if (d.date.short) seq.push('sp');
    seq.push('wk', 'w' + day);
    if (!d.date.short) seq.push('sp', 'p_' + phase);
    row('date', seq, 4 - mo.length - dayNum.length);
  }
  if (d.week.on && week >= 1 && week <= 99) row('week', ['di', ...digits(week, 'u'), 'uwk'], week < 10 ? 1 : 0);
  const colors = d.cards.on ? Timetable.colorMap(cfg.courses) : {};
  if (d.cards.on) {
    const list = Timetable.visibleLessons(Timetable.lessonsOf(cfg, day, week), min);
    const b = place('cards', d.cards, LAYOUT.cardW, list.length === 2 ? 274 : 132, LAYOUT.cardW, 274);
    if (!list.length) x.drawImage(emptyCanvas(EMPTY[phase]), b.x, b.y);
    list.forEach((c, i) => x.drawImage(cardCanvas(c, colors[c.idx], c.from <= min && min < c.to), b.x, b.y + i * 142));
  }
  const layout = { ...LAYOUT, clockX: d.clock.x, clockY: d.clock.y, clockOn: d.clock.on, twelve: d.clock.twelve,
    dateX: d.date.x, dateY: d.date.y, dateOn: d.date.on, shortDate: d.date.short,
    weekX: d.week.x, weekY: d.week.y, weekOn: d.week.on, cardsOn: d.cards.on,
    cardX: d.cards.x - LAYOUT.cardW / 2, card1Y: d.cards.y, card2Y: d.cards.y + 142 };
  if (player) {
    // 仅编辑或时间变化时重排；换帧不重建字图、课卡和拖动选区。
    player.paint = (dest, index, wallIndex = 0) => {
      dest.drawImage(wall ? wall.frame(wallIndex) : bg, 0, 0);
      if (motion) dest.drawImage(motion.frame(index), motion.data.x, motion.data.y);
      dest.drawImage(front, 0, 0);
    };
    player.paint(ctxOf(preview), 0);
  }
  return { preview, bg, boxes, layout, glyphs, colors, badges, motion, wall };
}

function validateActive(cfg) {
  const { cards, week, decor } = cfg.design;
  if (cards.on) Timetable.validate(cfg);
  else if (week.on || decor.some(o => o.on !== false && usesWeek(o))) Timetable.validateStart(cfg.semesterStart);
}

function missingFont(d) {
  return [d.clock,d.date,d.week,...d.decor.filter(o => o.on !== false).flatMap(members)]
    .some(o => o.on !== false && o.fontId && !localFonts.has(o.fontId));
}
function buildFace(cfg) {
  validateActive(cfg);
  if (missingFont(cfg.design)) throw new Error('缺少本机字体，请重新导入同一字体或改用内置字体');
  const { preview, bg, layout, glyphs, colors, badges, motion, wall } = compose(cfg);
  const widths = {}, resources = [];
  function addPNG(name, img) { resources.push({ name: `lua/${name}.png`, bytes: canvasToBytes(img) }); }
  addPNG('bg', bg);
  if (wall) {
    for (let i = 1; i < wall.data.count; i++) addPNG('bg' + (i+1), wall.frame(i));
  }
  if (motion) {
    for (let i = 0; i < motion.data.count; i++) addPNG('m' + (i+1), motion.frame(i));
  }
  for (const [k, g] of Object.entries(glyphs)) { widths[k] = g.width; addPNG(k, g); }
  const courses = [];
  if (layout.cardsOn) {
    cfg.courses.forEach((c, i) => {
      const t = Timetable.courseTime(c, cfg.periods);
      const item = { ...c, start: t.start, end: t.end };
      addPNG('c' + i, cardCanvas(item, colors[i], false));
      addPNG('c' + i + 'h', cardCanvas(item, colors[i], true));
      courses.push({ weekday: c.weekday, from: Timetable.minutes(t.start), to: Timetable.minutes(t.end),
        normal: `c${i}.png`, hi: `c${i}h.png`, weeks: c.weeks, name: c.name });
    });
    for (const [phase, label] of Object.entries(EMPTY)) addPNG('empty_' + phase, emptyCanvas(label));
  }
  // 无课表/周次的分享包不应暴露学期起始时间，也不依赖隐藏组件的草稿。
  const usesTerm = layout.cardsOn || layout.weekOn || badges.some(b => b.source === 'week');
  const mon = usesTerm ? Timetable.mondayOf(Timetable.parseDate(cfg.semesterStart)) : new Date(1970, 0, 5);
  const data = Timetable.buildDataLua({ monday: { y: mon.getFullYear(), m: mon.getMonth()+1, d: mon.getDate() },
    layout, widths, courses, badges, motion: motion?.data, wall: wall?.data });
  resources.unshift({ name: 'lua/main.lua', bytes: new TextEncoder().encode(Timetable.buildMainLua(data, LUA_LOGIC)) });
  // 实验动图使用独立 ID，不覆盖工坊原来的静态表盘。
  const bytes = FacePack.pack({ id: wall ? '167200918' : motion ? '167200917' : '167200916',
    name: wall ? '动态背景' : motion ? '动图表盘' : layout.cardsOn ? '课表' : '我的表盘', resources,
    preview: { rgba: ctxOf(preview).getImageData(0, 0, W, H).data, width: W, height: H } });
  if (wall && bytes.length > 4*1024*1024) throw new Error('超过工坊动态背景试用上限 4 MiB，请删减导入的帧或切换到静态背景');
  return bytes;
}
